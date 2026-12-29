import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

const sampleDeals = [
  {
    id: "deal_kora_ramen_2for1",
    restaurantName: "Kora Ramen Mitte",
    title: "2-for-1 Tonkotsu Bowls",
    description: "Valid Tue–Thu lunch service. One redemption per table visit.",
    discountLabel: "2-for-1",
    discountCents: 1600,
    capacity: 40,
    redemptionCount: 18,
    isActive: true,
    idempotencyKey: "seed:kora-ramen:v1"
  },
  {
    id: "deal_bistro_linden_last_spot",
    restaurantName: "Bistro Linden",
    title: "€12 Off Tasting Flight",
    description: "One spot left — redeem once to verify the automatic sold-out lock.",
    discountLabel: "€12 off",
    discountCents: 1200,
    capacity: 25,
    redemptionCount: 24,
    isActive: true,
    idempotencyKey: "seed:bistro-linden:v1"
  },
  {
    id: "deal_forno_alba_sold_out",
    restaurantName: "Forno Alba",
    title: "Free Tiramisu with Two Mains",
    description: "Friday dinner allocation completely claimed. Raise capacity to reopen.",
    discountLabel: "Free dessert",
    discountCents: 950,
    capacity: 20,
    redemptionCount: 20,
    isActive: true,
    idempotencyKey: "seed:forno-alba:v1"
  },
  {
    id: "deal_cafe_nord_paused",
    restaurantName: "Café Nord Kreuzberg",
    title: "20% Off Brunch Boards",
    description: "Temporarily paused during kitchen equipment maintenance.",
    discountLabel: "20% off",
    discountCents: null,
    capacity: 30,
    redemptionCount: 11,
    isActive: false,
    idempotencyKey: "seed:cafe-nord:v1"
  }
];

function hashSeed(id: string, payload: unknown) {
  return createHash("sha256")
    .update(`POST /api/deals\n${id}\n${JSON.stringify(payload)}`)
    .digest("hex");
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL must be set before running seed:deals.");
  }

  const db = new PrismaClient();
  try {
    let inserted = 0;
    for (const deal of sampleDeals) {
      const existing = await db.restaurantDeal.findUnique({
        where: { id: deal.id },
        select: { id: true }
      });
      if (existing) continue;

      await db.$transaction(async (tx) => {
        const created = await tx.restaurantDeal.create({ data: deal });
        await tx.dealIdempotencyRecord.create({
          data: {
            key: deal.idempotencyKey,
            dealId: created.id,
            method: "POST",
            path: "/api/deals",
            requestHash: hashSeed(deal.id, deal),
            statusCode: 201,
            responseJson: {
              deal: {
                ...created,
                remainingRedemptions: Math.max(0, created.capacity - created.redemptionCount),
                isSoldOut: created.redemptionCount >= created.capacity,
                state: !created.isActive
                  ? "PAUSED"
                  : created.redemptionCount >= created.capacity
                    ? "SOLD_OUT"
                    : "ACTIVE",
                createdAt: created.createdAt.toISOString(),
                updatedAt: created.updatedAt.toISOString()
              }
            }
          }
        });
      });
      inserted += 1;
    }

    console.log(
      `Seed complete: ${inserted} new partner deal(s) created (${sampleDeals.length} total fixtures).`
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed to seed deals.");
  process.exitCode = 1;
});
