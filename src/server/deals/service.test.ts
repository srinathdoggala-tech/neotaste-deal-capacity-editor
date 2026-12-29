import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  DealCapacityConflictError,
  DealNotFoundError,
  DealPausedError,
  DealSoldOutError,
  DealVersionConflictError,
  IdempotencyConflictError,
  type DealActivityRow,
  type RestaurantDealRow
} from "./model";
import {
  createDealCapacityService,
  createPrismaDealCapacityStore,
  type DealCapacityStore
} from "./service";

function createInMemoryDealStore(): DealCapacityStore {
  const deals = new Map<string, RestaurantDealRow>();
  const records = new Map<string, DealActivityRow>();
  let nextDealSeq = 1;
  let nextRecordSeq = 1;
  let txQueue = Promise.resolve();

  const cloneDeal = (deal: RestaurantDealRow): RestaurantDealRow => ({
    ...deal,
    createdAt: new Date(deal.createdAt),
    updatedAt: new Date(deal.updatedAt)
  });

  const cloneRecord = (record: DealActivityRow): DealActivityRow => ({
    ...record,
    responseJson: JSON.parse(JSON.stringify(record.responseJson)),
    createdAt: new Date(record.createdAt)
  });

  return {
    async listDeals() {
      return [...deals.values()]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id))
        .map(cloneDeal);
    },

    async getDealWithActivity(dealId, limit) {
      const deal = deals.get(dealId);
      if (!deal) return null;
      const recentUpdates = [...records.values()]
        .filter((item) => item.dealId === dealId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
        .slice(0, limit)
        .map(cloneRecord);
      return { deal: cloneDeal(deal), recentUpdates };
    },

    async findIdempotency(key) {
      const found = records.get(key);
      return found ? cloneRecord(found) : null;
    },

    runInTransaction(fn) {
      // Serialize transactions just like PostgreSQL SERIALIZABLE with retry.
      const run = async () => {
        const stagedDeals = new Map<string, RestaurantDealRow>(
          [...deals.entries()].map(([id, value]) => [id, cloneDeal(value)])
        );
        const stagedRecords = new Map<string, DealActivityRow>(
          [...records.entries()].map(([id, value]) => [id, cloneRecord(value)])
        );

        const result = await fn({
          async findIdempotency(key) {
            const found = stagedRecords.get(key);
            return found ? cloneRecord(found) : null;
          },
          async saveIdempotency(entry) {
            if (stagedRecords.has(entry.key)) {
              throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
                code: "P2002",
                clientVersion: "6.12.0"
              });
            }
            const created: DealActivityRow = {
              id: `rec_${nextRecordSeq++}`,
              key: entry.key,
              dealId: entry.dealId,
              method: entry.method,
              path: entry.path,
              requestHash: entry.requestHash,
              statusCode: entry.statusCode,
              responseJson: JSON.parse(JSON.stringify(entry.responseJson)),
              createdAt: new Date()
            };
            stagedRecords.set(created.key, created);
            return cloneRecord(created);
          },
          async findDealById(dealId) {
            const found = stagedDeals.get(dealId);
            return found ? cloneDeal(found) : null;
          },
          async createDeal(data) {
            const now = new Date();
            const created: RestaurantDealRow = {
              id: `deal_${nextDealSeq++}`,
              ...data,
              redemptionCount: 0,
              version: 1,
              createdAt: now,
              updatedAt: now
            };
            stagedDeals.set(created.id, created);
            return cloneDeal(created);
          },
          async updateDealIfMatches(dealId, expectedVersion, minCapacityFloor, data) {
            const current = stagedDeals.get(dealId);
            if (!current || current.version !== expectedVersion) return null;
            if (minCapacityFloor !== null && current.redemptionCount > minCapacityFloor)
              return null;
            const next: RestaurantDealRow = {
              ...current,
              ...data,
              version: current.version + 1,
              updatedAt: new Date()
            };
            stagedDeals.set(dealId, next);
            return cloneDeal(next);
          },
          async incrementRedemptionIfAvailable(
            dealId,
            expectedVersion,
            expectedRedemptionCount,
            quantity,
            idempotencyKey
          ) {
            const current = stagedDeals.get(dealId);
            if (
              !current ||
              current.version !== expectedVersion ||
              !current.isActive ||
              current.redemptionCount !== expectedRedemptionCount ||
              current.redemptionCount + quantity > current.capacity
            ) {
              return null;
            }
            const next: RestaurantDealRow = {
              ...current,
              redemptionCount: current.redemptionCount + quantity,
              idempotencyKey,
              version: current.version + 1,
              updatedAt: new Date()
            };
            stagedDeals.set(dealId, next);
            return cloneDeal(next);
          }
        });

        deals.clear();
        for (const [id, value] of stagedDeals) deals.set(id, value);
        records.clear();
        for (const [key, value] of stagedRecords) records.set(key, value);
        return result;
      };

      const chained = txQueue.then(run, run);
      txQueue = chained.then(
        () => undefined,
        () => undefined
      );
      return chained;
    }
  };
}

describe("deal capacity service", () => {
  it("pauses a live deal, blocks redemptions while paused, and resumes cleanly", async () => {
    const service = createDealCapacityService(createInMemoryDealStore());
    const created = await service.createDeal(
      {
        restaurantName: "Kora Ramen",
        title: "2-for-1 Ramen",
        discountLabel: "2-for-1",
        discountCents: 1600,
        capacity: 5,
        isActive: true
      },
      "create-1"
    );
    const dealId = created.body.deal.id;

    const paused = await service.updateDeal(dealId, { isActive: false }, "pause-1");
    expect(paused.replayed).toBe(false);
    expect(paused.body.deal.state).toBe("PAUSED");
    expect(paused.body.deal.isActive).toBe(false);
    expect(paused.body.deal.version).toBe(2);

    await expect(
      service.redeemDeal(dealId, { quantity: 1 }, "redeem-while-paused")
    ).rejects.toThrow(DealPausedError);

    const resumed = await service.updateDeal(dealId, { isActive: true }, "resume-1");
    expect(resumed.body.deal.state).toBe("ACTIVE");
    expect(resumed.body.deal.remainingRedemptions).toBe(5);
  });

  it("transitions to SOLD_OUT at capacity, blocks overselling, and reopens when raised", async () => {
    const service = createDealCapacityService(createInMemoryDealStore());
    const { body } = await service.createDeal(
      {
        restaurantName: "Forno Alba",
        title: "Free Tiramisu",
        discountLabel: "Free dessert",
        capacity: 2,
        isActive: true
      },
      "forno-create"
    );
    const dealId = body.deal.id;

    const first = await service.redeemDeal(dealId, { quantity: 1 }, "redeem-1");
    expect(first.body.deal.state).toBe("ACTIVE");
    expect(first.body.deal.remainingRedemptions).toBe(1);

    const second = await service.redeemDeal(dealId, { quantity: 1 }, "redeem-2");
    expect(second.body.deal.state).toBe("SOLD_OUT");
    expect(second.body.deal.isSoldOut).toBe(true);
    expect(second.body.deal.redemptionCount).toBe(2);
    expect(second.body.deal.remainingRedemptions).toBe(0);

    await expect(service.redeemDeal(dealId, { quantity: 1 }, "redeem-3")).rejects.toThrow(
      DealSoldOutError
    );

    // Cannot shrink capacity below completed redemptions.
    await expect(service.updateDeal(dealId, { capacity: 1 }, "shrink-bad")).rejects.toThrow(
      DealCapacityConflictError
    );

    // Pausing a sold-out deal shows PAUSED while preserving isSoldOut=true.
    const pausedFull = await service.updateDeal(dealId, { isActive: false }, "pause-full");
    expect(pausedFull.body.deal.state).toBe("PAUSED");
    expect(pausedFull.body.deal.isSoldOut).toBe(true);

    // Raising capacity reopens once resumed.
    await service.updateDeal(dealId, { capacity: 4, isActive: true }, "reopen-1");
    const detail = await service.getDeal(dealId);
    expect(detail.deal.state).toBe("ACTIVE");
    expect(detail.deal.remainingRedemptions).toBe(2);
    expect(detail.recentUpdates.length).toBeGreaterThanOrEqual(4);
  });

  it("replays identical updates even after later changes and rejects conflicting reuse", async () => {
    const service = createDealCapacityService(createInMemoryDealStore());
    const { body } = await service.createDeal(
      {
        restaurantName: "Bistro Linden",
        title: "€12 Off Tasting",
        discountLabel: "€12 off",
        capacity: 10,
        isActive: true
      },
      "bistro-create"
    );
    const dealId = body.deal.id;

    // First update sets capacity=12, isActive=false.
    const first = await service.updateDeal(
      dealId,
      { capacity: 12, isActive: false },
      "idemp-shared-1"
    );
    expect(first.replayed).toBe(false);
    expect(first.body.deal.capacity).toBe(12);
    expect(first.body.deal.version).toBe(2);

    // A later distinct update changes capacity to 15 and resumes.
    const second = await service.updateDeal(
      dealId,
      { capacity: 15, isActive: true },
      "idemp-shared-2"
    );
    expect(second.body.deal.version).toBe(3);

    // Retrying idemp-shared-1 with swapped key order replays the ORIGINAL snapshot cleanly.
    const replayed = await service.updateDeal(
      dealId,
      { isActive: false, capacity: 12 },
      "idemp-shared-1"
    );
    expect(replayed.replayed).toBe(true);
    expect(replayed.statusCode).toBe(200);
    expect(replayed.body.deal.capacity).toBe(12);
    expect(replayed.body.deal.version).toBe(2);

    // Current DB row must still reflect the later v3 update!
    const current = await service.getDeal(dealId);
    expect(current.deal.capacity).toBe(15);
    expect(current.deal.version).toBe(3);

    // Reusing idemp-shared-1 with a DIFFERENT payload throws 409 conflict.
    await expect(
      service.updateDeal(dealId, { isActive: false, capacity: 99 }, "idemp-shared-1")
    ).rejects.toThrow(IdempotencyConflictError);

    // Reusing idemp-shared-1 on a DIFFERENT endpoint/deal throws 409 conflict.
    await expect(service.redeemDeal(dealId, { quantity: 1 }, "idemp-shared-1")).rejects.toThrow(
      IdempotencyConflictError
    );
  });

  it("handles concurrent last-spot redemptions, duplicate retries, and stale versions", async () => {
    const service = createDealCapacityService(createInMemoryDealStore());
    const { body } = await service.createDeal(
      {
        restaurantName: "Nori Bar",
        title: "Half-Price Bao",
        discountLabel: "50% off",
        capacity: 1,
        isActive: true
      },
      "nori-create"
    );
    const dealId = body.deal.id;

    // Two concurrent redemptions compete for 1 remaining spot.
    const [r1, r2] = await Promise.allSettled([
      service.redeemDeal(dealId, { quantity: 1 }, "race-a"),
      service.redeemDeal(dealId, { quantity: 1 }, "race-b")
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(DealSoldOutError);

    // Concurrent retry of identical PATCH with same key produces 1 write + 1 replay.
    const [u1, u2] = await Promise.all([
      service.updateDeal(dealId, { capacity: 5 }, "dup-update-key"),
      service.updateDeal(dealId, { capacity: 5 }, "dup-update-key")
    ]);
    expect([u1.replayed, u2.replayed].sort()).toEqual([false, true]);
    expect(u1.body.deal.version).toBe(u2.body.deal.version);

    // Stale expectedVersion is rejected.
    await expect(
      service.updateDeal(dealId, { capacity: 6, expectedVersion: 1 }, "stale-ver-key")
    ).rejects.toThrow(DealVersionConflictError);

    // Unknown deal returns 404.
    await expect(service.getDeal("missing-deal-id")).rejects.toThrow(DealNotFoundError);
  });

  it("recovers from a P2002 race on concurrent identical idempotency key inserts", async () => {
    const inner = createInMemoryDealStore();
    let intercepted = false;
    const racingStore: DealCapacityStore = {
      ...inner,
      async runInTransaction(fn) {
        if (!intercepted) {
          intercepted = true;
          // Simulate another instance committing the same key just before our insert.
          await inner.runInTransaction(fn);
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
            code: "P2002",
            clientVersion: "6.12.0"
          });
        }
        return inner.runInTransaction(fn);
      }
    };

    const service = createDealCapacityService(racingStore);
    const result = await service.createDeal(
      {
        restaurantName: "Race Bistro",
        title: "Race Test Deal",
        discountLabel: "10% off",
        capacity: 5,
        isActive: true
      },
      "race-create-key"
    );

    expect(result.replayed).toBe(true);
    expect(result.statusCode).toBe(201);
    expect(result.body.deal.title).toBe("Race Test Deal");
  });
});

const databaseUrl = process.env.DATABASE_URL ?? "";
const isLocalDatabase = /@(localhost|127\.0\.0\.1):/.test(databaseUrl);
const describeWithLocalDatabase = databaseUrl && isLocalDatabase ? describe : describe.skip;

describeWithLocalDatabase("deal capacity service (PostgreSQL integration)", () => {
  const db = new PrismaClient();
  const service = createDealCapacityService(createPrismaDealCapacityStore(db));
  const createdDealIds: string[] = [];
  const createdKeys: string[] = [];

  beforeAll(async () => {
    await db.$connect();
  });

  afterEach(async () => {
    if (createdKeys.length > 0) {
      await db.dealIdempotencyRecord.deleteMany({ where: { key: { in: createdKeys } } });
      createdKeys.length = 0;
    }
    if (createdDealIds.length > 0) {
      await db.dealIdempotencyRecord.deleteMany({ where: { dealId: { in: createdDealIds } } });
      await db.restaurantDeal.deleteMany({ where: { id: { in: createdDealIds } } });
      createdDealIds.length = 0;
    }
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  it("enforces CHECK constraints and concurrent last-spot safety in PostgreSQL", async () => {
    const createKey = `pg-create-${Date.now()}`;
    createdKeys.push(createKey);
    const created = await service.createDeal(
      {
        restaurantName: "PG Integration Kitchen",
        title: "Last Seat Tasting",
        discountLabel: "€15 off",
        capacity: 1,
        isActive: true
      },
      createKey
    );
    const dealId = created.body.deal.id;
    createdDealIds.push(dealId);

    // Direct SQL violation of redemptionCount <= capacity must be rejected by PostgreSQL.
    await expect(
      db.restaurantDeal.update({
        where: { id: dealId },
        data: { redemptionCount: 2 }
      })
    ).rejects.toThrow();

    const k1 = `pg-race-1-${Date.now()}`;
    const k2 = `pg-race-2-${Date.now()}`;
    createdKeys.push(k1, k2);

    const outcomes = await Promise.allSettled([
      service.redeemDeal(dealId, { quantity: 1 }, k1),
      service.redeemDeal(dealId, { quantity: 1 }, k2)
    ]);
    expect(outcomes.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((item) => item.status === "rejected")).toHaveLength(1);

    const finalDeal = await service.getDeal(dealId);
    expect(finalDeal.deal.redemptionCount).toBe(1);
    expect(finalDeal.deal.state).toBe("SOLD_OUT");
  });
});
