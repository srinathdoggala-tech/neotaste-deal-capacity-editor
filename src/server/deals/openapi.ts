export const dealCapacityOpenApi = {
  openapi: "3.1.0",
  info: {
    title: "NeoTaste Deal Capacity Editor API",
    version: "0.1.0",
    description:
      "PostgreSQL-backed partner API for creating restaurant deals, capping redemptions, pausing/resuming offers, handling sold-out locks, and enforcing idempotent mutations under concurrency."
  },
  servers: [{ url: "/" }],
  paths: {
    "/api/deals/health": {
      get: {
        summary: "Database readiness & latency probe",
        responses: {
          "200": { description: "PostgreSQL reachable and deal table queryable." },
          "503": { description: "Database unavailable or migrations missing." }
        }
      }
    },
    "/api/deals": {
      get: {
        summary: "List all restaurant deals with derived capacity state",
        responses: {
          "200": {
            description: "Array of deals with derived ACTIVE, PAUSED, or SOLD_OUT state."
          },
          "503": { description: "PostgreSQL unavailable." }
        }
      },
      post: {
        summary: "Create a partner deal (idempotent)",
        parameters: [
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string", minLength: 1, maxLength: 128 }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                required: ["restaurantName", "title", "discountLabel", "capacity"],
                properties: {
                  restaurantName: { type: "string", maxLength: 120 },
                  title: { type: "string", maxLength: 160 },
                  description: { type: ["string", "null"], maxLength: 1000 },
                  discountLabel: { type: "string", maxLength: 60 },
                  discountCents: { type: ["integer", "null"], minimum: 1 },
                  capacity: { type: "integer", minimum: 1, maximum: 1000000 },
                  isActive: { type: "boolean", default: true }
                }
              }
            }
          }
        },
        responses: {
          "201": {
            description: "Created (or replayed when Idempotency-Replayed header is true)."
          },
          "400": { description: "Validation or Idempotency-Key error." },
          "403": { description: "Foreign Origin header rejected." },
          "409": { description: "IDEMPOTENCY_KEY_CONFLICT." },
          "413": { description: "Payload exceeds 16 KB limit." }
        }
      }
    },
    "/api/deals/{dealId}": {
      get: {
        summary: "Get one deal and its persisted DealIdempotencyRecord audit history",
        parameters: [{ name: "dealId", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": { description: "Deal detail and recent idempotency records." },
          "404": { description: "Deal not found." }
        }
      },
      patch: {
        summary: "Update deal terms, capacity, or active state (idempotent + optimistic version)",
        parameters: [
          { name: "dealId", in: "path", required: true, schema: { type: "string" } },
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string", minLength: 1, maxLength: 128 }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  restaurantName: { type: "string", maxLength: 120 },
                  title: { type: "string", maxLength: 160 },
                  description: { type: ["string", "null"], maxLength: 1000 },
                  discountLabel: { type: "string", maxLength: 60 },
                  discountCents: { type: ["integer", "null"], minimum: 1 },
                  capacity: { type: "integer", minimum: 1, maximum: 1000000 },
                  isActive: { type: "boolean" },
                  expectedVersion: { type: "integer", minimum: 1 }
                }
              }
            }
          }
        },
        responses: {
          "200": {
            description: "Updated (or replayed when Idempotency-Replayed header is true)."
          },
          "400": { description: "Validation error (rejects unknown fields like redemptionCount)." },
          "404": { description: "Deal not found." },
          "409": {
            description:
              "IDEMPOTENCY_KEY_CONFLICT, VERSION_CONFLICT, or CAPACITY_BELOW_REDEMPTIONS."
          }
        }
      }
    },
    "/api/deals/{dealId}/redeem": {
      post: {
        summary: "Atomically redeem deal spots within capacity (idempotent)",
        parameters: [
          { name: "dealId", in: "path", required: true, schema: { type: "string" } },
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: { type: "string", minLength: 1, maxLength: 128 }
          }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  quantity: { type: "integer", minimum: 1, maximum: 50, default: 1 }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Redemption recorded (or replayed)." },
          "400": { description: "Validation or Idempotency-Key error." },
          "404": { description: "Deal not found." },
          "409": {
            description: "DEAL_PAUSED, DEAL_SOLD_OUT, IDEMPOTENCY_KEY_CONFLICT, or race conflict."
          }
        }
      }
    }
  }
} as const;
