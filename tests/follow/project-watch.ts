import assert from "node:assert/strict";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { createCognitiveStore } from "../../src/governance/cognitive-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { processPending } from "../../src/governance/project-impacts.ts";
import type { SourceAccess } from "../../src/governance/project-links.ts";
import { createProjectStore } from "../../src/governance/project-store.ts";
import { createWatchStore } from "../../src/governance/watch.ts";
import { versionMeets } from "../../src/governance/watch-version.ts";
import { authorizeFixture, clean, identity, intent, minute, now, observe, owner, report } from "./store-fixture.ts";

const { db } = openGovernanceDb(":memory:");
try {
  identity(db);
  authorizeFixture(db);
  const watches = createWatchStore(db);
  const materials = createCognitiveStore(db);
  const creation = intent(report(db));
  let w = watches.create({ ...creation, rule: { ...creation.rule, scope: "", metric: "JDK", unit: "版", threshold: "11.0" } });
  // Synthetic local authorization only. Read the actual versioned event and
  // its stored UTF-8 bytes. Leave reorder detection to the project consumer.
  const access: SourceAccess = {
    binding: () => owner.vaultBinding,
    resolve(kind, id) {
      if (kind === "material") {
        const row = db.prepare("SELECT * FROM cognitive_items WHERE item_id=? AND status='READY'").get(id);
        return row ? { kind, id, binding: owner.vaultBinding, version: String(row.content_sha256),
          epoch: null, title: String(row.title), automatic: true, text: String(row.capture_text) } : null;
      }
      if (kind !== "watch-event") return null;
      const row = db.prepare("SELECT * FROM watch_events WHERE watch_id=? AND event_id=?").get(w.watchId, id);
      if (!row) return null;
      const snapshot = watches.snapshot(w, String(row.version_id));
      assert.ok(snapshot);
      return { kind: "watch", id, version: snapshot.versionId, title: w.rule.subject,
        binding: owner.vaultBinding, epoch: w.runtimeEpoch, text: snapshot.text, automatic: true };
    },
  };
  const projects = createProjectStore(db, () => true, access);
  const { projectId } = projects.save(owner, { action: "create", receipt: "create", name: "Forge", goal: "Build" });
  projects.save(owner, { projectId, action: "entries", receipt: "pin", expectedRevision: 1, entries: [
    { kind: "decision", origin: "personal_judgment", body: "Pin JDK 17", status: "confirmed",
      match: { subject: "JDK", aliases: [], type: "locked", value: "17.0", platform: "", channel: "stable" } },
  ] });
  projects.save(owner, { projectId, action: "alerts", receipt: "enable", enabled: true, expectedRevision: 2 });
  const cards = () => projects.get(owner, projectId).impacts;
  const count = (table: string) => Number(db.prepare("SELECT count(*) n FROM " + table).get()?.n);
  const evidence = () => Number(db.prepare("SELECT count(impact_id) n FROM project_observations").get()?.n);
  function drain() {
    const todos = count("personal_todos");
    const queued = count("project_pending");
    for (let i = 0; i < queued; i++) assert.equal(processPending(db, () => access), true);
    assert.equal(processPending(db, () => access), false);
    assert.equal(count("personal_todos"), todos);
    assert.equal(count("watch_reminders"), todos);
    assert.equal(count("budget_reservations"), 0);
    return queued;
  }
  let tick = 0;
  function check(value: string, reverse = false) {
    const quote = "Requires JDK " + value + "+.";
    const text = reverse ? quote + "\n\n更新说明" : "更新说明\n\n" + quote;
    const startByte = Buffer.byteLength(text.slice(0, text.indexOf(quote)));
    const at = now + ++tick * minute;
    return observe(db, w, "check" + tick, { text, coverage: "extracted", now: at,
      assessment: { status: versionMeets(w.rule, value) ? "met" : "unmet", value,
        quote, startByte, endByte: startByte + Buffer.byteLength(quote), reason: "reviewed" } });
  }

  assert.equal(check("8.0").check.outcome, "baseline");
  assert.equal(check("8.0").check.outcome, "unchanged");
  assert.equal(drain(), 0);
  assert.equal(check("11.0").notify, true);
  assert.equal(drain(), 1);
  assert.equal(cards().length, 0, "I08: met but compatible");
  assert.equal(check("11.0", true).notify, false);
  drain();
  assert.equal(cards().length, 0);
  w = watches.revise(w, { ...creation, rule: { ...w.rule, threshold: "20.0" }, now: now + ++tick * minute });
  const ruleOnly = check("11.0", true);
  assert.equal(db.prepare("SELECT kind FROM watch_events WHERE event_id=?").get(ruleOnly.check.eventId!)?.kind, "rule");
  assert.equal(drain(), 0);
  const first = check("21.0");
  assert.equal(first.notify, true);
  assert.equal(drain(), 1);
  const initial = cards();
  assert.equal(initial.length, 1);
  assert.equal(initial[0]!.level, 2);
  assert.equal(initial[0]!.quote, "Requires JDK 21.0+.");
  assert.equal(initial[0]!.version, first.check.versionId);
  assert.equal(count("personal_todos"), 2);
  assert.equal(check("21.0", true).notify, false);
  drain();
  assert.equal(evidence(), 1, "reordering creates no evidence");
  for (let i = 0; i < 3; i++) {
    const text = "转载 " + i + "\n\n最低要求 JDK 21.0。";
    const item = materials.enqueue(owner, { kind: "text", url: null, text, title: "转载", hash: sha256Hex(text) }).item;
    db.prepare("UPDATE cognitive_items SET status='READY',updated_at=? WHERE item_id=?").run(now + ++tick * minute, item.item_id);
    assert.equal(drain(), 1);
  }
  assert.equal(evidence(), 4);
  assert.deepEqual(cards().map(c => c.impactId), [initial[0]!.impactId], "I09");
  projects.save(owner, { projectId, action: "handle", receipt: "ignore", expectedRevision: 3,
    impactId: initial[0]!.impactId, disposition: "ignored" });
  assert.equal(check("11.0").check.outcome, "unmet");
  drain();
  assert.equal(cards().length, 0);
  const again = check("21.0");
  assert.notEqual(again.check.eventId, first.check.eventId);
  assert.notEqual(again.check.versionId, first.check.versionId);
  drain();
  assert.equal(cards().length, 1, "I12: A-B-A recurrence");
  assert.notEqual(cards()[0]!.impactId, initial[0]!.impactId);
  assert.equal(count("personal_todos"), 3);
  // A failed Watch condition can still exclude the project's locked JDK.
  const lower = check("19.0");
  assert.equal(lower.check.outcome, "unmet");
  assert.equal(lower.notify, false);
  assert.equal(drain(), 1);
  assert.equal(cards().find(card => card.version === lower.check.versionId)?.level, 2);
  assert.equal(count("personal_todos"), 3);
  clean(db);
  console.log("PASS Watch I02/I08/I09/I12, baseline, reorder, rule only, 3 Watch todos, 0 model holds");
} finally { db.close(); }
