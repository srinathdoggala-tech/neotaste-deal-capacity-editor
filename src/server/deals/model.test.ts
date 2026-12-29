import { describe, expect, it } from "vitest";

import {
  canonicalizeJson,
  computeRequestHash,
  deriveDealState,
  idempotencyKeySchema,
  updateDealBodySchema
} from "./model";

describe("deal capacity domain model", () => {
  it("derives ACTIVE, PAUSED, and SOLD_OUT states without drifting", () => {
    expect(deriveDealState({ isActive: true, redemptionCount: 3, capacity: 10 })).toEqual({
      state: "ACTIVE",
      isSoldOut: false,
      remainingRedemptions: 7,
      utilizationPercent: 30
    });

    expect(deriveDealState({ isActive: true, redemptionCount: 10, capacity: 10 })).toEqual({
      state: "SOLD_OUT",
      isSoldOut: true,
      remainingRedemptions: 0,
      utilizationPercent: 100
    });

    expect(deriveDealState({ isActive: false, redemptionCount: 4, capacity: 10 })).toEqual({
      state: "PAUSED",
      isSoldOut: false,
      remainingRedemptions: 6,
      utilizationPercent: 40
    });

    // Pausing a sold-out deal preserves isSoldOut=true so reopening requires raising capacity.
    expect(deriveDealState({ isActive: false, redemptionCount: 10, capacity: 10 })).toEqual({
      state: "PAUSED",
      isSoldOut: true,
      remainingRedemptions: 0,
      utilizationPercent: 100
    });
  });

  it("canonicalizes JSON independent of key order and separates methods/paths", () => {
    expect(canonicalizeJson({ isActive: false, capacity: 25, extra: undefined })).toBe(
      canonicalizeJson({ capacity: 25, isActive: false })
    );

    const a = computeRequestHash("PATCH", "/api/deals/d1", { isActive: false, capacity: 25 });
    const b = computeRequestHash("PATCH", "/api/deals/d1", { capacity: 25, isActive: false });
    const c = computeRequestHash("PATCH", "/api/deals/d1", { capacity: 26, isActive: false });
    const d = computeRequestHash("PATCH", "/api/deals/d2", { capacity: 25, isActive: false });

    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects malformed Idempotency-Key values and mass assignment on PATCH", () => {
    expect(idempotencyKeySchema.safeParse("  ").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("bad key with spaces").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("a".repeat(129)).success).toBe(false);
    expect(idempotencyKeySchema.safeParse("cap-update:v1/req_123").success).toBe(true);

    // Must not allow clients to tamper with redemptionCount or version directly.
    expect(updateDealBodySchema.safeParse({ redemptionCount: 0 }).success).toBe(false);
    expect(updateDealBodySchema.safeParse({ version: 99, isActive: false }).success).toBe(false);
    expect(updateDealBodySchema.safeParse({}).success).toBe(false);
    expect(updateDealBodySchema.safeParse({ capacity: 0 }).success).toBe(false);
    expect(updateDealBodySchema.safeParse({ capacity: 10.5 }).success).toBe(false);
    expect(updateDealBodySchema.safeParse({ capacity: 10 }).success).toBe(true);
  });
});
