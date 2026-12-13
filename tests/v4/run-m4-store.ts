import assert from "node:assert/strict";
import { fireDueTodoReminders, listPersonalTodos } from "../../src/governance/todos.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { createWatchStore, type WatchJudgment } from "../../src/governance/watch.ts";
import {
  a, b, clean, high, identity, intent, low, minute, now, observe, owner, platform, report, schema,
} from "./m4-store-fixture.ts";

const unknown: WatchJudgment = { value: null, quote: null, startByte: null, endByte: null,
  status: "unknown", reason: "suggestion_unavailable" };
function setup(file = ":memory:") {
  const { db } = openGovernanceDb(file);
  assert.equal(schema(db), 24);
  identity(db);
  const task = report(db), repo = createWatchStore(db);
  assert.deepEqual(repo.list(owner), []);
  const w = repo.create(intent(task));
  return { db, task, repo, w };
}

// An unconfirmed observation is neither a new numeric baseline nor an
// already-delivered change. A fresh check may later confirm those same bytes.
function delayedConfirmation() {
  for (const baseline of ["unmet", "met", "unknown"]) {
    const { db, repo, w } = setup();
    try {
      const first = baseline === "unmet" ? low(now) : baseline === "met" ? high(now) :
        { ...low(now), assessment: unknown };
      assert.equal(observe(db, w, "first", first).notify, false);
      const pending = observe(db, w, "pending", { ...high(now + minute), assessment: unknown });
      assert.equal(pending.notify, false);
      assert.equal(pending.check.outcome, "unknown");
      assert.equal(repo.lastKnown(w)?.assessment?.status ?? "unknown", baseline);
      assert.equal(repo.snapshot(w, pending.check.versionId!)?.text, b);
      const confirmed = observe(db, w, "confirmed", high(now + 2 * minute));
      assert.equal(confirmed.check.versionId, pending.check.versionId);
      assert.equal(confirmed.notify, baseline === "unmet", "same B confirmed after unknown; previous " + baseline);
      if (baseline === "unmet") {
        const row = db.prepare("SELECT * FROM watch_events WHERE event_id=?").get(confirmed.check.eventId);
        assert.equal(row?.kind, "confirmed");
        assert.equal(repo.snapshot(w, String(row.previous_version_id))?.text, a);
        assert.equal(repo.snapshot(w, String(row.version_id))?.text, b);
      }
      assert.equal(observe(db, w, "again", high(now + 3 * minute)).notify, false);
      assert.equal(db.prepare("SELECT count(*) n FROM watch_reminders").get()?.n, baseline === "unmet" ? 1 : 0);
      clean(db);
    } finally { db.close(); }
  }
}

function noResolver() {
  const { db, repo, w } = setup();
  try {
    observe(db, w, "A", low(now));
    assert.equal(observe(db, w, "B", high(now + minute)).notify, true);
    assert.equal(repo.canRead(w), true);
    assert.equal(db.prepare("SELECT count(*) n FROM watch_reminders").get()?.n, 1);
    // Scope and stored binding alone cannot establish current read access
    // to all local originals. A disconnected host must fail closed.
    assert.deepEqual(fireDueTodoReminders(db, now + minute), []);
    assert.deepEqual(listPersonalTodos(db, owner), []);
    clean(db);
  } finally { db.close(); }
}

delayedConfirmation();
noResolver();
console.log(JSON.stringify({ status: "PASS", schema: 24, delayedConfirmation: 3, ...platform }));
