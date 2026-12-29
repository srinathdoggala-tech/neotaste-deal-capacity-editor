/**
 * Reproducible concurrency verification suite for the Deal Capacity Editor API.
 * Usage:
 *   $env:BASE_URL = "https://neotaste-deal-capacity-editor.vercel.app"
 *   npm run verify:concurrency
 *
 * Creates one isolated test deal, runs three concurrent stress tests against PostgreSQL,
 * and prints exact status-code breakdowns (never modifies seeded sample deals).
 */

const baseUrl = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const runId = Date.now();

function countBy(items, keyFn) {
  return items.reduce((acc, item) => {
    const k = keyFn(item);
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
}

async function main() {
  console.log(`Target: ${baseUrl}`);

  const health = await fetch(`${baseUrl}/api/deals/health`);
  console.log("Health:", health.status, await health.text());
  if (!health.ok) throw new Error("Health check failed.");

  // 1. Create a fresh capacity=1 deal for the race test
  const createdResp = await fetch(`${baseUrl}/api/deals`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `verify-create-${runId}`
    },
    body: JSON.stringify({
      restaurantName: "Concurrency Test Kitchen",
      title: `Race Probe ${runId}`,
      discountLabel: "Test",
      capacity: 1,
      isActive: true
    })
  });
  if (createdResp.status !== 201) {
    throw new Error(
      `Expected 201 on create, got ${createdResp.status}: ${await createdResp.text()}`
    );
  }
  const { deal } = await createdResp.json();
  console.log(`Created deal ${deal.id} (capacity=1, redemptionCount=0)`);

  // 2. Fire 10 simultaneous redemptions competing for 1 spot
  const redeemResults = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      fetch(`${baseUrl}/api/deals/${deal.id}/redeem`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `verify-race-${runId}-${idx}`
        },
        body: JSON.stringify({ quantity: 1 })
      }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))
    )
  );
  const redeemCounts = countBy(redeemResults, (r) =>
    r.status === 200 ? "200 OK" : `${r.status} ${r.body?.error?.code ?? "ERR"}`
  );
  console.log("10x parallel last-spot redeems:", redeemCounts);
  if ((redeemCounts["200 OK"] ?? 0) !== 1) {
    throw new Error(`Oversell/undersell detected: ${JSON.stringify(redeemCounts)}`);
  }

  // 3. Fire 5 simultaneous identical PATCH retries with the same Idempotency-Key
  const dupKey = `verify-dup-${runId}`;
  const dupResults = await Promise.all(
    Array.from({ length: 5 }, () =>
      fetch(`${baseUrl}/api/deals/${deal.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": dupKey
        },
        body: JSON.stringify({ capacity: 3 })
      }).then((r) => ({
        status: r.status,
        replayed: r.headers.get("idempotency-replayed") === "true"
      }))
    )
  );
  const dupCounts = countBy(dupResults, (r) => `${r.status}${r.replayed ? " REPLAYED" : " FRESH"}`);
  console.log("5x parallel identical PATCH retries:", dupCounts);
  if (dupResults.some((r) => r.status !== 200)) {
    throw new Error(`Unexpected failure during duplicate retries: ${JSON.stringify(dupCounts)}`);
  }

  // 4. Fire 5 simultaneous conflicting payloads reusing the same Idempotency-Key
  const conflictKey = `verify-conflict-${runId}`;
  const conflictResults = await Promise.all(
    [4, 5, 6, 7, 8].map((capacity) =>
      fetch(`${baseUrl}/api/deals/${deal.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": conflictKey
        },
        body: JSON.stringify({ capacity })
      }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))
    )
  );
  const conflictCounts = countBy(conflictResults, (r) =>
    r.status === 200 ? "200 OK" : `${r.status} ${r.body?.error?.code ?? "ERR"}`
  );
  console.log("5x parallel conflicting payloads (same key):", conflictCounts);
  if (
    (conflictCounts["200 OK"] ?? 0) !== 1 ||
    (conflictCounts["409 IDEMPOTENCY_KEY_CONFLICT"] ?? 0) !== 4
  ) {
    throw new Error(`Unexpected conflict breakdown: ${JSON.stringify(conflictCounts)}`);
  }

  // 5. Final invariant check
  const finalResp = await fetch(`${baseUrl}/api/deals/${deal.id}`);
  const finalDetail = await finalResp.json();
  console.log("Final deal:", {
    id: finalDetail.deal.id,
    redemptionCount: finalDetail.deal.redemptionCount,
    capacity: finalDetail.deal.capacity,
    state: finalDetail.deal.state,
    version: finalDetail.deal.version,
    persistedLedgerRows: finalDetail.recentUpdates.length
  });
  if (finalDetail.deal.redemptionCount !== 1 || finalDetail.deal.state !== "ACTIVE") {
    throw new Error("Final invariant check failed.");
  }

  console.log("ALL CONCURRENCY INVARIANTS PASSED.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
