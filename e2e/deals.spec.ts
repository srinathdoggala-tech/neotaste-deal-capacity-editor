import { expect, test } from "@playwright/test";

test("partner deal capacity editor enforces pause, sold-out, replay, and conflict", async ({
  page
}) => {
  const unique = Date.now();
  const title = `E2E Bao Deal ${unique}`;

  await page.goto("/deals");
  await expect(
    page.getByRole("heading", { name: "Control deal capacity in real time." })
  ).toBeVisible();

  await page.getByLabel("Restaurant name").fill("E2E Test Kitchen");
  await page.getByLabel("Deal title").fill(title);
  await page.getByLabel("Discount label").fill("2-for-1");
  await page.getByLabel("Capacity cap").fill("1");
  await page.getByRole("button", { name: "Create deal" }).click();

  const card = page.locator("article", { has: page.getByRole("heading", { name: title }) });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Active");
  await expect(card).toContainText("0 / 1 redeemed");

  // Pause blocks redemption
  await card.getByRole("button", { name: "Pause deal" }).click();
  await expect(card).toContainText("Paused");
  await expect(card.getByRole("button", { name: "Redeem 1 spot" })).toBeDisabled();

  // Resume and hit SOLD OUT
  await card.getByRole("button", { name: "Resume deal" }).click();
  await expect(card).toContainText("Active");
  await card.getByRole("button", { name: "Redeem 1 spot" }).click();
  await expect(card).toContainText("SOLD OUT — 0 spots remaining.");
  await expect(card.getByRole("button", { name: "Redeem 1 spot" })).toBeDisabled();

  // Replay exact last request -> Idempotency-Replayed: true
  await page.getByRole("button", { name: /Retry exact request/ }).click();
  await expect(page.getByText(/Idempotency-Replayed: true/)).toBeVisible();

  // Reuse same key with conflicting payload -> 409 Conflict
  await page.getByRole("button", { name: /Reuse same key with different payload/ }).click();
  await expect(page.getByText(/409 Blocked as expected/)).toBeVisible();

  // Raise capacity reopens the deal
  await card.getByRole("button", { name: "+5 cap" }).click();
  await expect(card).toContainText("1 / 6 redeemed");
  await expect(card.getByRole("button", { name: "Redeem 1 spot" })).toBeEnabled();
});
