import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { DealView } from "@/server/deals/model";
import { DealsEditor } from "./deals-editor";

function makeDeal(overrides: Partial<DealView>): DealView {
  return {
    id: "deal_base",
    restaurantName: "Kora Ramen",
    title: "2-for-1 Ramen",
    description: "Lunch service only.",
    discountLabel: "2-for-1",
    discountCents: 1600,
    capacity: 10,
    redemptionCount: 4,
    remainingRedemptions: 6,
    utilizationPercent: 40,
    isActive: true,
    isSoldOut: false,
    state: "ACTIVE",
    idempotencyKey: "seed:kora",
    version: 1,
    createdAt: "2026-12-29T00:00:00.000Z",
    updatedAt: "2026-12-29T00:00:00.000Z",
    ...overrides
  };
}

describe("DealsEditor partner UI", () => {
  it("renders ACTIVE, PAUSED, and SOLD OUT states clearly with accurate button states", () => {
    const html = renderToStaticMarkup(
      <DealsEditor
        initialDeals={[
          makeDeal({ id: "d-active", title: "Live Lunch Offer" }),
          makeDeal({
            id: "d-paused",
            title: "Maintenance Brunch",
            isActive: false,
            state: "PAUSED"
          }),
          makeDeal({
            id: "d-sold-out",
            title: "Capped Tasting",
            capacity: 20,
            redemptionCount: 20,
            remainingRedemptions: 0,
            utilizationPercent: 100,
            isSoldOut: true,
            state: "SOLD_OUT"
          })
        ]}
        initialError={null}
      />
    );

    expect(html).toContain("Live Lunch Offer");
    expect(html).toContain("Maintenance Brunch");
    expect(html).toContain("Capped Tasting");
    expect(html).toContain("SOLD OUT — 0 spots remaining.");
    expect(html).toContain("Pause deal");
    expect(html).toContain("Resume deal");
    expect(html).toContain("Concurrency race simulator");
    expect(html).toContain("Fire 5 parallel redeems");
    expect(html).toContain("View DB audit history");
    expect(html).toContain("Edit details");
    expect(html).toContain("OpenAPI 3.1");
    expect(html).toContain("Health probe");
    expect(html).toContain("Idempotency &amp; conflict lab");
    expect(html).toContain("https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor");
  });

  it("highlights a last-spot warning when exactly one redemption remains", () => {
    const html = renderToStaticMarkup(
      <DealsEditor
        initialDeals={[
          makeDeal({
            id: "d-last",
            title: "Final Spot Offer",
            capacity: 25,
            redemptionCount: 24,
            remainingRedemptions: 1,
            utilizationPercent: 96
          })
        ]}
        initialError={null}
      />
    );

    expect(html).toContain("1 spot left — next redemption locks this deal as SOLD OUT.");
  });

  it("shows an honest PostgreSQL setup alert and empty state when database is offline", () => {
    const html = renderToStaticMarkup(
      <DealsEditor
        initialDeals={[]}
        initialError="PostgreSQL is not reachable yet or migrations have not been applied."
      />
    );

    expect(html).toContain("Database connection required");
    expect(html).toContain("npm run prisma:migrate:deploy");
    expect(html).toContain("No deals match this view");
  });
});
