-- Restaurant deal capacity editor model and idempotency ledger.
-- Core invariants are enforced in PostgreSQL so concurrent writers cannot oversell
-- a deal or lower capacity below completed redemptions.

CREATE TABLE "RestaurantDeal" (
    "id" TEXT NOT NULL,
    "restaurantName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "discountLabel" TEXT NOT NULL,
    "discountCents" INTEGER,
    "capacity" INTEGER NOT NULL,
    "redemptionCount" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "idempotencyKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RestaurantDeal_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RestaurantDeal_restaurantName_non_empty" CHECK (char_length(btrim("restaurantName")) >= 1),
    CONSTRAINT "RestaurantDeal_title_non_empty" CHECK (char_length(btrim("title")) >= 1),
    CONSTRAINT "RestaurantDeal_discountLabel_non_empty" CHECK (char_length(btrim("discountLabel")) >= 1),
    CONSTRAINT "RestaurantDeal_discountCents_positive" CHECK ("discountCents" IS NULL OR "discountCents" > 0),
    CONSTRAINT "RestaurantDeal_capacity_bounds" CHECK ("capacity" >= 1 AND "capacity" <= 1000000),
    CONSTRAINT "RestaurantDeal_redemptionCount_non_negative" CHECK ("redemptionCount" >= 0),
    CONSTRAINT "RestaurantDeal_redemptionCount_lte_capacity" CHECK ("redemptionCount" <= "capacity"),
    CONSTRAINT "RestaurantDeal_version_positive" CHECK ("version" >= 1),
    CONSTRAINT "RestaurantDeal_idempotencyKey_non_empty" CHECK ("idempotencyKey" IS NULL OR (char_length(btrim("idempotencyKey")) >= 1 AND char_length("idempotencyKey") <= 128))
);

CREATE TABLE "DealIdempotencyRecord" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "dealId" TEXT,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "statusCode" INTEGER NOT NULL,
    "responseJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DealIdempotencyRecord_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DealIdempotencyRecord_key_bounds" CHECK (char_length(btrim("key")) >= 1 AND char_length("key") <= 128),
    CONSTRAINT "DealIdempotencyRecord_method_non_empty" CHECK (char_length(btrim("method")) >= 1),
    CONSTRAINT "DealIdempotencyRecord_path_non_empty" CHECK (char_length(btrim("path")) >= 1),
    CONSTRAINT "DealIdempotencyRecord_requestHash_hex" CHECK ("requestHash" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "DealIdempotencyRecord_statusCode_bounds" CHECK ("statusCode" >= 100 AND "statusCode" <= 599)
);

CREATE INDEX "RestaurantDeal_isActive_createdAt_idx" ON "RestaurantDeal"("isActive", "createdAt");
CREATE INDEX "RestaurantDeal_restaurantName_idx" ON "RestaurantDeal"("restaurantName");

CREATE UNIQUE INDEX "DealIdempotencyRecord_key_key" ON "DealIdempotencyRecord"("key");
CREATE INDEX "DealIdempotencyRecord_dealId_createdAt_idx" ON "DealIdempotencyRecord"("dealId", "createdAt");
CREATE INDEX "DealIdempotencyRecord_createdAt_idx" ON "DealIdempotencyRecord"("createdAt");

ALTER TABLE "DealIdempotencyRecord"
    ADD CONSTRAINT "DealIdempotencyRecord_dealId_fkey"
    FOREIGN KEY ("dealId") REFERENCES "RestaurantDeal"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;
