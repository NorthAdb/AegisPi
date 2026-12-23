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
  let blockedEvent: string | null = null;
  const access: SourceAccess = {
    binding: () => owner.vaultBinding,
    resolve(kind, id) {
      if (kind === "material") {
        const row = db.prepare("SELECT * FROM cognitive_items WHERE item_id=? AND status='READY'").get(id);
        return row ? { kind, id, binding: owner.vaultBinding, version: String(row.content_sha256),
          epoch: null, title: String(row.title), automatic: true, text: String(row.capture_text) } : null;
      }
      if (kind !== "watch-event" || blockedEvent === id) return null;
      const row = db.prepare("SELECT * FROM watch_events WHERE event_id=?").get(id);
      if (!row) return null;
      const origin = watches.get(owner, String(row.watch_id))!;
      const snapshot = watches.snapshot(origin, String(row.version_id));
      assert.ok(snapshot);
      return { kind: "watch", id, version: snapshot.versionId, title: origin.rule.subject,
        binding: owner.vaultBinding, epoch: origin.runtimeEpoch, text: snapshot.text, automatic: true };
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
  // Queue eligibility is the intersection of decision versions at enqueue and drain.
  const read = () => projects.get(owner, projectId);
  const update = (receipt: string) => ({ projectId, receipt, expectedRevision: read().revision });
  function archiveMaterial(value: string) {
    const text = "新资料 " + ++tick + "\n\n最低要求 JDK " + value + "。";
    const item = materials.enqueue(owner, { kind: "text", url: null, text, title: "资料", hash: sha256Hex(text) }).item;
    db.prepare("UPDATE cognitive_items SET status='READY',updated_at=? WHERE item_id=?").run(now + tick * minute, item.item_id);
    return db.prepare("SELECT * FROM project_pending WHERE source_id=?").get(item.item_id)!;
  }
  // A new Watch starts at A, so there is no Watch event on the material's first card.
  const second = intent(report(db, owner, undefined, "second"), "second", "https://example.invalid/jdk");
  w = watches.create({ ...second, rule: w.rule });
  assert.equal(check("27.0").check.outcome, "baseline");
  archiveMaterial("27.0");
  drain();
  const paper = cards().find(c => c.quote.includes("27.0"))!;
  projects.save(owner, { ...update("ignore-paper"), action: "handle", impactId: paper.impactId, disposition: "ignored" });
  check("11.0");
  drain();
  archiveMaterial("27.0");
  drain();
  assert.ok(!cards().some(c => c.quote.includes("27.0")), "an unordered repost cannot prove recurrence");
  const back = check("27.0");
  drain();
  assert.ok(cards().some(c => c.version === back.check.versionId && c.impactId !== paper.impactId),
    "I12: baseline A, material A, observed B, Watch A is a new occurrence");
  archiveMaterial("28.0");
  drain();
  const cross = cards().find(c => c.quote.includes("28.0"))!;
  check("28.0");
  drain();
  assert.deepEqual(cards().filter(c => c.quote.includes("28.0")).map(c => c.impactId), [cross.impactId],
    "first Watch report joins the same occurrence");
  const third = intent(report(db, owner, undefined, "third"), "third", "https://example.invalid/other");
  w = watches.create({ ...third, rule: w.rule });
  assert.equal(check("29.0").check.outcome, "baseline");
  archiveMaterial("29.0");
  drain();
  const away = check("11.0");
  drain();
  blockedEvent = away.check.eventId;
  check("29.0");
  drain();
  assert.equal(cards().filter(c => c.quote.includes("29.0")).length, 1, "unreadable departure proves nothing");
  blockedEvent = null;
  const pin = read().entries[0]!;
  const decision = { kind: "decision", status: "confirmed", origin: "implemented",
    body: "Keep JDK", match: pin.match } as const;
  const saved = archiveMaterial("22.0");
  projects.save(owner, { ...update("goal"), action: "edit", name: "Forge", goal: "Ship" });
  projects.save(owner, { ...update("progress"), action: "entries", entries: [
    { kind: "progress", status: "confirmed", origin: "implemented", body: "Built" }, decision,
  ] });
  projects.save(owner, { ...update("still-on"), action: "alerts", enabled: true });
  const before = evidence();
  assert.equal(drain(), 1);
  assert.equal(evidence(), before + 1, "unrelated edits keep original decision only");
  const replay = (row: typeof saved) => db.prepare(`INSERT INTO project_pending
    (project_id,revision,kind,source_id,expected,created_at) VALUES(?,?,?,?,?,?)`)
    .run(projectId,row.revision!,row.kind!,row.source_id!,row.expected!,row.created_at!);
  replay(saved);
  drain();
  assert.equal(evidence(), before + 1, "late redelivery");
  check("23.0");
  projects.save(owner, { ...update("replace"), action: "entries", entries: [
    { ...decision, entryId: pin.entryId, expectedVersion: pin.version, body: "Updated pin" },
  ] });
  assert.equal(drain(), 1);
  assert.equal(evidence(), before + 2, "Watch reaches only the unchanged second decision");
  const previous = archiveMaterial("24.0");
  projects.save(owner, { ...update("pause"), action: "alerts", enabled: false });
  projects.save(owner, { ...update("resume"), action: "alerts", enabled: true });
  drain();
  replay(previous);
  drain();
  archiveMaterial("25.0");
  projects.save(owner, { ...update("archive"), action: "archive" });
  projects.save(owner, { ...update("restore"), action: "restore" });
  drain();
  assert.equal(evidence(), before + 2, "neither restore nor resume reactivates pending work");
  archiveMaterial("26.0");
  db.exec("UPDATE scopes SET cancelled=1");
  assert.equal(count("project_pending"), 0);
  clean(db);
  console.log("PASS Watch I02/I08/I09/I12, baseline, reorder, rule only, initial 3 Watch todos, cross-source recurrence, queue eligibility, 0 model holds");
} finally { db.close(); }
