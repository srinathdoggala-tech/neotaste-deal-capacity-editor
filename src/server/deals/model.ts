import { createHash } from "node:crypto";
import { z } from "zod";

export const MAX_DEAL_CAPACITY = 1_000_000;
export const MAX_REDEEM_QUANTITY = 50;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export const DEAL_STATES = ["ACTIVE", "PAUSED", "SOLD_OUT"] as const;
export type DealState = (typeof DEAL_STATES)[number];

export type RestaurantDealRow = {
  id: string;
  restaurantName: string;
  title: string;
  description: string | null;
  discountLabel: string;
  discountCents: number | null;
  capacity: number;
  redemptionCount: number;
  isActive: boolean;
  idempotencyKey: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

export type DealActivityRow = {
  id: string;
  key: string;
  dealId: string | null;
  method: string;
  path: string;
  requestHash: string;
  statusCode: number;
  responseJson: unknown;
  createdAt: Date;
};

export type DealView = {
  id: string;
  restaurantName: string;
  title: string;
  description: string | null;
  discountLabel: string;
  discountCents: number | null;
  capacity: number;
  redemptionCount: number;
  remainingRedemptions: number;
  utilizationPercent: number;
  isActive: boolean;
  isSoldOut: boolean;
  state: DealState;
  idempotencyKey: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type DealActivityView = {
  id: string;
  key: string;
  method: string;
  path: string;
  statusCode: number;
  requestHashPrefix: string;
  createdAt: string;
};

export type DealDetailView = {
  deal: DealView;
  recentUpdates: DealActivityView[];
};

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, "Idempotency-Key is required.")
  .max(
    MAX_IDEMPOTENCY_KEY_LENGTH,
    `Idempotency-Key must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`
  )
  .regex(
    /^[A-Za-z0-9._:/-]+$/,
    "Idempotency-Key may contain only letters, numbers, dots, underscores, colons, slashes, and hyphens."
  );

export const dealIdSchema = z.string().trim().min(1).max(191);

const optionalDescriptionSchema = z.union([z.string().trim().max(1_000), z.null()]).optional();
const optionalDiscountCentsSchema = z
  .union([z.number().int().positive().max(2_147_483_647), z.null()])
  .optional();

export const createDealBodySchema = z
  .object({
    restaurantName: z.string().trim().min(1, "Restaurant name is required.").max(120),
    title: z.string().trim().min(1, "Deal title is required.").max(160),
    description: optionalDescriptionSchema,
    discountLabel: z.string().trim().min(1, "Discount label is required.").max(60),
    discountCents: optionalDiscountCentsSchema,
    capacity: z
      .number()
      .int("Capacity must be a whole number.")
      .min(1, "Capacity must be at least 1.")
      .max(MAX_DEAL_CAPACITY, `Capacity cannot exceed ${MAX_DEAL_CAPACITY}.`),
    isActive: z.boolean().optional(),
    idempotencyKey: idempotencyKeySchema.optional()
  })
  .strict();

export const updateDealBodySchema = z
  .object({
    restaurantName: z.string().trim().min(1).max(120).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    description: optionalDescriptionSchema,
    discountLabel: z.string().trim().min(1).max(60).optional(),
    discountCents: optionalDiscountCentsSchema,
    capacity: z
      .number()
      .int("Capacity must be a whole number.")
      .min(1, "Capacity must be at least 1.")
      .max(MAX_DEAL_CAPACITY, `Capacity cannot exceed ${MAX_DEAL_CAPACITY}.`)
      .optional(),
    isActive: z.boolean().optional(),
    expectedVersion: z.number().int().min(1).max(2_147_483_647).optional(),
    idempotencyKey: idempotencyKeySchema.optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    const hasMutableField =
      value.restaurantName !== undefined ||
      value.title !== undefined ||
      value.description !== undefined ||
      value.discountLabel !== undefined ||
      value.discountCents !== undefined ||
      value.capacity !== undefined ||
      value.isActive !== undefined;

    if (!hasMutableField) {
      ctx.addIssue({
        code: "custom",
        message: "Provide at least one deal field to update."
      });
    }
  });

export const redeemDealBodySchema = z
  .object({
    quantity: z
      .number()
      .int("Quantity must be a whole number.")
      .min(1, "Quantity must be at least 1.")
      .max(MAX_REDEEM_QUANTITY, `Quantity cannot exceed ${MAX_REDEEM_QUANTITY} per request.`)
      .optional(),
    idempotencyKey: idempotencyKeySchema.optional()
  })
  .strict();

export type CreateDealInput = Omit<z.infer<typeof createDealBodySchema>, "idempotencyKey">;
export type UpdateDealInput = Omit<z.infer<typeof updateDealBodySchema>, "idempotencyKey">;
export type RedeemDealInput = Omit<z.infer<typeof redeemDealBodySchema>, "idempotencyKey">;

export function normalizeIdempotencyKey(raw: string): string {
  return idempotencyKeySchema.parse(raw);
}

export function deriveDealState(input: {
  isActive: boolean;
  redemptionCount: number;
  capacity: number;
}): {
  state: DealState;
  isSoldOut: boolean;
  remainingRedemptions: number;
  utilizationPercent: number;
} {
  const remainingRedemptions = Math.max(0, input.capacity - input.redemptionCount);
  const isSoldOut = input.redemptionCount >= input.capacity;
  const state: DealState = !input.isActive ? "PAUSED" : isSoldOut ? "SOLD_OUT" : "ACTIVE";
  const utilizationPercent =
    input.capacity <= 0
      ? 100
      : Math.min(100, Math.round((input.redemptionCount / input.capacity) * 100));

  return { state, isSoldOut, remainingRedemptions, utilizationPercent };
}

export function presentDeal(row: RestaurantDealRow): DealView {
  const derived = deriveDealState(row);
  return {
    id: row.id,
    restaurantName: row.restaurantName,
    title: row.title,
    description: row.description,
    discountLabel: row.discountLabel,
    discountCents: row.discountCents,
    capacity: row.capacity,
    redemptionCount: row.redemptionCount,
    remainingRedemptions: derived.remainingRedemptions,
    utilizationPercent: derived.utilizationPercent,
    isActive: row.isActive,
    isSoldOut: derived.isSoldOut,
    state: derived.state,
    idempotencyKey: row.idempotencyKey,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export function presentDealActivity(row: DealActivityRow): DealActivityView {
  return {
    id: row.id,
    key: row.key,
    method: row.method,
    path: row.path,
    statusCode: row.statusCode,
    requestHashPrefix: row.requestHash.slice(0, 12),
    createdAt: row.createdAt.toISOString()
  };
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  const entries = sortedKeys.map(
    (key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`
  );
  return `{${entries.join(",")}}`;
}

export function computeRequestHash(method: string, path: string, payload: unknown): string {
  const normalized = `${method.toUpperCase()} ${path}\n${canonicalizeJson(payload)}`;
  return createHash("sha256").update(normalized).digest("hex");
}

export class DealDomainError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class DealNotFoundError extends DealDomainError {
  constructor() {
    super(404, "DEAL_NOT_FOUND", "Deal was not found.");
  }
}

export class IdempotencyKeyRequiredError extends DealDomainError {
  constructor(message = "Provide an Idempotency-Key header for this mutation.") {
    super(400, "IDEMPOTENCY_KEY_REQUIRED", message);
  }
}

export class IdempotencyConflictError extends DealDomainError {
  constructor() {
    super(
      409,
      "IDEMPOTENCY_KEY_CONFLICT",
      "This Idempotency-Key was already used for a different request payload or target."
    );
  }
}

export class DealCapacityConflictError extends DealDomainError {
  constructor(redemptionCount: number, requestedCapacity: number) {
    super(
      409,
      "CAPACITY_BELOW_REDEMPTIONS",
      `Capacity (${requestedCapacity}) cannot be lower than completed redemptions (${redemptionCount}).`
    );
  }
}

export class DealPausedError extends DealDomainError {
  constructor() {
    super(409, "DEAL_PAUSED", "This deal is paused and cannot be redeemed until resumed.");
  }
}

export class DealSoldOutError extends DealDomainError {
  constructor(remainingRedemptions: number) {
    super(
      409,
      "DEAL_SOLD_OUT",
      remainingRedemptions === 0
        ? "This deal is sold out. Raise capacity to accept more redemptions."
        : `Only ${remainingRedemptions} redemption spot(s) remain.`
    );
  }
}

export class DealVersionConflictError extends DealDomainError {
  constructor(expectedVersion: number, currentVersion: number) {
    super(
      409,
      "VERSION_CONFLICT",
      `Deal changed concurrently (expected version ${expectedVersion}, current version ${currentVersion}). Refresh and retry.`
    );
  }
}

export class DealConcurrencyConflictError extends DealDomainError {
  constructor() {
    super(
      409,
      "CONCURRENT_UPDATE_CONFLICT",
      "A concurrent update conflicted with this request. Refresh and retry with a new Idempotency-Key."
    );
  }
}
