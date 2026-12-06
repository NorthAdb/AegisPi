import type { CognitiveVerdict } from "../../src/governance/cognitive-store.ts";

// Original short paraphrases of public material. Scores are benchmark editorial labels.
// Synthetic material appears explicitly alongside real sources to exercise negative controls.
type Entry = [id: string, title: string, summary: string, verdict: CognitiveVerdict, source: string, conflicts?: string[]];
const entries: Entry[] = [
  ["pg-serializable", "Serializable transactions", "PostgreSQL may abort a serializable transaction when concurrent work cannot be ordered as a serial execution. The caller retries the complete transaction.", "must_read", "https://www.postgresql.org/docs/18/transaction-iso.html", ["Serializable"]],
  ["pg-locks", "PostgreSQL explicit locks", "Row locks coordinate writers to the same row. Lock acquisition order can reduce deadlocks, and applications should still handle transaction aborts.", "worth_reading", "https://www.postgresql.org/docs/18/explicit-locking.html"],
  ["pg-wal", "PostgreSQL write-ahead logging", "Recovery replays logged changes. The log must reach durable storage before corresponding modified data pages.", "worth_reading", "https://www.postgresql.org/docs/18/wal-intro.html"],
  ["pg-index", "PostgreSQL multicolumn indexes", "Leading-column equality predicates and a range on the next column usually constrain the part of a multicolumn B-tree that must be scanned.", "worth_reading", "https://www.postgresql.org/docs/18/indexes-multicolumn.html"],
  ["pg-explain", "PostgreSQL EXPLAIN", "The planner reports estimated costs. EXPLAIN ANALYZE runs the statement and exposes actual rows and timing.", "skim", "https://www.postgresql.org/docs/18/using-explain.html"],
  ["sqlite-wal", "SQLite WAL readers", "In WAL mode readers can continue while a writer appends to the log. There is still only one writer at a time.", "must_read", "https://sqlite.org/wal.html", ["SQLite"]],
  ["sqlite-atomic", "SQLite atomic commit", "Rollback-journal mode stores original pages before modification so a crash can roll back an incomplete write transaction.", "worth_reading", "https://sqlite.org/atomiccommit.html"],
  ["sqlite-isolation", "SQLite snapshot isolation", "A read transaction in WAL mode sees a snapshot from its start. Escalation to a write can fail if another writer has since committed.", "worth_reading", "https://sqlite.org/isolation.html"],
  ["sqlite-integrity", "SQLite foreign keys", "Foreign-key enforcement is enabled per connection. Deferred constraints can be checked when the outer transaction commits.", "worth_reading", "https://sqlite.org/foreignkeys.html"],
  ["sqlite-search", "SQLite FTS5", "The FTS5 virtual table supports phrase and prefix queries. External-content integrations need explicit synchronization.", "skim", "https://sqlite.org/fts5.html"],
  ["redis-durability", "Redis persistence trade-offs", "Periodic RDB snapshots can lose writes made after the most recent snapshot. Append-only logging trades different persistence and recovery costs.", "must_read", "https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/", ["Redis"]],
  ["redis-streams", "Redis stream consumer groups", "A delivered stream entry can stay pending until acknowledged. A consumer may claim an idle pending entry after failure.", "worth_reading", "https://redis.io/docs/latest/develop/data-types/streams/"],
  ["redis-ttl", "Redis expiration", "Expiration state is represented by an absolute deadline. Time spent offline can therefore affect which keys survive a restart.", "skim", "https://redis.io/docs/latest/commands/expire/"],
  ["redis-transaction", "Redis transaction commands", "Commands queued in MULTI execute together on EXEC. WATCH supports optimistic conditional execution.", "worth_reading", "https://redis.io/docs/latest/develop/using-commands/transactions/"],
  ["redis-eviction", "Redis eviction policies", "A memory limit can evict keys by policy or reject eligible writes. Selection depends on the chosen policy.", "summary_only", "https://redis.io/docs/latest/develop/reference/eviction/"],
  ["pi-durable", "Pi durable task harness", "The harness persists task checkpoints. A suspended durable task can resume at its checkpoint after the process restarts.", "must_read", "https://github.com/earendil-works/pi/blob/main/packages/durable/README.md", ["Harness"]],
  ["pi-ai", "Pi model adapter", "The model adapter offers a common streaming interface across providers and accounts for provider usage metadata.", "skim", "https://github.com/earendil-works/pi/blob/main/packages/ai/README.md"],
  ["pi-code", "Pi code-mode tool orchestration", "Code mode groups supported tool calls inside a program so the model can coordinate intermediate results within the execution environment.", "skim", "https://github.com/earendil-works/pi/blob/main/packages/codemode/README.md"],
  ["langgraph", "LangGraph checkpoints", "Checkpointed graph state is associated with a thread. Checkpoints support inspection and resuming a prior execution state.", "worth_reading", "https://github.com/langchain-ai/langgraph"],
  ["temporal", "Temporal workflow history", "Durable workflow execution is reconstructed from event history. Workflow code must account for deterministic replay.", "must_read", "https://github.com/temporalio/temporal"],
  ["node-sqlite", "Node SQLite interface", "The embedded SQLite module provides synchronous database and statement interfaces, including prepared parameters.", "skim", "https://nodejs.org/docs/latest-v22.x/api/sqlite.html"],
  ["node-process", "Node process lifecycle", "Signal handlers allow graceful termination in supported cases. A forced platform kill gives the process no cleanup callback.", "worth_reading", "https://nodejs.org/docs/latest-v22.x/api/process.html"],
  ["node-test", "Node test runner overview", "Node ships a command-line test runner with test discovery and reporting.", "summary_only", "https://nodejs.org/docs/latest-v22.x/api/test.html"],
  ["gh-actions", "GitHub Actions workflow syntax", "A workflow links jobs with explicit dependencies and can choose operating-system runners per job.", "summary_only", "https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions"],
  ["gha-setup", "GitHub Actions setup-node", "The setup action selects Node by version and can cache package-manager downloads.", "summary_only", "https://github.com/actions/setup-node"],
  ["serializable-claim", "Serializable in a controlled retry test", "A controlled Serializable test observed a retryable serialization abort after two conflicting writers overlapped.", "worth_reading", "synthetic conflict pair", ["Serializable"]],
  ["promo-db", "Synthetic database promotion", "Our database experience is revolutionary and incredibly modern. Join the community to transform your journey.", "skip", "synthetic low-information control"],
  ["promo-ai", "Synthetic agent promotion", "This summer unlock the incredible agent future. Bigger ideas create bigger success.", "skip", "synthetic low-information control"],
  ["promo-runtime", "Synthetic runtime announcement", "A new runtime is here. It will change everything. Details are coming soon.", "skip", "synthetic low-information control"],
  ["promo-scaling", "Synthetic scalability recap", "Scale with confidence. Build faster and unleash a new era of faster building.", "skip", "synthetic low-information control"],
];

export const topics = {
  Serializable: "Every PostgreSQL serializable transaction commits without a serialization abort.",
  SQLite: "SQLite WAL prevents every reader from proceeding whenever one write transaction is active.",
  Redis: "Redis configured only for periodic RDB snapshots retains every acknowledged write during a sudden crash.",
  Harness: "Pi durable tasks lose their checkpoints whenever the process restarts.",
  Architecture: "Review the trade-offs of concurrent execution and persistence when choosing backend and agent tooling.",
};
export const axisAFixtures = entries.map(([id, title, summary, verdict, source, conflicts = []]) =>
  ({ id, title, summary, verdict, source, conflicts }));
