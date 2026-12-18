import { minimumVersion, versionMeets } from "./watch-version.ts";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256BytesHex, sha256Hex } from "./canonical.ts";
import { createPersonalTodo } from "./todos.ts";
import type { Watch, WatchCheck, WatchCost, WatchJudgment, WatchSnapshot } from "./watch.ts";

export type WatchObservation = {
  text: string | null; coverage?: WatchSnapshot["coverage"]; assessment: WatchJudgment; now: number;
};
const invalid = (): never => { throw new Error("watch_invalid"); };
const stale = (): never => { throw new Error("watch_stale"); };
const source = (w: Watch) => [w.principalId, w.scopeId, w.vaultBinding, w.sourceId] as const;
const where = "principal_id=? AND scope_id=? AND vault_binding=? AND source_id=?";

export function resultHash(input: WatchObservation) {
  return sha256Hex(canonicalJson([input.text === null ? null : sha256Hex(input.text), input.coverage ?? null, input.assessment]));
}

// L2 proves meaning and scope. Never accept a positive decision unless its
// selected bytes survive an independent UTF-8 and direction check in L1.
function verify(w: Watch, { text, coverage, assessment: a }: WatchObservation) {
  if (!["met", "unmet", "unknown"].includes(a.status) || !/^[a-z0-9_]{1,100}$/u.test(a.reason)) invalid();
  if (text === null) {
    if (a.status !== "unknown" || a.value !== null || a.quote !== null || a.startByte !== null || a.endByte !== null) invalid();
    return null;
  }
  const bytes = Buffer.from(text, "utf8");
  if (!text.trim() || bytes.toString("utf8") !== text || !coverage ||
      (coverage !== "extracted" && coverage !== "truncated")) invalid();
  if (a.quote !== null || a.startByte !== null || a.endByte !== null) {
    if (a.quote === null || !a.quote.trim() || a.startByte === null || a.endByte === null ||
        !Number.isSafeInteger(a.startByte) || !Number.isSafeInteger(a.endByte) || a.startByte < 0 ||
        a.endByte <= a.startByte || a.endByte > bytes.length ||
        !bytes.subarray(a.startByte, a.endByte).equals(Buffer.from(a.quote, "utf8"))) invalid();
  }
  if (a.status !== "unknown") {
    if (!a.quote || coverage !== "extracted" || a.value === null) return invalid();
    const { operator, threshold } = w.rule;
    if (typeof threshold === "string" || typeof a.value === "string") {
      if (typeof a.value !== "string" || minimumVersion(w.rule, a.quote) !== a.value ||
          versionMeets(w.rule, a.value) !== (a.status === "met")) invalid();
      return bytes;
    }
    if (!Number.isFinite(a.value)) invalid();
    const bound = /^(?:[^.!?]{1,64} - )?The ([\w./-]+) preset is under (\d+(?:\.\d+)?)([a-zA-Z]+)\.$/iu.exec(a.quote);
    const strictUpper = operator === "lt" && bound?.[1]?.toLowerCase() === w.rule.metric.replaceAll(" ", "/").toLowerCase() &&
      bound?.[2] === String(a.value) && bound?.[3] === w.rule.unit && a.value === threshold;
    const met = strictUpper || { gte: a.value >= threshold, gt: a.value > threshold, lte: a.value <= threshold,
      lt: a.value < threshold, eq: a.value === threshold }[operator];
    if (met !== (a.status === "met")) invalid();
  }
  return bytes;
}

// Internal transaction helpers only: callers establish the watch partition,
// then recheck that a snapshot actually belongs to this watch's observations.
export function readSnapshot(db: DatabaseSync, w: Watch, versionId: string): WatchSnapshot | null {
  const row = db.prepare(`SELECT v.*,b.content FROM watch_versions v
    JOIN watch_bodies b USING(principal_id,scope_id,vault_binding,source_id,content_sha256)
    WHERE ${where} AND v.version_id=? AND EXISTS(SELECT 1 FROM watch_checks c
      WHERE c.watch_id=? AND c.version_id=v.version_id AND c.status='finished')`)
    .get(...source(w), versionId, w.watchId);
  if (!row || !(row.content instanceof Uint8Array) || sha256BytesHex(row.content) !== row.content_sha256) return null;
  const bytes = Buffer.from(row.content);
  const text = bytes.toString("utf8");
  if (!bytes.equals(Buffer.from(text, "utf8"))) return null;
  return { versionId, sourceId: w.sourceId, version: Number(row.version), parentVersionId: row.parent_version_id as string | null,
    checkId: String(row.check_id), capturedAt: Number(row.captured_at), contentSha256: String(row.content_sha256),
    text, coverage: row.coverage as WatchSnapshot["coverage"], format: "utf-8", kind: "web" };
}

function freeze(db: DatabaseSync, w: Watch, check: WatchCheck, bytes: Buffer, coverage: WatchSnapshot["coverage"], now: number) {
  const digest = sha256BytesHex(bytes);
  const last = db.prepare(`SELECT version,version_id,content_sha256,coverage FROM watch_versions
    WHERE ${where} ORDER BY version DESC LIMIT 1`).get(...source(w));
  // A missing or damaged historical blob must not be silently replaced by
  // today's response, even if this URL currently serves the same bytes.
  const existing = db.prepare(`SELECT content FROM watch_bodies WHERE ${where} AND content_sha256=?`)
    .get(...source(w), digest);
  if (existing) {
    if (!(existing.content instanceof Uint8Array) || !bytes.equals(existing.content)) stale();
  } else {
    if (db.prepare(`SELECT 1 FROM watch_versions WHERE ${where} AND content_sha256=?`).get(...source(w), digest)) stale();
    db.prepare(`INSERT INTO watch_bodies(principal_id,scope_id,vault_binding,source_id,content_sha256,content)
      VALUES(?,?,?,?,?,?)`).run(...source(w), digest, bytes);
  }
  if (last?.content_sha256 === digest && last.coverage === coverage) return String(last.version_id);
  const versionId = randomUUID();
  db.prepare(`INSERT INTO watch_versions(version_id,principal_id,scope_id,vault_binding,source_id,version,
    parent_version_id,watch_id,check_id,captured_at,kind,format,coverage,content_sha256)
    VALUES(?,?,?,?,?,?,?,?,?,?,'web','utf-8',?,?)`)
    .run(versionId, ...source(w), Number(last?.version ?? 0) + 1, last?.version_id ?? null,
      w.watchId, check.checkId, now, coverage, digest);
  return versionId;
}

function reminder(db: DatabaseSync, w: Watch, eventId: string, now: number) {
  const args = [w.principalId, w.scopeId, w.vaultBinding, w.watchId, w.ruleVersion, eventId] as const;
  const todo = createPersonalTodo(db, {
    principalId: w.principalId, scopeId: w.scopeId, title: "关注的前提有变化，请复验",
    notes: "请在工作台复核当时依据和本次变化。", sourceLabel: "关注复查",
    dedupeKey: sha256Hex(canonicalJson(["watch", ...args])), remindAt: now, now,
  });
  if (!todo.ok) throw new Error("watch_blocked");
  db.prepare(`INSERT INTO watch_reminders(principal_id,scope_id,vault_binding,watch_id,rule_version,event_id,
    todo_id,created_at) VALUES(?,?,?,?,?,?,?,?)`).run(...args, todo.todo.todoId, now);
}

// Always in the same IMMEDIATE transaction as completion. Compare only
// observations of THIS watch, not the last body fetched by a sibling watch.
export function appendObservation(db: DatabaseSync, w: Watch, c: WatchCheck, input: WatchObservation) {
  if (!db.isTransaction) stale();
  const bytes = verify(w, input);
  const { now, assessment: a } = input;
  const versionId = bytes ? freeze(db, w, c, bytes, input.coverage!, now) : null;
  const prior = db.prepare(`SELECT v.content_sha256,v.coverage,r.rule_json,c.outcome FROM watch_checks c
    JOIN watch_versions v ON v.version_id=c.version_id
    JOIN watch_rules r ON r.watch_id=c.watch_id AND r.rule_version=c.rule_version
    WHERE c.watch_id=? AND c.status='finished' AND c.version_id=? ORDER BY c.seq DESC LIMIT 1`)
    .get(w.watchId, c.previousVersionId);
  if (c.previousVersionId && !prior) stale();
  const changed = Boolean(prior && bytes && (prior.content_sha256 !== sha256BytesHex(bytes) || prior.coverage !== input.coverage));
  const ruleChanged = Boolean(prior && bytes && prior.rule_json !== canonicalJson(w.rule));
  const known = db.prepare(`SELECT c.assessment_json,c.version_id,r.rule_json,r.rule_hash FROM watch_checks c
    JOIN watch_rules r USING(watch_id,rule_version)
    WHERE c.watch_id=? AND c.status='finished' AND c.outcome<>'unknown' ORDER BY c.seq DESC LIMIT 1`).get(w.watchId);
  if (known && sha256Hex(String(known.rule_json)) !== known.rule_hash) stale();
  const previous: WatchJudgment | null = known ? JSON.parse(String(known.assessment_json)) : null;
  const before: Watch["rule"] | null = known ? JSON.parse(String(known.rule_json)) : null;
  // Compare the last proven measurement, not just its bare number or
  // the immediately preceding (possibly inconclusive) rule. A threshold,
  // operator or reformat alone has no new impact if the verdict is unchanged.
  const sameValue = typeof previous?.value === "string" && typeof a.value === "string"
    ? versionMeets({ ...w.rule, operator: "eq", threshold: previous.value }, a.value)
    : previous?.value === a.value;
  const impact = before && previous && a.status !== "unknown" &&
    (before.subject !== w.rule.subject || before.documentSubject !== w.rule.documentSubject || before.scope !== w.rule.scope ||
     before.metric !== w.rule.metric || before.unit !== w.rule.unit ||
     !sameValue || previous.status !== a.status);
  // The body may already be B, but an earlier failed suggestion did not
  // establish its value. Bind a later confirmation to the last proven A.
  const confirmed = !changed && !ruleChanged && prior?.outcome === "unknown" && impact;
  const eventId = changed || ruleChanged || confirmed ? randomUUID() : null;
  const outcome: WatchCheck["outcome"] = a.status === "unknown" ? "unknown"
    : !previous ? "baseline" : !eventId ? "unchanged" : a.status;
  const notify = Boolean(eventId && a.status === "met" && impact);
  const committed = db.prepare(`UPDATE watch_checks SET status='finished',outcome=?,version_id=?,assessment_json=?,
    reason=?,finished_at=?,result_hash=? WHERE watch_id=? AND check_id=? AND status='running'`)
    .run(outcome, versionId, canonicalJson(a), a.reason, now, resultHash(input), w.watchId, c.checkId);
  if (committed.changes !== 1) stale();
  db.prepare(`UPDATE watches SET baseline_version_id=coalesce(?,baseline_version_id),updated_at=? WHERE watch_id=?`)
    .run(versionId, now, w.watchId);
  if (eventId) {
    db.prepare(`INSERT INTO watch_events(event_id,watch_id,check_id,rule_version,kind,previous_version_id,version_id,created_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(eventId, w.watchId, c.checkId, w.ruleVersion,
      confirmed ? "confirmed" : changed && ruleChanged ? "both" : changed ? "content" : "rule",
      confirmed ? String(known!.version_id) : c.previousVersionId, versionId, now);
    if (notify) reminder(db, w, eventId, now);
  }
  return notify;
}

// Link by host-assigned owner, runtime and conversation. A late correction
// keeps CHARGED_BOUND in the ledger, so inspect the actual correction event.
export function watchCost(db: DatabaseSync, w: Watch, check: WatchCheck): WatchCost {
  const cost: WatchCost = { requests: 0, settledMu: 0, heldMu: 0, conservativeMu: 0, unresolved: 0 };
  if (!check.ownerTaskId) return cost;
  const rows = db.prepare(`SELECT b.state,b.upper_mu,b.actual_mu,c.principal_id,c.scope_id,
    EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_type='budget_reservation'
      AND a.entity_id=b.request_id AND a.event_type='budget_bill_corrected') corrected
    FROM budget_reservations b LEFT JOIN conversation_scopes c USING(runtime_epoch,conversation_id)
    WHERE b.runtime_epoch=? AND b.owner_task_id=?`).all(w.runtimeEpoch, check.ownerTaskId);
  for (const row of rows) {
    if (row.principal_id !== w.principalId || row.scope_id !== w.scopeId) throw new Error("watch_blocked");
    cost.requests++;
    if (row.state === "RELEASED") continue;
    if (row.state === "HELD") {
      cost.heldMu += Number(row.upper_mu);
      cost.unresolved++;
    } else if (row.state === "CHARGED_BOUND" && !row.corrected) {
      cost.conservativeMu += Number(row.upper_mu);
      cost.unresolved++;
    } else if (row.actual_mu !== null) cost.settledMu += Number(row.actual_mu);
    else stale();
  }
  return cost;
}
