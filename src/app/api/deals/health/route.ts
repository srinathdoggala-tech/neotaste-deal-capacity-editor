import { prisma } from "@/server/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();
  try {
    const [dealCount, idempotencyCount] = await Promise.all([
      prisma.restaurantDeal.count(),
      prisma.dealIdempotencyRecord.count()
    ]);

    return Response.json(
      {
        status: "ok",
        database: "reachable",
        counts: {
          deals: dealCount,
          idempotencyRecords: idempotencyCount
        },
        latencyMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString()
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }
      }
    );
  } catch {
    return Response.json(
      {
        status: "degraded",
        database: "unreachable",
        latencyMs: Date.now() - startedAt,
        checkedAt: new Date().toISOString()
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        }
      }
    );
  }
}
