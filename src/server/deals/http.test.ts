import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import {
  createDealItemHandlers,
  createDealRedeemHandlers,
  createDealsCollectionHandlers
} from "./http";
import { IdempotencyConflictError, type DealView } from "./model";
import type { DealCapacityService } from "./service";

const sampleDeal: DealView = {
  id: "deal_1",
  restaurantName: "Kora Ramen",
  title: "2-for-1 Ramen",
  description: null,
  discountLabel: "2-for-1",
  discountCents: 1600,
  capacity: 10,
  redemptionCount: 4,
  remainingRedemptions: 6,
  utilizationPercent: 40,
  isActive: true,
  isSoldOut: false,
  state: "ACTIVE",
  idempotencyKey: "req-1",
  version: 2,
  createdAt: "2026-12-29T00:00:00.000Z",
  updatedAt: "2026-12-29T00:00:00.000Z"
};

function makeMockService(overrides: Partial<DealCapacityService> = {}): DealCapacityService {
  return {
    listDeals: vi.fn(async () => [sampleDeal]),
    getDeal: vi.fn(async () => ({ deal: sampleDeal, recentUpdates: [] })),
    createDeal: vi.fn(async (_input, key) => ({
      statusCode: 201,
      body: { deal: sampleDeal },
      replayed: false,
      idempotencyKey: key
    })),
    updateDeal: vi.fn(async (_id, _patch, key) => ({
      statusCode: 200,
      body: { deal: { ...sampleDeal, isActive: false, state: "PAUSED" as const } },
      replayed: true,
      idempotencyKey: key
    })),
    redeemDeal: vi.fn(async (_id, _input, key) => ({
      statusCode: 200,
      body: { deal: sampleDeal, redeemedQuantity: 1 },
      replayed: false,
      idempotencyKey: key
    })),
    ...overrides
  };
}

describe("deal capacity HTTP handlers", () => {
  it("requires Idempotency-Key and rejects mismatched header/body keys", async () => {
    const handlers = createDealItemHandlers(makeMockService());
    const context = { params: Promise.resolve({ dealId: "deal_1" }) };

    const missing = await handlers.PATCH(
      new Request("https://example.test/api/deals/deal_1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: false })
      }),
      context
    );
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: { code: "IDEMPOTENCY_KEY_REQUIRED" } });

    const mismatch = await handlers.PATCH(
      new Request("https://example.test/api/deals/deal_1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "key-a"
        },
        body: JSON.stringify({ isActive: false, idempotencyKey: "key-b" })
      }),
      context
    );
    expect(mismatch.status).toBe(400);
    expect(await mismatch.json()).toMatchObject({ error: { code: "IDEMPOTENCY_KEY_REQUIRED" } });
  });

  it("rejects foreign Origin headers while allowing CLI requests without Origin", async () => {
    const handlers = createDealItemHandlers(makeMockService());
    const context = { params: Promise.resolve({ dealId: "deal_1" }) };

    const csrf = await handlers.PATCH(
      new Request("https://example.test/api/deals/deal_1", {
        method: "PATCH",
        headers: {
          Origin: "https://evil.example",
          "Idempotency-Key": "key-1",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ isActive: false })
      }),
      context
    );
    expect(csrf.status).toBe(403);

    const cli = await handlers.PATCH(
      new Request("https://example.test/api/deals/deal_1", {
        method: "PATCH",
        headers: {
          "Idempotency-Key": "key-1",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ isActive: false })
      }),
      context
    );
    expect(cli.status).toBe(200);
    expect(cli.headers.get("idempotency-replayed")).toBe("true");
    expect(cli.headers.get("cache-control")).toBe("no-store");
    expect(cli.headers.get("x-content-type-options")).toBe("nosniff");
    expect(cli.headers.get("x-request-id")).toBeTruthy();
  });

  it("maps oversized JSON to 413, conflicts to 409, and DB failures to safe 503", async () => {
    const collection = createDealsCollectionHandlers(
      makeMockService({
        listDeals: vi.fn(async () => {
          throw new Prisma.PrismaClientInitializationError(
            "secret postgres://user:pass@host/db",
            "6.12.0"
          );
        })
      })
    );

    const dbDown = await collection.GET();
    expect(dbDown.status).toBe(503);
    const dbBody = await dbDown.text();
    expect(dbBody).toContain("DATABASE_UNAVAILABLE");
    expect(dbBody).not.toContain("secret");

    const tooBig = await collection.POST(
      new Request("https://example.test/api/deals", {
        method: "POST",
        headers: { "Idempotency-Key": "big-1", "Content-Type": "application/json" },
        body: JSON.stringify({ description: "x".repeat(20_000) })
      })
    );
    expect(tooBig.status).toBe(413);

    const redeem = createDealRedeemHandlers(
      makeMockService({
        redeemDeal: vi.fn(async () => {
          throw new IdempotencyConflictError();
        })
      })
    );
    const conflict = await redeem.POST(
      new Request("https://example.test/api/deals/deal_1/redeem", {
        method: "POST",
        headers: { "Idempotency-Key": "dup-conflict", "Content-Type": "application/json" },
        body: JSON.stringify({ quantity: 1 })
      }),
      { params: Promise.resolve({ dealId: "deal_1" }) }
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ error: { code: "IDEMPOTENCY_KEY_CONFLICT" } });
  });

  it("exposes a valid OpenAPI 3.1 document describing all deal endpoints", async () => {
    const { dealCapacityOpenApi } = await import("./openapi");
    expect(dealCapacityOpenApi.openapi).toBe("3.1.0");
    expect(Object.keys(dealCapacityOpenApi.paths)).toEqual([
      "/api/deals/health",
      "/api/deals",
      "/api/deals/{dealId}",
      "/api/deals/{dealId}/redeem"
    ]);
  });
});
