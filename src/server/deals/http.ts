import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";

import { DealDomainError, IdempotencyKeyRequiredError, normalizeIdempotencyKey } from "./model";
import type { DealCapacityService } from "./service";

const MAX_BODY_BYTES = 16_384;
const BASE_RESPONSE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

class PayloadTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the 16 KB limit.");
  }
}

class MalformedJsonError extends Error {
  constructor() {
    super("Request body must be valid JSON.");
  }
}

function resolveRequestId(request?: Request) {
  const incoming = request?.headers.get("x-request-id")?.trim();
  if (incoming && /^[A-Za-z0-9._-]{1,64}$/.test(incoming)) {
    return incoming;
  }
  return randomUUID();
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: Record<string, string> = {},
  requestId: string = randomUUID()
) {
  return Response.json(body, {
    status,
    headers: { ...BASE_RESPONSE_HEADERS, "X-Request-Id": requestId, ...extraHeaders }
  });
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  details?: unknown
) {
  return jsonResponse(
    { error: { code, message, requestId, ...(details ? { details } : {}) } },
    status,
    {},
    requestId
  );
}

function isDatabaseUnavailableError(error: unknown) {
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return (
      error.code === "P1001" ||
      error.code === "P1002" ||
      error.code === "P1008" ||
      error.code === "P2021"
    );
  }
  return false;
}

function mapError(error: unknown, requestId: string) {
  if (error instanceof DealDomainError) {
    return errorResponse(error.statusCode, error.code, error.message, requestId);
  }
  if (error instanceof PayloadTooLargeError) {
    return errorResponse(413, "PAYLOAD_TOO_LARGE", error.message, requestId);
  }
  if (error instanceof MalformedJsonError) {
    return errorResponse(400, "INVALID_JSON", error.message, requestId);
  }
  if (error instanceof ZodError) {
    return errorResponse(
      400,
      "VALIDATION_ERROR",
      error.issues[0]?.message ?? "Check the request fields.",
      requestId,
      error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    );
  }
  if (isDatabaseUnavailableError(error)) {
    return errorResponse(
      503,
      "DATABASE_UNAVAILABLE",
      "PostgreSQL is unavailable or migrations have not been applied yet.",
      requestId
    );
  }
  return errorResponse(500, "INTERNAL_ERROR", "The request could not be completed.", requestId);
}

function checkOriginIfPresent(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function readBoundedJson(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) {
    throw new MalformedJsonError();
  }

  let totalBytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    parsed = JSON.parse(text);
  } catch {
    throw new MalformedJsonError();
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MalformedJsonError();
  }

  return parsed as Record<string, unknown>;
}

function resolveIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const headerValue = request.headers.get("idempotency-key");
  const bodyValue = body.idempotencyKey;

  if (bodyValue !== undefined && typeof bodyValue !== "string") {
    throw new IdempotencyKeyRequiredError("idempotencyKey must be a non-empty string.");
  }

  const trimmedHeader = headerValue !== null ? headerValue.trim() : null;
  const trimmedBody = bodyValue !== undefined ? bodyValue.trim() : null;

  if (headerValue !== null && !trimmedHeader) {
    throw new IdempotencyKeyRequiredError("Idempotency-Key header cannot be empty.");
  }
  if (trimmedHeader && trimmedBody && trimmedHeader !== trimmedBody) {
    throw new IdempotencyKeyRequiredError(
      "Idempotency-Key header and body idempotencyKey must match when both are provided."
    );
  }

  const candidate = trimmedHeader ?? trimmedBody;
  if (!candidate) {
    throw new IdempotencyKeyRequiredError();
  }

  return normalizeIdempotencyKey(candidate);
}

function stripIdempotencyKey(body: Record<string, unknown>) {
  const rest = { ...body };
  delete rest.idempotencyKey;
  return rest;
}

export function createDealsCollectionHandlers(service: DealCapacityService) {
  return {
    async GET(request?: Request) {
      const requestId = resolveRequestId(request);
      try {
        const deals = await service.listDeals();
        return jsonResponse({ deals }, 200, {}, requestId);
      } catch (error) {
        return mapError(error, requestId);
      }
    },

    async POST(request: Request) {
      const requestId = resolveRequestId(request);
      if (!checkOriginIfPresent(request)) {
        return errorResponse(
          403,
          "CSRF_VALIDATION_FAILED",
          "The request origin is invalid.",
          requestId
        );
      }
      try {
        const body = await readBoundedJson(request);
        const key = resolveIdempotencyKey(request, body);
        const result = await service.createDeal(
          stripIdempotencyKey(body) as Parameters<DealCapacityService["createDeal"]>[0],
          key
        );
        return jsonResponse(
          result.body,
          result.statusCode,
          {
            "Idempotency-Key": result.idempotencyKey,
            "Idempotency-Replayed": String(result.replayed)
          },
          requestId
        );
      } catch (error) {
        return mapError(error, requestId);
      }
    }
  };
}

export function createDealItemHandlers(service: DealCapacityService) {
  return {
    async GET(request: Request, context: { params: Promise<{ dealId: string }> }) {
      const requestId = resolveRequestId(request);
      try {
        const { dealId } = await context.params;
        const detail = await service.getDeal(dealId);
        return jsonResponse(detail, 200, {}, requestId);
      } catch (error) {
        return mapError(error, requestId);
      }
    },

    async PATCH(request: Request, context: { params: Promise<{ dealId: string }> }) {
      const requestId = resolveRequestId(request);
      if (!checkOriginIfPresent(request)) {
        return errorResponse(
          403,
          "CSRF_VALIDATION_FAILED",
          "The request origin is invalid.",
          requestId
        );
      }
      try {
        const { dealId } = await context.params;
        const body = await readBoundedJson(request);
        const key = resolveIdempotencyKey(request, body);
        const result = await service.updateDeal(
          dealId,
          stripIdempotencyKey(body) as Parameters<DealCapacityService["updateDeal"]>[1],
          key
        );
        return jsonResponse(
          result.body,
          result.statusCode,
          {
            "Idempotency-Key": result.idempotencyKey,
            "Idempotency-Replayed": String(result.replayed)
          },
          requestId
        );
      } catch (error) {
        return mapError(error, requestId);
      }
    }
  };
}

export function createDealRedeemHandlers(service: DealCapacityService) {
  return {
    async POST(request: Request, context: { params: Promise<{ dealId: string }> }) {
      const requestId = resolveRequestId(request);
      if (!checkOriginIfPresent(request)) {
        return errorResponse(
          403,
          "CSRF_VALIDATION_FAILED",
          "The request origin is invalid.",
          requestId
        );
      }
      try {
        const { dealId } = await context.params;
        const body = await readBoundedJson(request);
        const key = resolveIdempotencyKey(request, body);
        const result = await service.redeemDeal(
          dealId,
          stripIdempotencyKey(body) as Parameters<DealCapacityService["redeemDeal"]>[1],
          key
        );
        return jsonResponse(
          result.body,
          result.statusCode,
          {
            "Idempotency-Key": result.idempotencyKey,
            "Idempotency-Replayed": String(result.replayed)
          },
          requestId
        );
      } catch (error) {
        return mapError(error, requestId);
      }
    }
  };
}
