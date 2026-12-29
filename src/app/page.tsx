import Link from "next/link";

import styles from "./home.module.css";

const workflow = [
  {
    title: "Set a deal & cap",
    detail:
      "Partners create a deal in the capacity editor with a hard redemption cap, optional discount amount in integer cents, and an active toggle backed by PostgreSQL CHECK constraints."
  },
  {
    title: "Pause or redeem safely",
    detail:
      "Every mutation runs inside a serializable transaction with an Idempotency-Key ledger. Retrying the exact request replays cleanly; reusing a key with a changed payload returns 409 Conflict."
  },
  {
    title: "Clear sold-out state",
    detail:
      "Sold-out is derived from redemptionCount >= capacity instead of stored redundantly, so raising capacity restores availability immediately and concurrent last-spot races never oversell."
  },
  {
    title: "Full multi-tenant checkout",
    detail:
      "Need multi-branch RBAC, phone-number customer lookup, Best Deal comparison, void history, and honest promotion-linked sales reporting? Open the full platform demo."
  }
];

export default function Home() {
  return (
    <main className={styles.page}>
      <section className={styles.hero} aria-labelledby="home-title">
        <div className={styles.heroTop}>
          <span className={styles.wordmark}>NeoTaste · Deal Capacity Editor</span>
          <div className={styles.heroActions}>
            <Link href="/deals" className={styles.topLink}>
              Deal editor
            </Link>
            <Link href="/login" className={styles.topLink}>
              Employee sign in
            </Link>
          </div>
        </div>
        <h1 id="home-title" className={styles.heroTitle}>
          From phone
          <br />
          to receipt.
        </h1>
        <div className={styles.heroBottom}>
          <p>
            A PostgreSQL-backed restaurant deal capacity editor with idempotent updates, clear
            sold-out states, and a full multi-tenant staff checkout platform.
          </p>
          <div className={styles.heroActions}>
            <Link href="/deals" className={styles.heroAction}>
              Open Deal Capacity Editor
            </Link>
            <Link href="/demo" className={styles.heroSecondary}>
              Try Live Demo
            </Link>
          </div>
        </div>
      </section>

      <section className={styles.intro} id="why" aria-labelledby="why-title">
        <h2 id="why-title">Capacity should never drift.</h2>
        <p>
          Partner restaurants adjust special offers to real kitchen capacity. Every update carries
          an Idempotency-Key so retries never double-count, conflicting payloads fail loudly with
          409, and reaching capacity locks in a clear sold-out state at both the API and database
          layers.
        </p>
        <div className={styles.facts}>
          <p>Hard PostgreSQL CHECK ensures redemptionCount never exceeds capacity.</p>
          <p>Idempotency ledger replays exact retries and blocks conflicting reuses.</p>
          <p>Voided redemptions remain in history and leave promotion-linked sales totals.</p>
        </div>
      </section>

      <section className={styles.workflow} id="workflow" aria-labelledby="workflow-title">
        <h2 id="workflow-title">The Staff checkout</h2>
        <p className={styles.sectionLead}>Open each moment to see what the live workflow checks.</p>
        <div className={styles.workflowList}>
          {workflow.map((item) => (
            <details key={item.title} className={styles.workflowItem}>
              <summary>{item.title}</summary>
              <p>{item.detail}</p>
            </details>
          ))}
        </div>
      </section>

      <section className={styles.reporting} id="reporting" aria-labelledby="reporting-title">
        <h2 id="reporting-title">Two questions. Clear answers.</h2>
        <div className={styles.reportColumns}>
          <div>
            <h3>Promotions</h3>
            <p>
              Which offers were claimed and redeemed? See associated bill totals and discounts,
              excluding voided transactions. These are promotion-linked sales, not a claim of
              incremental revenue.
            </p>
          </div>
          <div>
            <h3>Acquisition</h3>
            <p>
              Which original channels brought in customers, and which customers returned? The
              organization report uses first-captured channels; it does not attribute each purchase
              to a marketing channel.
            </p>
          </div>
        </div>
      </section>

      <section className={styles.build} id="build" aria-labelledby="build-title">
        <h2 id="build-title">Built around the transaction</h2>
        <p>
          Next.js, TypeScript, and Node serve the partner editor and staff workspace. Auth.js
          credentials and server-side role checks protect Owner, Manager, and Staff access.
          PostgreSQL and Prisma 6.12.0 keep deal capacity, idempotency records, receipt uniqueness,
          and audit history consistent under concurrency.
        </p>
        <a href="https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor">
          View the source on GitHub
        </a>
      </section>

      <section className={styles.demo} aria-labelledby="demo-title">
        <h2 id="demo-title">Try the real workflow</h2>
        <p>
          Open the partner deal capacity editor immediately, or choose Owner, Manager, or Staff for
          an isolated multi-tenant workspace using fictional customer and transaction data.
        </p>
        <div className={styles.heroActions}>
          <Link href="/deals" className={styles.demoLink}>
            Open Deal Editor
          </Link>
          <Link href="/demo" className={styles.demoLink}>
            Choose a role
          </Link>
        </div>
      </section>

      <footer className={styles.footer}>
        <p>NeoTaste Deal Capacity Editor</p>
        <div>
          <Link href="/deals">Deal editor</Link>
          <Link href="/login">Employee sign in</Link>
          <a href="https://github.com/srinathdoggala-tech/neotaste-deal-capacity-editor">
            GitHub repository
          </a>
          <a href="#home-title">Back to top</a>
        </div>
      </footer>
    </main>
  );
}
