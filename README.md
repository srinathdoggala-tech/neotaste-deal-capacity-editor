<div align="center">

<img src="docs/images/hero-banner.jpg" alt="NeoTaste Deal Capacity Editor geometric banner" width="100%" />

# NeoTaste Deal Capacity Editor

**A PostgreSQL-backed Next.js & Node partner console for capping restaurant deals, pausing live offers, enforcing sold-out states, and guaranteeing idempotent updates under concurrency.**

[![Next.js 16](https://img.shields.io/badge/Next.js-16.4.5-142a24?style=flat-square&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-143d35?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Prisma 6.12.0](https://img.shields.io/badge/Prisma-6.12.0-143d35?style=flat-square&logo=prisma&logoColor=c9ef5b)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-142a24?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![CI](https://img.shields.io/badge/CI-298%2F298_tests_%2B_19_E2E_passed-65a30d?style=flat-square)](https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor/actions/runs/52576461315)
[![Prod Audit](https://img.shields.io/badge/npm_audit_--omit%3Ddev-0_vulnerabilities-65a30d?style=flat-square)](docs/SECURITY.md)

[**Live Demo (`/deals`)**](https://neotaste-deal-capacity-editor.vercel.app/deals) · [Landing Page](https://neotaste-deal-capacity-editor.vercel.app) · [Repository](https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor) · [3-Min Review Guide](#-evaluator-reading-guide-3-minutes) · [Data Choices](#-data-choices--concurrency-guarantees) · [API Reference](#-node-api-reference) · [Tests](#-verification--test-matrix) · [Local Setup](#-local-setup)

> **Live deployment (PostgreSQL-backed):** **[neotaste-deal-capacity-editor.vercel.app/deals](https://neotaste-deal-capacity-editor.vercel.app/deals)** — public, no login required, connected to **Neon PostgreSQL** with all migrations applied and 4 sample partner deals seeded (including **Bistro Linden** at `24/25` so you can click **Redeem 1 spot** once to trigger **`SOLD OUT`**). All **298 unit/PostgreSQL 18 integration tests** and **19 Playwright E2E/smoke tests** pass in [CI run `52576461315`](https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor/actions/runs/52576461315).

</div>

---

## Demo Video (Silent, Plays Inline)

<p align="center">
  <img src="docs/images/demo.gif" alt="Silent walkthrough of Deal Capacity Editor: pause, resume, redeem last spot to SOLD OUT, exact retry 200 REPLAYED, conflicting key 409, and raise capacity +5 to reopen" width="100%" />
</p>

<sub>**19-second silent walkthrough** of the real Next.js UI (no audio): pause → resume → redeem final spot (<code>24/25 → 25/25 SOLD OUT</code>) → retry exact <code>Idempotency-Key</code> (<code>200 REPLAYED</code>) → reuse key with a mutated payload (<code>409 IDEMPOTENCY_KEY_CONFLICT</code>) → raise capacity <code>+5</code> to reopen (<code>25/30 ACTIVE</code>). Recorded with Playwright against the production build; a silent H.264 copy is also stored at <code>docs/images/demo.mp4</code> (0.49 MB).</sub>

---

## Why This Exists

Partner restaurants adjust special offers to real kitchen capacity. If two tabs pause or redeem the last spot at the same time—or a flaky mobile network retries a request—a naive `UPDATE` double-counts redemptions, silently overwrites state, or oversells the deal.

This project provides:

1. **A focused Partner Deal Capacity Editor (`/deals`)** and **idempotent Node API (`/api/deals*`)** backed by PostgreSQL with hard `CHECK` constraints, `Serializable` transactions, and a replay/conflict-detecting `Idempotency-Key` ledger.
2. **A full multi-tenant Restaurant Promotion Platform (`/demo`, `/app`, `/login`)** in the same repository demonstrating how the same transactional PostgreSQL discipline scales to Owner/Manager/Staff RBAC, phone-based customer identity, Best Deal checkout, void-preserving audit trails, and honest promotion-linked reporting.

> **Transparency & Provenance:** This repository extends an existing open-source multi-tenant restaurant promotion platform baseline (Next.js, Prisma 6.12.0, Auth.js, RBAC). Everything listed in the **3-Minute Review Guide** below—the `RestaurantDeal` + `DealIdempotencyRecord` PostgreSQL model and `CHECK` constraints, `/api/deals*` idempotent Node API, `/deals` Partner UI + Idempotency Lab, `seed:deals`, all deal unit/integration/E2E tests, diagrams, dependency fixes, and bounded JSON request hardening—was built directly for this NeoTaste assessment.

---

## Evaluator Reading Guide (3 Minutes)

You do **not** need to read all 200+ files. The entire NeoTaste Deal Capacity Editor lives in this cohesive slice:

1. **Schema & invariants:** [`prisma/schema.prisma`](prisma/schema.prisma) (`RestaurantDeal`, `DealIdempotencyRecord`) + [`migration.sql`](prisma/migrations/20261229172000_add_restaurant_deal_capacity/migration.sql)
2. **Domain logic & hashing:** [`src/server/deals/model.ts`](src/server/deals/model.ts)
3. **Transactional service (`Serializable` + 5× `P2034` retry / `P2002` recovery):** [`src/server/deals/service.ts`](src/server/deals/service.ts)
4. **Node HTTP routes, OpenAPI 3.1 & health probe:** [`src/server/deals/http.ts`](src/server/deals/http.ts), [`openapi.ts`](src/server/deals/openapi.ts), [`/api/deals`](src/app/api/deals/route.ts), [`/api/deals/[dealId]`](src/app/api/deals/%5BdealId%5D/route.ts), [`/api/deals/[dealId]/redeem`](src/app/api/deals/%5BdealId%5D/redeem/route.ts), [`/api/deals/health`](src/app/api/deals/health/route.ts), [`/api/deals/openapi.json`](src/app/api/deals/openapi.json/route.ts)
5. **Partner UI (+ Race Simulator, Audit History, Inline Edit):** [`src/app/deals/page.tsx`](src/app/deals/page.tsx), [`src/app/deals/deals-editor.tsx`](src/app/deals/deals-editor.tsx), [`src/app/deals/deals.module.css`](src/app/deals/deals.module.css)
6. **Tests, E2E & CLI concurrency probe:** [`model.test.ts`](src/server/deals/model.test.ts), [`service.test.ts`](src/server/deals/service.test.ts), [`http.test.ts`](src/server/deals/http.test.ts), [`deals-editor.test.tsx`](src/app/deals/deals-editor.test.tsx), [`e2e/deals.spec.ts`](e2e/deals.spec.ts), [`scripts/verify-concurrency.mjs`](scripts/verify-concurrency.mjs)

### What Makes This Stand Out

- **Interactive Concurrency Race Simulator** right inside `/deals`: click **Fire 5 parallel redeems** or **Fire 2 parallel identical retries** to watch live HTTP calls race against PostgreSQL `Serializable` transactions — exact status breakdown, zero oversells, zero `500`s.
- **Persisted DB Audit History Drawer**: click **View DB audit history** on any deal card to inspect real `DealIdempotencyRecord` rows (`method`, `path`, `statusCode`, `key`, SHA-256 hash prefix, timestamp) surviving hard refreshes.
- **Inline Deal Editing + Last-Spot Guard**: edit title, discount label, and terms with `expectedVersion` optimistic concurrency (`409 VERSION_CONFLICT`), plus an amber **1 spot left** warning before `SOLD OUT` locks in.
- **Production API Contract & Probes**: [`OpenAPI 3.1 JSON`](https://neotaste-deal-capacity-editor.vercel.app/api/deals/openapi.json), [`/api/deals/health`](https://neotaste-deal-capacity-editor.vercel.app/api/deals/health) (live DB latency + row counts), `X-Request-Id` correlation headers, `X-Content-Type-Options: nosniff`, and a one-click **Copy curl** snippet using the live origin.
- **Reproducible CLI Stress Test**: run `BASE_URL=https://neotaste-deal-capacity-editor.vercel.app npm run verify:concurrency` to fire 10 parallel last-spot redeems, 5 parallel identical retries, and 5 parallel conflicting payloads against an isolated test deal.

---

## Assessment Checklist at a Glance

| Requirement | Implementation |
| --- | --- |
| **One deal model** with capacity, redemption count, active state, and idempotency key | `RestaurantDeal` + `DealIdempotencyRecord` in [`prisma/schema.prisma`](prisma/schema.prisma) and [`migration.sql`](prisma/migrations/20261229172000_add_restaurant_deal_capacity/migration.sql) |
| **Partner page** to set a deal, cap redemptions, pause, and see a clear sold-out state | [`/deals`](src/app/deals/page.tsx) — [`deals-editor.tsx`](src/app/deals/deals-editor.tsx) (desktop, tablet, and 390px mobile with zero overflow) |
| **Small Node API** backed by PostgreSQL with idempotent updates | [`GET/POST /api/deals`](src/app/api/deals/route.ts), [`GET/PATCH /api/deals/[dealId]`](src/app/api/deals/%5BdealId%5D/route.ts), [`POST /api/deals/[dealId]/redeem`](src/app/api/deals/%5BdealId%5D/redeem/route.ts) |
| **Tests** for pausing, reaching capacity, duplicate retries, and conflicting updates | [`model.test.ts`](src/server/deals/model.test.ts), [`service.test.ts`](src/server/deals/service.test.ts), [`http.test.ts`](src/server/deals/http.test.ts), [`deals-editor.test.tsx`](src/app/deals/deals-editor.test.tsx), [`e2e/deals.spec.ts`](e2e/deals.spec.ts) |
| **README** explaining data choices and production roadmap | This document (plus [`docs/DATABASE.md`](docs/DATABASE.md) and [`docs/SECURITY.md`](docs/SECURITY.md)) |

---

## Product Screenshots

> `deals-desktop.png` and `deals-mobile.png` were captured directly from the live **Vercel + Neon PostgreSQL** deployment. `deals-idempotency-lab.png` shows the interactive sold-out, replay (`200 REPLAYED`), and conflict (`409`) flow captured with Playwright against the production build so the live demo keeps **Bistro Linden** at `24/25` ready for reviewers to click.

### Partner Capacity Console (`/deals` — Desktop)

Shows **Active**, **Almost full (96%)**, **Sold out (20/20)**, and **Paused** deals side-by-side with inline capacity steppers, a create-deal form, and a direct `curl` snippet.

![Partner Deal Capacity Editor desktop view](docs/images/deals-desktop.png)

### Live Sold-Out Lock + Idempotency & Conflict Lab

After redeeming the final Bistro Linden spot (`24/25 → 25/25`), the card locks into **`SOLD OUT — 0 spots remaining`**, disables redemption, and the sidebar records all three outcomes in real time: **`200`** (fresh write), **`200 REPLAYED`** (same key + payload), and **`409`** (`IDEMPOTENCY_KEY_CONFLICT` when reusing the key with a mutated payload).

![Idempotency replay and 409 conflict lab in action](docs/images/deals-idempotency-lab.png)

<table>
  <tr>
    <td width="64%" valign="top">
      <strong>Landing Page (<code>/</code> — Desktop)</strong><br/><br/>
      <img src="docs/images/landing-desktop.png" alt="Landing page linking directly to Deal Capacity Editor and Live Demo" width="100%" />
    </td>
    <td width="36%" valign="top">
      <strong>Partner Console (<code>/deals</code> — 390px Mobile)</strong><br/><br/>
      <img src="docs/images/deals-mobile.png" alt="Mobile layout of Deal Capacity Editor with zero horizontal overflow" width="100%" />
    </td>
  </tr>
</table>

---

## Architecture & Data Flow

<p align="center">
  <img src="docs/images/architecture.svg" alt="Idempotent transaction flow architecture diagram" width="100%" />
</p>

### Derived Deal Lifecycle

<p align="center">
  <img src="docs/images/deal-lifecycle.svg" alt="Derived state machine between ACTIVE, PAUSED, and SOLD_OUT" width="100%" />
</p>

---

## Data Choices & Concurrency Guarantees

| Choice | Why |
| --- | --- |
| **Derive `state` (`ACTIVE` \| `PAUSED` \| `SOLD_OUT`) instead of storing it** | Storing `status = 'SOLD_OUT'` alongside `capacity` and `redemptionCount` creates two sources of truth that drift when capacity is raised or concurrent requests race. Computing `state` from `(isActive, redemptionCount, capacity)` keeps it invariant—and pausing a full deal preserves `isSoldOut: true` so resuming without raising capacity stays `SOLD_OUT`. |
| **Latest `idempotencyKey` on `RestaurantDeal` + separate `DealIdempotencyRecord` ledger** | A single column on the deal row gets overwritten on the next update, making it impossible to replay update #1 after update #2 commits. Keeping `idempotencyKey` on the deal for quick inspection *and* appending every outcome to `DealIdempotencyRecord` gives durable replay across arbitrary sequences of updates. |
| **Canonical JSON + SHA-256 `requestHash`** | Keys are sorted recursively and `undefined` fields omitted before hashing `METHOD path\n<json>`. Retrying `{"isActive":false,"capacity":25}` as `{"capacity":25,"isActive":false}` replays cleanly (`200`), while changing a value or route returns `409 IDEMPOTENCY_KEY_CONFLICT`. |
| **Global `UNIQUE(key)` on `DealIdempotencyRecord`** | Prevents reusing an `Idempotency-Key` from Deal A on Deal B (or from `PATCH` on `/redeem`) and leaking another deal's cached response. |
| **`Serializable` tx + `P2034` retry + `P2002` recovery + PostgreSQL `CHECK` constraints** | Last-spot redemption races and duplicate key inserts cannot oversell or return `500`. Even direct SQL writes violating `0 <= redemptionCount <= capacity` or `1 <= capacity <= 1,000,000` are rejected by PostgreSQL. |
| **Optimistic `version` + Zod `.strict()`** | Clients can send `expectedVersion` to detect stale edits (`409 VERSION_CONFLICT`). Unknown fields such as `{"redemptionCount": 0}` are rejected with `400 VALIDATION_ERROR` to prevent mass-assignment tampering. |
| **Integer cents (`discountCents`)** | All monetary values avoid floating-point rounding bugs. |
| **`ON DELETE RESTRICT` foreign keys** | Preserves idempotency and audit history instead of silently cascading away historical evidence. |
| **Keep Prisma pinned at `6.12.0`** | Matches repository policy and keeps partial unique indexes and `CHECK` constraints in tracked SQL migrations deterministic. |

### Schema Summary

```prisma
model RestaurantDeal {
  id                 String                  @id @default(cuid())
  restaurantName     String
  title              String
  description        String?
  discountLabel      String
  discountCents      Int?
  capacity           Int                     // CHECK: 1..1,000,000
  redemptionCount    Int                     @default(0) // CHECK: 0..capacity
  isActive           Boolean                 @default(true)
  idempotencyKey     String?
  version            Int                     @default(1) // CHECK: >= 1
  idempotencyRecords DealIdempotencyRecord[]
  createdAt          DateTime                @default(now())
  updatedAt          DateTime                @updatedAt
}

model DealIdempotencyRecord {
  id           String          @id @default(cuid())
  key          String          @unique        // Global uniqueness prevents cross-deal reuse
  dealId       String?
  deal         RestaurantDeal? @relation(fields: [dealId], references: [id], onDelete: Restrict)
  method       String
  path         String
  requestHash  String          @db.Char(64)   // SHA-256 of canonical method + path + payload
  statusCode   Int                            // CHECK: 100..599
  responseJson Json
  createdAt    DateTime        @default(now())
}
```

---

## Node API Reference

All routes explicitly run on `runtime = "nodejs"` with `dynamic = "force-dynamic"`, `Cache-Control: no-store`, bounded JSON parsing (**16 KB max** → `413 PAYLOAD_TOO_LARGE`), and same-origin validation when an `Origin` header is present (CLI/`curl` requests omitting `Origin` work directly).

| Endpoint | Purpose | Required Header | Key Status Codes |
| --- | --- | --- | --- |
| `GET /api/deals/health` | Database readiness probe with deal/ledger counts & latency | — | `200`, `503` |
| `GET /api/deals/openapi.json` | Machine-readable OpenAPI 3.1 contract | — | `200` |
| `GET /api/deals` | List all deals with derived `state`, `remainingRedemptions`, `utilizationPercent` | — | `200`, `503` (DB offline) |
| `POST /api/deals` | Create a new partner deal | `Idempotency-Key` | `201`, `400`, `409` (key conflict), `413` |
| `GET /api/deals/[dealId]` | Fetch one deal plus recent idempotency ledger records | — | `200`, `404` |
| `PATCH /api/deals/[dealId]` | Update title, terms, `capacity`, or `isActive` (optional `expectedVersion`) | `Idempotency-Key` | `200`, `400`, `404`, `409` (conflict / version / cap < redeemed) |
| `POST /api/deals/[dealId]/redeem` | Atomically redeem `quantity` (default `1`, max `50`) | `Idempotency-Key` | `200`, `400`, `404`, `409` (paused / sold out / key conflict) |

### Try It with `curl`

```bash
# 1. Create a deal with capacity 2
curl -i -X POST http://localhost:3000/api/deals \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: neo-create-001" \
  -d '{"restaurantName":"Kora Ramen","title":"2-for-1 Ramen","discountLabel":"2-for-1","discountCents":1600,"capacity":2}'

# 2. Pause it (first call -> 200, Idempotency-Replayed: false)
curl -i -X PATCH http://localhost:3000/api/deals/<deal-id> \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: neo-pause-001" \
  -d '{"isActive":false}'

# 3. Retry exact same update (even after later changes -> 200, Idempotency-Replayed: true)
curl -i -X PATCH http://localhost:3000/api/deals/<deal-id> \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: neo-pause-001" \
  -d '{"isActive":false}'

# 4. Reuse same key with a different payload (-> 409 IDEMPOTENCY_KEY_CONFLICT)
curl -i -X PATCH http://localhost:3000/api/deals/<deal-id> \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: neo-pause-001" \
  -d '{"isActive":true,"capacity":5}'

# 5. Mass-assignment check: trying to tamper with redemptionCount (-> 400 VALIDATION_ERROR)
curl -i -X PATCH http://localhost:3000/api/deals/<deal-id> \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: neo-tamper-001" \
  -d '{"redemptionCount":0}'
```

---

## Verification & Test Matrix

| Check | Command | Latest Result |
| --- | --- | --- |
| Prisma schema validation | `npm run prisma:validate` | Valid (`prisma@6.12.0`) |
| ESLint | `npm run lint` | Passed (0 errors, 0 warnings) |
| TypeScript | `npm run typecheck` | Passed (0 errors) |
| Prettier | `npm run format` | Passed (all matched files formatted) |
| Production dependency audit | `npm audit --omit=dev` | **0 vulnerabilities** |
| Unit & PostgreSQL 18 integration tests | `DATABASE_URL=... npm test -- --maxWorkers=1` | **58 passed (58 files) · 298 passed (298 tests)** in [CI run `52576461315`](https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor/actions/runs/52576461315) *(local run without DB: 51 passed \| 7 skipped, 208 passed \| 90 skipped)* |
| Production build | `npm run build` | Passed (Next.js 16.4.5 Turbopack, local + Vercel `READY`) |
| Playwright E2E + security + demo smoke | `npm run e2e` · `npm run smoke:demo` | **18 passed (E2E) + 1 passed (smoke)** in [CI run `52576461315`](https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor/actions/runs/52576461315), including [`e2e/deals.spec.ts`](e2e/deals.spec.ts) |

> **Full dependency audit transparency:** After running `npm audit fix` (which resolved critical `cross-spawn` and moderate `sharp/semver` advisories), **production dependencies have 0 vulnerabilities**. The full audit still lists 7 moderate findings strictly inside the dev-only `typescript-eslint` / `minimatch` chain (`GHSA-g3hv-75wg-m249`, `GHSA-c859-jr93-m5j4`).

### Deal Capacity Test Coverage

- Deriving `ACTIVE`, `PAUSED`, `SOLD_OUT`, and `PAUSED` + `isSoldOut: true` without drift
- Canonical JSON hashing (key-order invariant, method/path/payload sensitive)
- Rejecting malformed `Idempotency-Key` values, header/body mismatches, and mass assignment (`redemptionCount`, `version`)
- Pausing a live deal → blocking redemptions (`409 DEAL_PAUSED`) → resuming cleanly
- Reaching capacity → locking into `SOLD_OUT` → blocking further redemptions (`409 DEAL_SOLD_OUT`) → rejecting `capacity < redemptionCount` (`409 CAPACITY_BELOW_REDEMPTIONS`) → reopening when raised
- Exact retry replay (even after subsequent mutations and swapped JSON key order) → `Idempotency-Replayed: true`
- Reusing an `Idempotency-Key` with a conflicting payload or different route → `409 IDEMPOTENCY_KEY_CONFLICT`
- Optimistic locking via `expectedVersion` → `409 VERSION_CONFLICT`
- Concurrent last-spot redemption race (1 success, 1 `409 DEAL_SOLD_OUT`, count never exceeds capacity)
- Concurrent duplicate key insert (`P2002` recovery re-reads committed record and replays cleanly)
- PostgreSQL `CHECK` constraint rejection of direct SQL oversell writes (`DATABASE_URL` integration suite)
- Request bounds (`413`), foreign `Origin` blocking (`403`), and safe DB-offline errors (`503` without leaking `DATABASE_URL`)

---

## Key Engineering Trade-offs

- **Why `Serializable` + `P2034` retry + `P2002` recovery instead of `SELECT ... FOR UPDATE`?**
  It keeps the entire persistence layer strictly typed in Prisma 6.12.0 without raw SQL, works cleanly across both `create` (where no row exists yet to lock) and `update`/`redeem`, and uses PostgreSQL `CHECK` constraints as an unbreakable backstop.
- **What happens at 1,000 req/s on a single viral deal?**
  `Serializable` retries can thrash on one hot row. At that scale, replace the hot redemption path with a single atomic parameterized `UPDATE "RestaurantDeal" SET "redemptionCount" = "redemptionCount" + $1 WHERE id = $2 AND "isActive" = true AND "redemptionCount" + $1 <= "capacity" RETURNING *` inside `READ COMMITTED`, optionally fronted by Redis token-bucket pre-checks and a durable queue for burst smoothing.
- **Why derive `SOLD_OUT` instead of storing it in Postgres?**
  A stored `SOLD_OUT` enum drifts the moment capacity is raised or two updates interleave. Deriving it from `(isActive, redemptionCount, capacity)` guarantees consistency, while preserving `isSoldOut: true` when a sold-out deal is paused.
- **Why both `RestaurantDeal.idempotencyKey` and `DealIdempotencyRecord`?**
  A single column on the deal only remembers the *last* request; a separate append-only ledger lets update #1 replay cleanly even after update #2 has already modified the deal.

---

## What a Production Version Would Add

This editor is intentionally unauthenticated so an evaluator can inspect the core concurrency flow immediately. Before exposing it to live NeoTaste restaurant partners, production should add:

1. **Partner Auth & Tenant Scoping:** Bind `RestaurantDeal` to the existing `RestaurantOrganization` / `Branch` + Auth.js RBAC model (`OWNER`/`MANAGER` can edit caps and pause; `STAFF` can only redeem). Scope idempotency keys by `(organizationId, actorId, key)` so tenants cannot probe each other's keys.
2. **Distributed Rate Limiting & Abuse Controls:** Edge/WAF + Redis or PostgreSQL rate limits on mutations, redeem endpoints, and auth attempts (closing the M6 blockers noted in [`docs/SECURITY.md`](docs/SECURITY.md)).
3. **Idempotency Key TTL & Archival:** Store `expiresAt` (e.g., 24–72h for retries, separate append-only `DealAuditEvent` table for permanent history) and run a scheduled cleanup job so `DealIdempotencyRecord` stays bounded while audit history stays intact.
4. **Two-Phase Redemption Holds:** Add short-lived reservation holds (`expiresAt`) during diner checkout/booking flows so a party clicking "Claim" isn't beaten mid-checkout, while expired holds automatically release capacity.
5. **Reconciliation & Void Support:** Pair `redemptionCount` with an immutable `DealRedemption` ledger (supporting `VOIDED` reversals that decrement active count without deleting rows, matching the main platform's void model).
6. **Scheduled Windows & Real-Time Fan-Out:** Time-of-day / day-of-week capacity windows (e.g., lunch vs. dinner allocations), PostgreSQL `LISTEN/NOTIFY` or webhooks to sync sold-out state to consumer discovery feeds instantly, and OpenTelemetry tracing + SLO alerts on `409` / `P2034` conflict spikes.
7. **Database Hardening:** PostgreSQL Row-Level Security (RLS), pooled runtime role without DDL rights, PITR backups with tested restores, and connection pooling tuned for serverless bursts.

---

## Local Setup

Requires **Node.js 22+** (works on Node 24 as well) and **PostgreSQL** (via Docker Compose or local install).

```powershell
# 1. Install dependencies (Prisma stays pinned at 6.12.0)
npm.cmd ci

# 2. Start PostgreSQL 18 locally
docker compose up -d postgres

# 3. Configure runtime environment
Copy-Item .env.example .env
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/restaurant_promotion_platform?schema=public"

# 4. Generate client, apply all migrations, and seed sample partner deals
npm.cmd run prisma:generate
npm.cmd run prisma:migrate:deploy
npm.cmd run seed:deals

# 5. Start the app
npm.cmd run dev
```

Open **`http://localhost:3000/deals`** to use the Deal Capacity Editor.

---

## Also Included: Multi-Tenant Restaurant Promotion Platform

Alongside the focused `/deals` capacity editor, this repository houses the complete multi-tenant v0.1 promotion platform (`/demo`, `/app`, `/login`, `/claim`):

- **Roles & Isolation:** Strict organization/branch-scoped `OWNER`, `MANAGER`, and `STAFF` RBAC with Auth.js credentials and `RESTRICT` composite foreign keys.
- **Staff Checkout Flow:** Phone-number customer lookup (no customer accounts), one-time original Acquisition Channel capture, Best Deal advisory calculation (integer cents), partial-unique `(branchId, normalizedReceiptNumber)` protection, and `VOIDED` history preservation.
- **Honest Analytics:** Separates **Promotion-linked sales** (excluding `VOIDED` redemptions, never mislabeled as incremental revenue) from original-channel customer acquisition metrics.
- **Documentation & Checkout Screenshots:** [`docs/PRD.md`](docs/PRD.md) · [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) · [`docs/DATABASE.md`](docs/DATABASE.md) · [`docs/SECURITY.md`](docs/SECURITY.md) · [`docs/PUBLIC-DEMO-DEPLOYMENT.md`](docs/PUBLIC-DEMO-DEPLOYMENT.md) · [`docs/issue-75-checkout/`](docs/issue-75-checkout)

<div align="center">
  <img src="docs/issue-75-checkout/desktop-offers.png" alt="Staff checkout Best Deal offer comparison" width="49%" />
  <img src="docs/issue-75-checkout/mobile-review.png" alt="Staff checkout mobile confirmation screen" width="22%" />
</div>
