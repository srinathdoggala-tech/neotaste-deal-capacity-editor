import { Prisma, type PrismaClient } from "@prisma/client";

import { createRetryingTransactionClient } from "@/server/serializable-transaction";
import {
  DealCapacityConflictError,
  DealConcurrencyConflictError,
  DealNotFoundError,
  DealPausedError,
  DealSoldOutError,
  DealVersionConflictError,
  IdempotencyConflictError,
  computeRequestHash,
  createDealBodySchema,
  dealIdSchema,
  normalizeIdempotencyKey,
  presentDeal,
  presentDealActivity,
  redeemDealBodySchema,
  updateDealBodySchema,
  type CreateDealInput,
  type DealActivityRow,
  type DealDetailView,
  type DealView,
  type RedeemDealInput,
  type RestaurantDealRow,
  type UpdateDealInput
} from "./model";

export type IdempotentResult<T> = {
  statusCode: number;
  body: T;
  replayed: boolean;
  idempotencyKey: string;
};

export type DealTransactionContext = {
  findIdempotency(key: string): Promise<DealActivityRow | null>;
  saveIdempotency(entry: {
    key: string;
    dealId: string | null;
    method: string;
    path: string;
    requestHash: string;
    statusCode: number;
    responseJson: Prisma.InputJsonValue;
  }): Promise<DealActivityRow>;
  findDealById(dealId: string): Promise<RestaurantDealRow | null>;
  createDeal(data: {
    restaurantName: string;
    title: string;
    description: string | null;
    discountLabel: string;
    discountCents: number | null;
    capacity: number;
    isActive: boolean;
    idempotencyKey: string;
  }): Promise<RestaurantDealRow>;
  updateDealIfMatches(
    dealId: string,
    expectedVersion: number,
    minCapacityFloor: number | null,
    data: {
      restaurantName?: string;
      title?: string;
      description?: string | null;
      discountLabel?: string;
      discountCents?: number | null;
      capacity?: number;
      isActive?: boolean;
      idempotencyKey: string;
    }
  ): Promise<RestaurantDealRow | null>;
  incrementRedemptionIfAvailable(
    dealId: string,
    expectedVersion: number,
    expectedRedemptionCount: number,
    quantity: number,
    idempotencyKey: string
  ): Promise<RestaurantDealRow | null>;
};

export type DealCapacityStore = {
  listDeals(): Promise<RestaurantDealRow[]>;
  getDealWithActivity(
    dealId: string,
    activityLimit: number
  ): Promise<{ deal: RestaurantDealRow; recentUpdates: DealActivityRow[] } | null>;
  findIdempotency(key: string): Promise<DealActivityRow | null>;
  runInTransaction<T>(fn: (tx: DealTransactionContext) => Promise<T>): Promise<T>;
};

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function isSerializationError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
}

function isCheckConstraintError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2004" || error.message.includes("RestaurantDeal_");
  }
  return error instanceof Error && error.message.includes("violates check constraint");
}

export function createPrismaDealCapacityStore(db: PrismaClient): DealCapacityStore {
  // Higher retry bound so high-contention last-spot races converge cleanly to DEAL_SOLD_OUT.
  const retryingDb = createRetryingTransactionClient(db, 5);

  return {
    listDeals() {
      return db.restaurantDeal.findMany({
        orderBy: [{ createdAt: "desc" }, { id: "asc" }]
      });
    },

    async getDealWithActivity(dealId, activityLimit) {
      const [deal, recentUpdates] = await Promise.all([
        db.restaurantDeal.findUnique({ where: { id: dealId } }),
        db.dealIdempotencyRecord.findMany({
          where: { dealId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: activityLimit
        })
      ]);
      if (!deal) return null;
      return { deal, recentUpdates };
    },

    findIdempotency(key) {
      return db.dealIdempotencyRecord.findUnique({ where: { key } });
    },

    runInTransaction(fn) {
      return retryingDb.$transaction(
        async (tx) => {
          const context: DealTransactionContext = {
            findIdempotency(key) {
              return tx.dealIdempotencyRecord.findUnique({ where: { key } });
            },

            saveIdempotency(entry) {
              return tx.dealIdempotencyRecord.create({ data: entry });
            },

            findDealById(dealId) {
              return tx.restaurantDeal.findUnique({ where: { id: dealId } });
            },

            createDeal(data) {
              return tx.restaurantDeal.create({ data });
            },

            async updateDealIfMatches(dealId, expectedVersion, minCapacityFloor, data) {
              const result = await tx.restaurantDeal.updateMany({
                where: {
                  id: dealId,
                  version: expectedVersion,
                  ...(minCapacityFloor !== null
                    ? { redemptionCount: { lte: minCapacityFloor } }
                    : {})
                },
                data: {
                  ...data,
                  version: { increment: 1 }
                }
              });
              if (result.count !== 1) return null;
              return tx.restaurantDeal.findUnique({ where: { id: dealId } });
            },

            async incrementRedemptionIfAvailable(
              dealId,
              expectedVersion,
              expectedRedemptionCount,
              quantity,
              idempotencyKey
            ) {
              const result = await tx.restaurantDeal.updateMany({
                where: {
                  id: dealId,
                  version: expectedVersion,
                  isActive: true,
                  redemptionCount: expectedRedemptionCount
                },
                data: {
                  redemptionCount: { increment: quantity },
                  idempotencyKey,
                  version: { increment: 1 }
                }
              });
              if (result.count !== 1) return null;
              return tx.restaurantDeal.findUnique({ where: { id: dealId } });
            }
          };

          return fn(context);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );
    }
  };
}

function replayIfPresent<T>(
  existing: DealActivityRow | null,
  expected: { key: string; method: string; path: string; requestHash: string }
): IdempotentResult<T> | null {
  if (!existing) return null;
  if (
    existing.method !== expected.method ||
    existing.path !== expected.path ||
    existing.requestHash !== expected.requestHash
  ) {
    throw new IdempotencyConflictError();
  }
  return {
    statusCode: existing.statusCode,
    body: existing.responseJson as T,
    replayed: true,
    idempotencyKey: expected.key
  };
}

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export function createDealCapacityService(store: DealCapacityStore) {
  async function executeIdempotent<T>(params: {
    key: string;
    method: string;
    path: string;
    canonicalPayload: unknown;
    work: (
      tx: DealTransactionContext,
      requestHash: string
    ) => Promise<{
      statusCode: number;
      dealId: string;
      body: T;
    }>;
  }): Promise<IdempotentResult<T>> {
    const requestHash = computeRequestHash(params.method, params.path, params.canonicalPayload);

    try {
      return await store.runInTransaction(async (tx) => {
        const existing = await tx.findIdempotency(params.key);
        const replayed = replayIfPresent<T>(existing, {
          key: params.key,
          method: params.method,
          path: params.path,
          requestHash
        });
        if (replayed) return replayed;

        const outcome = await params.work(tx, requestHash);
        await tx.saveIdempotency({
          key: params.key,
          dealId: outcome.dealId,
          method: params.method,
          path: params.path,
          requestHash,
          statusCode: outcome.statusCode,
          responseJson: toJsonValue(outcome.body)
        });

        return {
          statusCode: outcome.statusCode,
          body: outcome.body,
          replayed: false,
          idempotencyKey: params.key
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const committed = await store.findIdempotency(params.key);
        const replayed = replayIfPresent<T>(committed, {
          key: params.key,
          method: params.method,
          path: params.path,
          requestHash
        });
        if (replayed) return replayed;
        throw new DealConcurrencyConflictError();
      }
      if (isSerializationError(error)) {
        throw new DealConcurrencyConflictError();
      }
      if (isCheckConstraintError(error)) {
        throw new DealConcurrencyConflictError();
      }
      throw error;
    }
  }

  return {
    async listDeals(): Promise<DealView[]> {
      const rows = await store.listDeals();
      return rows.map(presentDeal);
    },

    async getDeal(rawDealId: string, activityLimit = 12): Promise<DealDetailView> {
      const dealId = dealIdSchema.parse(rawDealId);
      const found = await store.getDealWithActivity(dealId, activityLimit);
      if (!found) throw new DealNotFoundError();
      return {
        deal: presentDeal(found.deal),
        recentUpdates: found.recentUpdates.map(presentDealActivity)
      };
    },

    async createDeal(
      rawInput: CreateDealInput,
      rawIdempotencyKey: string
    ): Promise<IdempotentResult<{ deal: DealView }>> {
      const key = normalizeIdempotencyKey(rawIdempotencyKey);
      const parsed = createDealBodySchema.parse(rawInput);
      const canonicalPayload = {
        restaurantName: parsed.restaurantName,
        title: parsed.title,
        description: parsed.description ?? null,
        discountLabel: parsed.discountLabel,
        discountCents: parsed.discountCents ?? null,
        capacity: parsed.capacity,
        isActive: parsed.isActive ?? true
      };

      return executeIdempotent({
        key,
        method: "POST",
        path: "/api/deals",
        canonicalPayload,
        work: async (tx) => {
          const created = await tx.createDeal({
            ...canonicalPayload,
            idempotencyKey: key
          });
          return {
            statusCode: 201,
            dealId: created.id,
            body: { deal: presentDeal(created) }
          };
        }
      });
    },

    async updateDeal(
      rawDealId: string,
      rawPatch: UpdateDealInput,
      rawIdempotencyKey: string
    ): Promise<IdempotentResult<{ deal: DealView }>> {
      const dealId = dealIdSchema.parse(rawDealId);
      const key = normalizeIdempotencyKey(rawIdempotencyKey);
      const parsed = updateDealBodySchema.parse(rawPatch);
      const canonicalPayload = {
        ...(parsed.restaurantName !== undefined ? { restaurantName: parsed.restaurantName } : {}),
        ...(parsed.title !== undefined ? { title: parsed.title } : {}),
        ...(parsed.description !== undefined
          ? { description: parsed.description === "" ? null : parsed.description }
          : {}),
        ...(parsed.discountLabel !== undefined ? { discountLabel: parsed.discountLabel } : {}),
        ...(parsed.discountCents !== undefined ? { discountCents: parsed.discountCents } : {}),
        ...(parsed.capacity !== undefined ? { capacity: parsed.capacity } : {}),
        ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
        ...(parsed.expectedVersion !== undefined ? { expectedVersion: parsed.expectedVersion } : {})
      };

      return executeIdempotent({
        key,
        method: "PATCH",
        path: `/api/deals/${dealId}`,
        canonicalPayload,
        work: async (tx) => {
          const current = await tx.findDealById(dealId);
          if (!current) throw new DealNotFoundError();

          if (parsed.expectedVersion !== undefined && parsed.expectedVersion !== current.version) {
            throw new DealVersionConflictError(parsed.expectedVersion, current.version);
          }

          if (parsed.capacity !== undefined && parsed.capacity < current.redemptionCount) {
            throw new DealCapacityConflictError(current.redemptionCount, parsed.capacity);
          }

          const updated = await tx.updateDealIfMatches(
            dealId,
            current.version,
            parsed.capacity ?? null,
            {
              ...(parsed.restaurantName !== undefined
                ? { restaurantName: parsed.restaurantName }
                : {}),
              ...(parsed.title !== undefined ? { title: parsed.title } : {}),
              ...(parsed.description !== undefined
                ? { description: parsed.description === "" ? null : parsed.description }
                : {}),
              ...(parsed.discountLabel !== undefined
                ? { discountLabel: parsed.discountLabel }
                : {}),
              ...(parsed.discountCents !== undefined
                ? { discountCents: parsed.discountCents }
                : {}),
              ...(parsed.capacity !== undefined ? { capacity: parsed.capacity } : {}),
              ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
              idempotencyKey: key
            }
          );

          if (!updated) {
            throw new DealConcurrencyConflictError();
          }

          return {
            statusCode: 200,
            dealId: updated.id,
            body: { deal: presentDeal(updated) }
          };
        }
      });
    },

    async redeemDeal(
      rawDealId: string,
      rawInput: RedeemDealInput,
      rawIdempotencyKey: string
    ): Promise<IdempotentResult<{ deal: DealView; redeemedQuantity: number }>> {
      const dealId = dealIdSchema.parse(rawDealId);
      const key = normalizeIdempotencyKey(rawIdempotencyKey);
      const parsed = redeemDealBodySchema.parse(rawInput);
      const quantity = parsed.quantity ?? 1;

      return executeIdempotent({
        key,
        method: "POST",
        path: `/api/deals/${dealId}/redeem`,
        canonicalPayload: { quantity },
        work: async (tx) => {
          const current = await tx.findDealById(dealId);
          if (!current) throw new DealNotFoundError();

          if (!current.isActive) {
            throw new DealPausedError();
          }

          const remaining = Math.max(0, current.capacity - current.redemptionCount);
          if (quantity > remaining) {
            throw new DealSoldOutError(remaining);
          }

          const updated = await tx.incrementRedemptionIfAvailable(
            dealId,
            current.version,
            current.redemptionCount,
            quantity,
            key
          );

          if (!updated) {
            throw new DealConcurrencyConflictError();
          }

          return {
            statusCode: 200,
            dealId: updated.id,
            body: {
              deal: presentDeal(updated),
              redeemedQuantity: quantity
            }
          };
        }
      });
    }
  };
}

export type DealCapacityService = ReturnType<typeof createDealCapacityService>;
