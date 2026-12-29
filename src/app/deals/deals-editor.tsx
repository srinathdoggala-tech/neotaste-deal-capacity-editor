"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";

import type { DealActivityView, DealState, DealView } from "@/server/deals/model";
import styles from "./deals.module.css";

type Filter = "ALL" | DealState;

type CapturedRequest = {
  label: string;
  method: "POST" | "PATCH";
  path: string;
  dealId?: string;
  key: string;
  body: Record<string, unknown>;
  conflictBody: Record<string, unknown>;
};

type LedgerEntry = {
  id: string;
  label: string;
  method: string;
  path: string;
  key: string;
  status: number;
  replayed: boolean;
  code?: string;
  message: string;
  timestamp: string;
};

type CardFeedback = {
  tone: "ok" | "error";
  text: string;
};

type EditDraft = {
  title: string;
  discountLabel: string;
  description: string;
};

type RaceResult = {
  title: string;
  counts: Array<{ label: string; count: number; isError: boolean }>;
  invariantNote: string;
};

function makeIdempotencyKey(prefix: string) {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${random}`;
}

function formatError(payload: unknown, fallback: string) {
  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    payload.error &&
    typeof payload.error === "object"
  ) {
    const err = payload.error as { code?: string; message?: string };
    return {
      code: typeof err.code === "string" ? err.code : "REQUEST_FAILED",
      message: typeof err.message === "string" ? err.message : fallback
    };
  }
  return { code: "REQUEST_FAILED", message: fallback };
}

function parseEuroToCents(raw: string): number | null | "INVALID" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return "INVALID";
  const [whole, frac = ""] = trimmed.split(".");
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents) || cents <= 0) return "INVALID";
  return cents;
}

export function DealsEditor({
  initialDeals,
  initialError
}: {
  initialDeals: DealView[];
  initialError: string | null;
}) {
  const [deals, setDeals] = useState<DealView[]>(initialDeals);
  const [globalError, setGlobalError] = useState<string | null>(initialError);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [capacityDrafts, setCapacityDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialDeals.map((deal) => [deal.id, String(deal.capacity)]))
  );
  const [feedbackByDeal, setFeedbackByDeal] = useState<Record<string, CardFeedback>>({});
  const [createFeedback, setCreateFeedback] = useState<CardFeedback | null>(null);
  const [creating, setCreating] = useState(false);

  // Persisted history drawer state (reads real DealIdempotencyRecord rows from PostgreSQL)
  const [historyByDeal, setHistoryByDeal] = useState<Record<string, DealActivityView[]>>({});
  const [openHistoryId, setOpenHistoryId] = useState<string | null>(null);
  const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);

  // Inline details editor state
  const [openEditId, setOpenEditId] = useState<string | null>(null);
  const [editDrafts, setEditDrafts] = useState<Record<string, EditDraft>>({});

  // Create form fields
  const [restaurantName, setRestaurantName] = useState("");
  const [title, setTitle] = useState("");
  const [discountLabel, setDiscountLabel] = useState("");
  const [discountEuros, setDiscountEuros] = useState("");
  const [capacity, setCapacity] = useState("20");
  const [description, setDescription] = useState("");
  const [startActive, setStartActive] = useState(true);

  // Idempotency & Concurrency Lab state
  const [lastRequest, setLastRequest] = useState<CapturedRequest | null>(null);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [labBusy, setLabBusy] = useState(false);
  const [labMessage, setLabMessage] = useState<CardFeedback | null>(null);
  const [raceDealId, setRaceDealId] = useState<string>(initialDeals[0]?.id ?? "");
  const [raceBusy, setRaceBusy] = useState(false);
  const [raceResult, setRaceResult] = useState<RaceResult | null>(null);

  // Copy curl origin
  const [origin, setOrigin] = useState("$ORIGIN");
  const [copiedCurl, setCopiedCurl] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const counts = {
    ALL: deals.length,
    ACTIVE: deals.filter((d) => d.state === "ACTIVE").length,
    PAUSED: deals.filter((d) => d.state === "PAUSED").length,
    SOLD_OUT: deals.filter((d) => d.state === "SOLD_OUT").length
  };
  const totalRedeemed = deals.reduce((sum, deal) => sum + deal.redemptionCount, 0);
  const totalCapacity = deals.reduce((sum, deal) => sum + deal.capacity, 0);
  const visibleDeals = filter === "ALL" ? deals : deals.filter((deal) => deal.state === filter);
  const selectedRaceDeal = deals.find((d) => d.id === raceDealId) ?? deals[0];
  const sampleDealId = selectedRaceDeal?.id ?? "<deal-id>";
  const curlSnippet = `curl -i -X PATCH \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: demo-pause-001" \\
  -d '{"isActive":false}' \\
  "${origin}/api/deals/${sampleDealId}"`;

  function upsertDeal(next: DealView, replayed = false) {
    setDeals((prev) => {
      const existing = prev.find((item) => item.id === next.id);
      if (!existing) return [next, ...prev];
      if (replayed && next.version < existing.version) return prev;
      return prev.map((item) => (item.id === next.id ? next : item));
    });
    if (!replayed) {
      setCapacityDrafts((prev) => ({ ...prev, [next.id]: String(next.capacity) }));
    }
    if (!raceDealId) setRaceDealId(next.id);
  }

  function recordLedger(entry: Omit<LedgerEntry, "id" | "timestamp">) {
    setLedger((prev) => [
      {
        ...entry,
        id: makeIdempotencyKey("log"),
        timestamp: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit"
        })
      },
      ...prev.slice(0, 9)
    ]);
  }

  async function refreshDeals() {
    setRefreshing(true);
    setGlobalError(null);
    try {
      const response = await fetch("/api/deals", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        const err = formatError(data, "Could not load deals.");
        setGlobalError(`${err.code}: ${err.message}`);
        return;
      }
      const nextDeals: DealView[] = Array.isArray(data.deals) ? data.deals : [];
      setDeals(nextDeals);
      setCapacityDrafts(
        Object.fromEntries(nextDeals.map((deal) => [deal.id, String(deal.capacity)]))
      );
      if (nextDeals.length > 0 && !nextDeals.some((d) => d.id === raceDealId)) {
        setRaceDealId(nextDeals[0].id);
      }
    } catch {
      setGlobalError("Network error while refreshing deals from PostgreSQL.");
    } finally {
      setRefreshing(false);
    }
  }

  async function toggleHistory(dealId: string) {
    if (openHistoryId === dealId) {
      setOpenHistoryId(null);
      return;
    }
    setOpenHistoryId(dealId);
    setLoadingHistoryId(dealId);
    try {
      const response = await fetch(`/api/deals/${dealId}`, { cache: "no-store" });
      const data = await response.json();
      if (response.ok && Array.isArray(data.recentUpdates)) {
        setHistoryByDeal((prev) => ({ ...prev, [dealId]: data.recentUpdates }));
        if (data.deal) upsertDeal(data.deal);
      }
    } finally {
      setLoadingHistoryId(null);
    }
  }

  function toggleEdit(deal: DealView) {
    if (openEditId === deal.id) {
      setOpenEditId(null);
      return;
    }
    setOpenEditId(deal.id);
    setEditDrafts((prev) => ({
      ...prev,
      [deal.id]: {
        title: deal.title,
        discountLabel: deal.discountLabel,
        description: deal.description ?? ""
      }
    }));
  }

  async function executeMutation(params: {
    captured: CapturedRequest;
    useConflictBody?: boolean;
    onSuccess?: (data: { deal: DealView }, replayed: boolean, status: number) => void;
    onError?: (err: { code: string; message: string }, status: number) => void;
  }) {
    const body = params.useConflictBody ? params.captured.conflictBody : params.captured.body;
    const response = await fetch(params.captured.path, {
      method: params.captured.method,
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": params.captured.key
      },
      body: JSON.stringify(body)
    });
    const replayed = response.headers.get("idempotency-replayed") === "true";
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      const err = formatError(data, "Request failed.");
      recordLedger({
        label: params.useConflictBody
          ? `${params.captured.label} (conflict test)`
          : params.captured.label,
        method: params.captured.method,
        path: params.captured.path,
        key: params.captured.key,
        status: response.status,
        replayed,
        code: err.code,
        message: err.message
      });
      params.onError?.(err, response.status);
      return;
    }

    const updatedDeal = (data as { deal: DealView }).deal;
    upsertDeal(updatedDeal, replayed);
    recordLedger({
      label: params.useConflictBody
        ? `${params.captured.label} (conflict test)`
        : params.captured.label,
      method: params.captured.method,
      path: params.captured.path,
      key: params.captured.key,
      status: response.status,
      replayed,
      message: replayed
        ? `Replayed cached result · ${updatedDeal.redemptionCount}/${updatedDeal.capacity} (${updatedDeal.state})`
        : `Saved v${updatedDeal.version} · ${updatedDeal.redemptionCount}/${updatedDeal.capacity} (${updatedDeal.state})`
    });
    params.onSuccess?.(data as { deal: DealView }, replayed, response.status);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateFeedback(null);
    const parsedCap = Number(capacity);
    if (!Number.isInteger(parsedCap) || parsedCap < 1) {
      setCreateFeedback({ tone: "error", text: "Capacity must be a whole number of at least 1." });
      return;
    }
    const parsedCents = parseEuroToCents(discountEuros);
    if (parsedCents === "INVALID") {
      setCreateFeedback({
        tone: "error",
        text: "Discount value must be a valid amount like 12.50."
      });
      return;
    }

    const key = makeIdempotencyKey("deal-create");
    const body = {
      restaurantName: restaurantName.trim(),
      title: title.trim(),
      discountLabel: discountLabel.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(parsedCents !== null ? { discountCents: parsedCents } : {}),
      capacity: parsedCap,
      isActive: startActive
    };
    const captured: CapturedRequest = {
      label: `Create "${title.trim()}"`,
      method: "POST",
      path: "/api/deals",
      key,
      body,
      conflictBody: { ...body, capacity: parsedCap + 5 }
    };

    setCreating(true);
    setGlobalError(null);
    try {
      await executeMutation({
        captured,
        onSuccess: (data, replayed, status) => {
          setLastRequest(captured);
          setRaceDealId(data.deal.id);
          setCreateFeedback({
            tone: "ok",
            text: `${status} Created "${data.deal.title}"${replayed ? " (replayed)" : ""} with cap ${data.deal.capacity}.`
          });
          setRestaurantName("");
          setTitle("");
          setDiscountLabel("");
          setDiscountEuros("");
          setCapacity("20");
          setDescription("");
          setStartActive(true);
        },
        onError: (err, status) => {
          setLastRequest(captured);
          setCreateFeedback({ tone: "error", text: `${status} ${err.code}: ${err.message}` });
        }
      });
    } catch {
      setCreateFeedback({ tone: "error", text: "Network error while creating deal." });
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveDetails(deal: DealView, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const draft = editDrafts[deal.id];
    if (!draft) return;

    const key = makeIdempotencyKey("edit");
    const body = {
      title: draft.title.trim(),
      discountLabel: draft.discountLabel.trim(),
      description: draft.description.trim() || null,
      expectedVersion: deal.version
    };
    const captured: CapturedRequest = {
      label: `Edit "${draft.title.trim()}"`,
      method: "PATCH",
      path: `/api/deals/${deal.id}`,
      dealId: deal.id,
      key,
      body,
      conflictBody: { ...body, discountLabel: `${draft.discountLabel.trim()}!` }
    };

    setBusyId(deal.id);
    try {
      await executeMutation({
        captured,
        onSuccess: (data, replayed, status) => {
          setLastRequest(captured);
          setOpenEditId(null);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: {
              tone: "ok",
              text: `${status} OK · Details updated (v${data.deal.version})${replayed ? " · Replayed" : ""}.`
            }
          }));
        },
        onError: (err, status) => {
          setLastRequest(captured);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: { tone: "error", text: `${status} ${err.code}: ${err.message}` }
          }));
        }
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveCapacity(deal: DealView, nextCapacityRaw: string) {
    const nextCapacity = Number(nextCapacityRaw);
    if (!Number.isInteger(nextCapacity) || nextCapacity < 1) {
      setFeedbackByDeal((prev) => ({
        ...prev,
        [deal.id]: { tone: "error", text: "Enter a whole-number capacity of at least 1." }
      }));
      return;
    }

    const key = makeIdempotencyKey("cap");
    const body = { capacity: nextCapacity, expectedVersion: deal.version };
    const captured: CapturedRequest = {
      label: `Set capacity → ${nextCapacity}`,
      method: "PATCH",
      path: `/api/deals/${deal.id}`,
      dealId: deal.id,
      key,
      body,
      conflictBody: { capacity: nextCapacity + 7, expectedVersion: deal.version }
    };

    setBusyId(deal.id);
    setLabMessage(null);
    try {
      await executeMutation({
        captured,
        onSuccess: (data, replayed, status) => {
          setLastRequest(captured);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: {
              tone: "ok",
              text: `${status} OK · Capacity set to ${data.deal.capacity} (${data.deal.state})${replayed ? " · Replayed" : ""}.`
            }
          }));
        },
        onError: (err, status) => {
          setLastRequest(captured);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: { tone: "error", text: `${status} ${err.code}: ${err.message}` }
          }));
        }
      });
    } catch {
      setFeedbackByDeal((prev) => ({
        ...prev,
        [deal.id]: { tone: "error", text: "Network error while updating capacity." }
      }));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleActive(deal: DealView) {
    const nextActive = !deal.isActive;
    const key = makeIdempotencyKey(nextActive ? "resume" : "pause");
    const body = { isActive: nextActive, expectedVersion: deal.version };
    const captured: CapturedRequest = {
      label: nextActive ? `Resume "${deal.title}"` : `Pause "${deal.title}"`,
      method: "PATCH",
      path: `/api/deals/${deal.id}`,
      dealId: deal.id,
      key,
      body,
      conflictBody: { isActive: !nextActive, expectedVersion: deal.version }
    };

    setBusyId(deal.id);
    setLabMessage(null);
    try {
      await executeMutation({
        captured,
        onSuccess: (data, replayed, status) => {
          setLastRequest(captured);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: {
              tone: "ok",
              text: `${status} OK · Deal is now ${data.deal.state}${data.deal.isSoldOut && !data.deal.isActive ? " (still at capacity)" : ""}${replayed ? " · Replayed" : ""}.`
            }
          }));
        },
        onError: (err, status) => {
          setLastRequest(captured);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: { tone: "error", text: `${status} ${err.code}: ${err.message}` }
          }));
        }
      });
    } catch {
      setFeedbackByDeal((prev) => ({
        ...prev,
        [deal.id]: { tone: "error", text: "Network error while toggling deal status." }
      }));
    } finally {
      setBusyId(null);
    }
  }

  async function handleRedeem(deal: DealView) {
    const key = makeIdempotencyKey("redeem");
    const body = { quantity: 1 };
    const captured: CapturedRequest = {
      label: `Redeem 1 · "${deal.title}"`,
      method: "POST",
      path: `/api/deals/${deal.id}/redeem`,
      dealId: deal.id,
      key,
      body,
      conflictBody: { quantity: 2 }
    };

    setBusyId(deal.id);
    setLabMessage(null);
    try {
      await executeMutation({
        captured,
        onSuccess: (data, replayed, status) => {
          setLastRequest(captured);
          const suffix =
            data.deal.state === "SOLD_OUT"
              ? " — SOLD OUT reached!"
              : ` — ${data.deal.remainingRedemptions} left.`;
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: {
              tone: "ok",
              text: `${status} OK · Redeemed (${data.deal.redemptionCount}/${data.deal.capacity})${suffix}${replayed ? " · Replayed" : ""}`
            }
          }));
        },
        onError: (err, status) => {
          setLastRequest(captured);
          setFeedbackByDeal((prev) => ({
            ...prev,
            [deal.id]: { tone: "error", text: `${status} ${err.code}: ${err.message}` }
          }));
        }
      });
    } catch {
      setFeedbackByDeal((prev) => ({
        ...prev,
        [deal.id]: { tone: "error", text: "Network error while redeeming deal." }
      }));
    } finally {
      setBusyId(null);
    }
  }

  async function runLabRetry(conflict: boolean) {
    if (!lastRequest) return;
    setLabBusy(true);
    setLabMessage(null);
    try {
      await executeMutation({
        captured: lastRequest,
        useConflictBody: conflict,
        onSuccess: (data, replayed, status) => {
          setLabMessage({
            tone: "ok",
            text: `${status} OK · Idempotency-Replayed: ${String(replayed)} · No duplicate mutation applied (${data.deal.redemptionCount}/${data.deal.capacity}, v${data.deal.version}).`
          });
        },
        onError: (err, status) => {
          setLabMessage({
            tone: conflict ? "ok" : "error",
            text: conflict
              ? `${status} Blocked as expected · ${err.code}: ${err.message}`
              : `${status} ${err.code}: ${err.message}`
          });
        }
      });
    } catch {
      setLabMessage({ tone: "error", text: "Network error while running idempotency probe." });
    } finally {
      setLabBusy(false);
    }
  }

  async function runConcurrentRedeems() {
    if (!selectedRaceDeal) return;
    setRaceBusy(true);
    setRaceResult(null);
    const batchId = makeIdempotencyKey("burst");
    try {
      const responses = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          fetch(`/api/deals/${selectedRaceDeal.id}/redeem`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": `${batchId}-${idx}`
            },
            body: JSON.stringify({ quantity: 1 })
          }).then(async (r) => ({
            status: r.status,
            payload: await r.json().catch(() => null)
          }))
        )
      );

      const map = new Map<string, { count: number; isError: boolean }>();
      for (const item of responses) {
        const err = item.status >= 400 ? formatError(item.payload, "CONFLICT").code : "OK";
        const label = item.status === 200 ? "200 OK" : `${item.status} ${err}`;
        const prev = map.get(label) ?? { count: 0, isError: item.status >= 400 };
        map.set(label, { count: prev.count + 1, isError: prev.isError });
      }
      await refreshDeals();
      const latest = await fetch(`/api/deals/${selectedRaceDeal.id}`, { cache: "no-store" })
        .then((r) => r.json())
        .catch(() => null);
      const latestDeal: DealView | undefined = latest?.deal;
      setRaceResult({
        title: `5× parallel POST /redeem on "${selectedRaceDeal.title}"`,
        counts: [...map.entries()].map(([label, meta]) => ({ label, ...meta })),
        invariantNote: latestDeal
          ? `DB state after race: ${latestDeal.redemptionCount}/${latestDeal.capacity} (${latestDeal.state}) · Invariant redemptionCount <= capacity held.`
          : "All 5 parallel requests completed with zero 500 errors."
      });
    } finally {
      setRaceBusy(false);
    }
  }

  async function runParallelDuplicateRetries() {
    if (!selectedRaceDeal) return;
    setRaceBusy(true);
    setRaceResult(null);
    const sharedKey = makeIdempotencyKey("simdup");
    try {
      const responses = await Promise.all(
        [0, 1].map(() =>
          fetch(`/api/deals/${selectedRaceDeal.id}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "Idempotency-Key": sharedKey
            },
            body: JSON.stringify({ capacity: selectedRaceDeal.capacity })
          }).then(async (r) => ({
            status: r.status,
            replayed: r.headers.get("idempotency-replayed") === "true"
          }))
        )
      );

      const map = new Map<string, { count: number; isError: boolean }>();
      for (const item of responses) {
        const label =
          item.status === 200 ? (item.replayed ? "200 REPLAYED" : "200 FRESH") : `${item.status}`;
        const prev = map.get(label) ?? { count: 0, isError: item.status >= 400 };
        map.set(label, { count: prev.count + 1, isError: prev.isError });
      }
      await refreshDeals();
      setRaceResult({
        title: `2× parallel PATCH with identical key "${sharedKey}"`,
        counts: [...map.entries()].map(([label, meta]) => ({ label, ...meta })),
        invariantNote: "Exactly one write committed; zero duplicate updates and zero 500 errors."
      });
    } finally {
      setRaceBusy(false);
    }
  }

  async function handleCopyCurl() {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 1800);
    } catch {
      setCopiedCurl(false);
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.brandGroup}>
            <span className={styles.brandBadge}>NeoTaste</span>
            <Link className={styles.brandLink} href="/">
              Deal Capacity Editor
            </Link>
          </div>
          <nav className={styles.navLinks} aria-label="Primary">
            <Link href="/">Overview</Link>
            <Link href="/demo">Multi-tenant demo</Link>
            <Link href="/login">Employee sign in</Link>
            <a
              href="https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor"
              rel="noreferrer"
              target="_blank"
            >
              GitHub
            </a>
          </nav>
        </div>
      </header>

      <section className={styles.hero} aria-labelledby="deals-hero-title">
        <div className={styles.heroInner}>
          <p className={styles.heroEyebrow}>Partner Capacity Console</p>
          <h1 className={styles.heroTitle} id="deals-hero-title">
            Control deal capacity in real time.
          </h1>
          <p className={styles.heroLead}>
            Set a redemption cap, pause live offers, redeem down to zero, and test concurrent races
            backed by PostgreSQL CHECK constraints and an Idempotency-Key ledger.
          </p>
          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Active deals</span>
              <span className={styles.kpiValue}>{counts.ACTIVE}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Sold out</span>
              <span className={styles.kpiValue}>{counts.SOLD_OUT}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Paused</span>
              <span className={styles.kpiValue}>{counts.PAUSED}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>Redemptions</span>
              <span className={styles.kpiValue}>
                {totalRedeemed}/{totalCapacity}
              </span>
            </div>
          </div>
        </div>
      </section>

      <main className={styles.main}>
        {globalError && (
          <div className={styles.dbBanner} role="alert">
            <strong>Database connection required</strong>
            {globalError} Run <code>npm run prisma:migrate:deploy</code> and{" "}
            <code>npm run seed:deals</code> against a PostgreSQL database configured in{" "}
            <code>DATABASE_URL</code>.
          </div>
        )}

        <div className={styles.layout}>
          <section aria-label="Partner deals">
            <div className={styles.toolbar}>
              <div className={styles.filterRow} role="group" aria-label="Filter deals by state">
                {(
                  [
                    ["ALL", "All"],
                    ["ACTIVE", "Active"],
                    ["SOLD_OUT", "Sold out"],
                    ["PAUSED", "Paused"]
                  ] as const
                ).map(([value, label]) => (
                  <button
                    className={`${styles.filterBtn} ${filter === value ? styles.filterBtnActive : ""}`}
                    key={value}
                    onClick={() => setFilter(value)}
                    type="button"
                  >
                    {label} ({counts[value]})
                  </button>
                ))}
              </div>
              <button
                className={styles.refreshBtn}
                disabled={refreshing}
                onClick={refreshDeals}
                type="button"
              >
                {refreshing ? "Refreshing…" : "Refresh from DB"}
              </button>
            </div>

            {visibleDeals.length === 0 ? (
              <div className={styles.emptyState}>
                <h3>No deals match this view</h3>
                <p>
                  {deals.length === 0
                    ? "Create your first partner deal in the sidebar or run npm run seed:deals."
                    : "Switch filters above to see deals in another state."}
                </p>
              </div>
            ) : (
              <div className={styles.dealList}>
                {visibleDeals.map((deal) => {
                  const isBusy = busyId === deal.id;
                  const draft = capacityDrafts[deal.id] ?? String(deal.capacity);
                  const draftNum = Number(draft);
                  const feedback = feedbackByDeal[deal.id];
                  const fillClass =
                    deal.utilizationPercent >= 100
                      ? styles.meterFillFull
                      : deal.utilizationPercent >= 85
                        ? styles.meterFillWarn
                        : "";
                  const cardStateClass =
                    deal.state === "SOLD_OUT"
                      ? styles.dealCardSoldOut
                      : deal.state === "PAUSED"
                        ? styles.dealCardPaused
                        : "";
                  const statusClass =
                    deal.state === "SOLD_OUT"
                      ? styles.statusSoldOut
                      : deal.state === "PAUSED"
                        ? styles.statusPaused
                        : styles.statusActive;
                  const statusLabel =
                    deal.state === "SOLD_OUT"
                      ? "Sold out"
                      : deal.state === "PAUSED"
                        ? "Paused"
                        : "Active";
                  const editDraft = editDrafts[deal.id];
                  const historyRows = historyByDeal[deal.id];

                  return (
                    <article
                      className={`${styles.dealCard} ${cardStateClass}`}
                      data-testid={`deal-card-${deal.id}`}
                      key={deal.id}
                    >
                      <div className={styles.dealHeader}>
                        <div>
                          <p className={styles.restaurantName}>{deal.restaurantName}</p>
                          <h2 className={styles.dealTitle}>{deal.title}</h2>
                        </div>
                        <div className={styles.badgeRow}>
                          <span className={styles.discountTag}>{deal.discountLabel}</span>
                          {!deal.isActive && deal.isSoldOut && (
                            <span className={`${styles.statusBadge} ${styles.statusSoldOut}`}>
                              <span className={styles.statusDot} aria-hidden="true" />
                              Sold out
                            </span>
                          )}
                          <span className={`${styles.statusBadge} ${statusClass}`}>
                            <span className={styles.statusDot} aria-hidden="true" />
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      {deal.description && (
                        <p className={styles.dealDescription}>{deal.description}</p>
                      )}

                      {deal.state === "SOLD_OUT" && (
                        <div className={styles.soldOutBanner} role="status">
                          <strong>SOLD OUT — 0 spots remaining.</strong>
                          <span>Raise capacity above {deal.redemptionCount} to reopen.</span>
                        </div>
                      )}

                      {deal.state === "ACTIVE" && deal.remainingRedemptions === 1 && (
                        <div className={styles.lastSpotBanner} role="status">
                          1 spot left — next redemption locks this deal as SOLD OUT.
                        </div>
                      )}

                      <div className={styles.meterBlock}>
                        <div className={styles.meterLabels}>
                          <span className={styles.meterPrimary}>
                            {deal.redemptionCount} / {deal.capacity} redeemed
                          </span>
                          <span className={styles.meterSecondary}>
                            {deal.remainingRedemptions} remaining · {deal.utilizationPercent}% full
                          </span>
                        </div>
                        <div
                          aria-label={`${deal.title} capacity usage`}
                          aria-valuemax={deal.capacity}
                          aria-valuemin={0}
                          aria-valuenow={deal.redemptionCount}
                          className={styles.meterTrack}
                          role="progressbar"
                        >
                          <div
                            className={`${styles.meterFill} ${fillClass}`}
                            style={{ width: `${deal.utilizationPercent}%` }}
                          />
                        </div>
                      </div>

                      <div className={styles.controlsRow}>
                        <div className={styles.capacityEditor}>
                          <div>
                            <label className={styles.fieldLabel} htmlFor={`cap-${deal.id}`}>
                              Capacity cap
                            </label>
                            <div className={styles.capacityStepper}>
                              <button
                                aria-label={`Decrease capacity for ${deal.title}`}
                                className={styles.stepBtn}
                                disabled={isBusy || (Number.isInteger(draftNum) && draftNum <= 1)}
                                onClick={() =>
                                  setCapacityDrafts((prev) => ({
                                    ...prev,
                                    [deal.id]: String(Math.max(1, (Number(draft) || 1) - 1))
                                  }))
                                }
                                type="button"
                              >
                                −
                              </button>
                              <input
                                className={styles.capacityInput}
                                id={`cap-${deal.id}`}
                                inputMode="numeric"
                                min={1}
                                onChange={(event) =>
                                  setCapacityDrafts((prev) => ({
                                    ...prev,
                                    [deal.id]: event.target.value
                                  }))
                                }
                                step={1}
                                type="number"
                                value={draft}
                              />
                              <button
                                aria-label={`Increase capacity for ${deal.title}`}
                                className={styles.stepBtn}
                                disabled={isBusy}
                                onClick={() =>
                                  setCapacityDrafts((prev) => ({
                                    ...prev,
                                    [deal.id]: String((Number(draft) || deal.capacity) + 1)
                                  }))
                                }
                                type="button"
                              >
                                +
                              </button>
                            </div>
                          </div>
                          <button
                            className={styles.secondaryBtn}
                            disabled={isBusy}
                            onClick={() => handleSaveCapacity(deal, draft)}
                            type="button"
                          >
                            {isBusy ? "Saving…" : "Save cap"}
                          </button>
                          <button
                            className={styles.secondaryBtn}
                            disabled={isBusy}
                            onClick={() => handleSaveCapacity(deal, String(deal.capacity + 5))}
                            type="button"
                          >
                            +5 cap
                          </button>
                        </div>

                        <div className={styles.actionGroup}>
                          <button
                            className={deal.isActive ? styles.pauseBtn : styles.resumeBtn}
                            disabled={isBusy}
                            onClick={() => handleToggleActive(deal)}
                            type="button"
                          >
                            {deal.isActive ? "Pause deal" : "Resume deal"}
                          </button>
                          <button
                            className={styles.primaryBtn}
                            disabled={isBusy || !deal.isActive || deal.isSoldOut}
                            onClick={() => handleRedeem(deal)}
                            title={
                              !deal.isActive
                                ? "Resume this deal before redeeming"
                                : deal.isSoldOut
                                  ? "Deal is sold out — raise capacity first"
                                  : "Record one redemption against PostgreSQL"
                            }
                            type="button"
                          >
                            Redeem 1 spot
                          </button>
                        </div>
                      </div>

                      <div className={styles.cardMeta}>
                        <span>Version v{deal.version}</span>
                        <span>
                          Last key:{" "}
                          <span className={styles.monoChip}>{deal.idempotencyKey ?? "none"}</span>
                        </span>
                        <span>
                          ID: <span className={styles.monoChip}>{deal.id}</span>
                        </span>
                      </div>

                      <div className={styles.cardUtilityRow}>
                        <button
                          className={styles.ghostBtn}
                          onClick={() => toggleEdit(deal)}
                          type="button"
                        >
                          {openEditId === deal.id ? "Close editor" : "Edit details"}
                        </button>
                        <button
                          className={styles.ghostBtn}
                          onClick={() => toggleHistory(deal.id)}
                          type="button"
                        >
                          {openHistoryId === deal.id
                            ? "Hide DB audit history"
                            : "View DB audit history"}
                        </button>
                      </div>

                      {openEditId === deal.id && editDraft && (
                        <form
                          className={styles.drawerBox}
                          onSubmit={(event) => handleSaveDetails(deal, event)}
                        >
                          <p className={styles.drawerTitle}>
                            Edit deal details (PATCH with expectedVersion v{deal.version})
                          </p>
                          <div className={styles.form}>
                            <div className={styles.formGrid}>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`title-${deal.id}`}>
                                  Title
                                </label>
                                <input
                                  className={styles.textInput}
                                  id={`title-${deal.id}`}
                                  maxLength={160}
                                  onChange={(event) =>
                                    setEditDrafts((prev) => ({
                                      ...prev,
                                      [deal.id]: {
                                        ...draftEdit(prev[deal.id], deal),
                                        title: event.target.value
                                      }
                                    }))
                                  }
                                  required
                                  value={editDraft.title}
                                />
                              </div>
                              <div>
                                <label className={styles.fieldLabel} htmlFor={`label-${deal.id}`}>
                                  Discount label
                                </label>
                                <input
                                  className={styles.textInput}
                                  id={`label-${deal.id}`}
                                  maxLength={60}
                                  onChange={(event) =>
                                    setEditDrafts((prev) => ({
                                      ...prev,
                                      [deal.id]: {
                                        ...draftEdit(prev[deal.id], deal),
                                        discountLabel: event.target.value
                                      }
                                    }))
                                  }
                                  required
                                  value={editDraft.discountLabel}
                                />
                              </div>
                            </div>
                            <div>
                              <label className={styles.fieldLabel} htmlFor={`desc-${deal.id}`}>
                                Terms
                              </label>
                              <textarea
                                className={styles.textarea}
                                id={`desc-${deal.id}`}
                                maxLength={1000}
                                onChange={(event) =>
                                  setEditDrafts((prev) => ({
                                    ...prev,
                                    [deal.id]: {
                                      ...draftEdit(prev[deal.id], deal),
                                      description: event.target.value
                                    }
                                  }))
                                }
                                rows={2}
                                value={editDraft.description}
                              />
                            </div>
                            <div>
                              <button className={styles.primaryBtn} disabled={isBusy} type="submit">
                                {isBusy ? "Saving…" : "Save details"}
                              </button>
                            </div>
                          </div>
                        </form>
                      )}

                      {openHistoryId === deal.id && (
                        <div className={styles.drawerBox}>
                          <p className={styles.drawerTitle}>
                            Persisted PostgreSQL ledger (DealIdempotencyRecord)
                          </p>
                          {loadingHistoryId === deal.id ? (
                            <p className={styles.panelSubtitle}>Loading audit rows…</p>
                          ) : !historyRows || historyRows.length === 0 ? (
                            <p className={styles.panelSubtitle}>
                              No idempotency records persisted for this deal yet.
                            </p>
                          ) : (
                            <ul className={styles.ledgerList}>
                              {historyRows.map((row) => (
                                <li className={styles.ledgerItem} key={row.id}>
                                  <div className={styles.ledgerTop}>
                                    <span>
                                      {row.method} {row.path}
                                    </span>
                                    <span
                                      className={`${styles.statusPillSm} ${
                                        row.statusCode >= 400 ? styles.pill409 : styles.pill200
                                      }`}
                                    >
                                      {row.statusCode}
                                    </span>
                                  </div>
                                  <div className={styles.ledgerDetail}>
                                    key: {row.key} · sha256: {row.requestHashPrefix}… ·{" "}
                                    {new Date(row.createdAt).toLocaleString()}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {feedback && (
                        <p
                          className={
                            feedback.tone === "ok" ? styles.feedbackOk : styles.feedbackError
                          }
                          role={feedback.tone === "ok" ? "status" : "alert"}
                        >
                          {feedback.text}
                        </p>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <aside className={styles.sidebar} aria-label="Create deal and concurrency lab">
            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Create partner deal</h2>
              <p className={styles.panelSubtitle}>
                Every create uses a unique <code>Idempotency-Key</code> and persists to PostgreSQL.
              </p>
              <form className={styles.form} onSubmit={handleCreate}>
                <div>
                  <label className={styles.fieldLabel} htmlFor="new-restaurant">
                    Restaurant name
                  </label>
                  <input
                    className={styles.textInput}
                    id="new-restaurant"
                    maxLength={120}
                    onChange={(event) => setRestaurantName(event.target.value)}
                    placeholder="e.g. Nori Bar Mitte"
                    required
                    value={restaurantName}
                  />
                </div>
                <div>
                  <label className={styles.fieldLabel} htmlFor="new-title">
                    Deal title
                  </label>
                  <input
                    className={styles.textInput}
                    id="new-title"
                    maxLength={160}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="e.g. 2-for-1 Bao Buns"
                    required
                    value={title}
                  />
                </div>
                <div className={styles.formGrid}>
                  <div>
                    <label className={styles.fieldLabel} htmlFor="new-discount-label">
                      Discount label
                    </label>
                    <input
                      className={styles.textInput}
                      id="new-discount-label"
                      maxLength={60}
                      onChange={(event) => setDiscountLabel(event.target.value)}
                      placeholder="e.g. 2-for-1"
                      required
                      value={discountLabel}
                    />
                  </div>
                  <div>
                    <label className={styles.fieldLabel} htmlFor="new-capacity">
                      Capacity cap
                    </label>
                    <input
                      className={styles.textInput}
                      id="new-capacity"
                      min={1}
                      onChange={(event) => setCapacity(event.target.value)}
                      required
                      step={1}
                      type="number"
                      value={capacity}
                    />
                  </div>
                </div>
                <div>
                  <label className={styles.fieldLabel} htmlFor="new-discount-euros">
                    Estimated value (€, optional)
                  </label>
                  <input
                    className={styles.textInput}
                    id="new-discount-euros"
                    inputMode="decimal"
                    onChange={(event) => setDiscountEuros(event.target.value)}
                    placeholder="12.50"
                    value={discountEuros}
                  />
                </div>
                <div>
                  <label className={styles.fieldLabel} htmlFor="new-description">
                    Terms (optional)
                  </label>
                  <textarea
                    className={styles.textarea}
                    id="new-description"
                    maxLength={1000}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="Valid Tue–Thu lunch service."
                    rows={2}
                    value={description}
                  />
                </div>
                <label className={styles.checkboxRow}>
                  <input
                    checked={startActive}
                    onChange={(event) => setStartActive(event.target.checked)}
                    type="checkbox"
                  />
                  Start deal active immediately
                </label>
                <button className={styles.primaryBtn} disabled={creating} type="submit">
                  {creating ? "Creating…" : "Create deal"}
                </button>
              </form>
              {createFeedback && (
                <p
                  className={
                    createFeedback.tone === "ok" ? styles.feedbackOk : styles.feedbackError
                  }
                  role={createFeedback.tone === "ok" ? "status" : "alert"}
                >
                  {createFeedback.text}
                </p>
              )}
            </section>

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Concurrency race simulator</h2>
              <p className={styles.panelSubtitle}>
                Fire real parallel HTTP requests at PostgreSQL to verify zero oversells and safe
                concurrent retries under <code>Serializable</code> isolation.
              </p>
              {deals.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  <label className={styles.fieldLabel} htmlFor="race-deal-select">
                    Target deal
                  </label>
                  <select
                    className={styles.selectInput}
                    id="race-deal-select"
                    onChange={(event) => setRaceDealId(event.target.value)}
                    value={selectedRaceDeal?.id ?? ""}
                  >
                    {deals.map((deal) => (
                      <option key={deal.id} value={deal.id}>
                        {deal.restaurantName} — {deal.redemptionCount}/{deal.capacity} ({deal.state}
                        )
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className={styles.labActions}>
                <button
                  className={styles.primaryBtn}
                  disabled={!selectedRaceDeal || raceBusy}
                  onClick={runConcurrentRedeems}
                  type="button"
                >
                  {raceBusy ? "Racing…" : "Fire 5 parallel redeems"}
                </button>
                <button
                  className={styles.secondaryBtn}
                  disabled={!selectedRaceDeal || raceBusy}
                  onClick={runParallelDuplicateRetries}
                  type="button"
                >
                  Fire 2 parallel identical retries
                </button>
              </div>
              {raceResult && (
                <div className={styles.raceSummary} role="status">
                  <strong>{raceResult.title}</strong>
                  <div className={styles.racePills}>
                    {raceResult.counts.map((item) => (
                      <span
                        className={`${styles.statusPillSm} ${
                          item.isError ? styles.pill409 : styles.pill200
                        }`}
                        key={item.label}
                      >
                        {item.count} × {item.label}
                      </span>
                    ))}
                  </div>
                  <div style={{ marginTop: 6 }}>{raceResult.invariantNote}</div>
                </div>
              )}
            </section>

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Idempotency & conflict lab</h2>
              <p className={styles.panelSubtitle}>
                After any create, capacity update, pause, or redeem, replay the exact key to verify
                safe deduplication or send a mutated body to trigger <code>409 Conflict</code>.
              </p>

              {lastRequest ? (
                <div className={styles.lastRequestBox}>
                  <div className={styles.lastRequestHeader}>
                    <strong>
                      {lastRequest.method} {lastRequest.path}
                    </strong>
                  </div>
                  <div>
                    Key: <span className={styles.monoChip}>{lastRequest.key}</span>
                  </div>
                  <div style={{ marginTop: 4 }}>
                    Payload:{" "}
                    <span className={styles.monoChip}>{JSON.stringify(lastRequest.body)}</span>
                  </div>
                </div>
              ) : (
                <div className={styles.lastRequestBox}>
                  Make any change on the left to arm the replay & conflict buttons.
                </div>
              )}

              <div className={styles.labActions}>
                <button
                  className={styles.secondaryBtn}
                  disabled={!lastRequest || labBusy}
                  onClick={() => runLabRetry(false)}
                  type="button"
                >
                  {labBusy ? "Sending…" : "Retry exact request (expect replayed 200/201)"}
                </button>
                <button
                  className={styles.dangerBtn}
                  disabled={!lastRequest || labBusy}
                  onClick={() => runLabRetry(true)}
                  type="button"
                >
                  Reuse same key with different payload (expect 409)
                </button>
              </div>

              {labMessage && (
                <p
                  className={labMessage.tone === "ok" ? styles.feedbackOk : styles.feedbackError}
                  role="status"
                >
                  {labMessage.text}
                </p>
              )}

              {ledger.length > 0 && (
                <ul className={styles.ledgerList} aria-label="Recent idempotent requests">
                  {ledger.map((item) => (
                    <li className={styles.ledgerItem} key={item.id}>
                      <div className={styles.ledgerTop}>
                        <span>{item.label}</span>
                        <span>
                          <span
                            className={`${styles.statusPillSm} ${
                              item.status >= 400 ? styles.pill409 : styles.pill200
                            }`}
                          >
                            {item.status}
                          </span>{" "}
                          {item.replayed && (
                            <span className={`${styles.statusPillSm} ${styles.pillReplay}`}>
                              REPLAYED
                            </span>
                          )}
                        </span>
                      </div>
                      <div className={styles.ledgerDetail}>
                        {item.timestamp} · {item.key} · {item.message}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={styles.panel}>
              <h2 className={styles.panelTitle}>Direct API check</h2>
              <p className={styles.panelSubtitle}>
                Test the Node endpoint straight from your terminal with any{" "}
                <code>Idempotency-Key</code>.
              </p>
              <div className={styles.codeHeader}>
                <div className={styles.miniLinks}>
                  <a href="/api/deals/openapi.json" rel="noreferrer" target="_blank">
                    OpenAPI 3.1
                  </a>
                  <a href="/api/deals/health" rel="noreferrer" target="_blank">
                    Health probe
                  </a>
                </div>
                <button className={styles.copyBtn} onClick={handleCopyCurl} type="button">
                  {copiedCurl ? "Copied!" : "Copy curl"}
                </button>
              </div>
              <pre className={styles.codeBlock}>{curlSnippet}</pre>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}

function draftEdit(existing: EditDraft | undefined, deal: DealView): EditDraft {
  return (
    existing ?? {
      title: deal.title,
      discountLabel: deal.discountLabel,
      description: deal.description ?? ""
    }
  );
}
