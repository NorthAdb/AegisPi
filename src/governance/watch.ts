import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { hasActiveScopeAccess } from "./access.ts";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";
import type { VaultDestination } from "./policy.ts";
import { vaultPolicyRevision, type VaultOwner } from "./vault-ledger.ts";
import type { WikiAnchor } from "./wiki-revisions.ts";
import { appendObservation, readSnapshot, resultHash, watchCost, type WatchObservation } from "./watch-history.ts";

export type WatchRule = {
  subject: string; documentSubject?: string; scope: string; metric: string; operator: "gte" | "gt" | "lte" | "lt" | "eq";
  threshold: number | string; unit: string;
};
export type WatchOrigin = { kind: "wiki"; proposalId: string; claimId: string } |
  { kind: "research"; taskId: string; revision: number; gapIndex: number };
export type WatchBasis = {
  versionId: string; fingerprint: string; text: string; reason: string | null; condition: string | null;
  subject: string; scope: string; quotes: string[]; anchors: WikiAnchor[]; checkedAt: number;
  reviewAt: number | null; state: "current" | "edited" | "missing" | "expired";
};
export type WatchJudgment = {
  status: "met" | "unmet" | "unknown"; value: number | string | null; quote: string | null;
  startByte: number | null; endByte: number | null; reason: string;
};
type Spec = { origin: WatchOrigin; originSnapshot: WatchBasis; url: string; quoteTarget: VaultDestination | null; quoteReserveMu: number | null };
type RuleInput = { rule: WatchRule; intervalMinutes: number; reviewAt: number | null; now: number };
type Creation = VaultOwner & Spec & RuleInput & { runtimeEpoch: string; receipt: string; intentHash: string };
export type Watch = VaultOwner & Spec & Omit<RuleInput, "now"> & {
  watchId: string; runtimeEpoch: string; scopeEpoch: number; policyRevision: string; readRevoked: boolean;
  receipt: string; intentHash: string; sourceId: string; ruleVersion: number; active: boolean;
  baselineVersionId: string | null; lastCheckId: string | null; lastCheckedAt: number | null;
  createdAt: number; updatedAt: number; nextDueAt: number;
};
export type WatchCheck = {
  watchId: string; checkId: string; seq: number; trigger: "manual" | "scheduled";
  status: "running" | "finished" | "interrupted"; ruleVersion: number; rule: WatchRule;
  ownerTaskId: string | null; versionId: string | null; previousVersionId: string | null;
  outcome: "baseline" | "unchanged" | "met" | "unmet" | "unknown" | "interrupted" | null;
  assessment: WatchJudgment | null; reason: string | null; eventId: string | null; todoId: string | null;
  startedAt: number; finishedAt: number | null;
};
export type WatchSnapshot = {
  versionId: string; sourceId: string; version: number; parentVersionId: string | null;
  checkId: string; capturedAt: number; contentSha256: string; text: string;
  coverage: "extracted" | "truncated"; format: "utf-8"; kind: "web";
};
export type WatchCost = {
  requests: number; settledMu: number; heldMu: number; conservativeMu: number; unresolved: number;
};

type Row = Record<string, SQLOutputValue>;
type Start = Pick<WatchCheck, "checkId" | "trigger"> & { now: number; ownerTaskId?: string | null };
const ownerArgs = (o: VaultOwner) => [o.principalId, o.scopeId, o.vaultBinding] as const;
const ownerWhere = "principal_id=? AND scope_id=? AND vault_binding=?";
const invalid = (): never => { throw new Error("watch_invalid"); };
const blocked = (): never => { throw new Error("watch_blocked"); };
const stale = (): never => { throw new Error("watch_stale"); };
const time = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8_640_000_000_000_000;
const id = (s: string) => /^[a-zA-Z0-9_:-]{1,128}$/u.test(s);
function pageSize(n: number) {
  return Number.isSafeInteger(n) && n > 0 && n <= 100 ? n : invalid();
}
function scope(db: DatabaseSync, owner: VaultOwner) {
  if (!hasActiveScopeAccess(db, owner.scopeId, owner.principalId)) return null;
  const r = db.prepare(`SELECT s.scope_epoch,e.runtime_epoch FROM scopes s
    JOIN vault_policy v ON v.scope_id=s.scope_id JOIN runtime_epochs e ON e.status='ACTIVE'
    WHERE v.principal_id=? AND v.scope_id=? AND v.binding=?`).get(...ownerArgs(owner));
  return r ? { runtimeEpoch: String(r.runtime_epoch), scopeEpoch: Number(r.scope_epoch) } : null;
}
const watchSql = `SELECT w.*,r.rule_json,r.rule_hash,r.interval_minutes,r.review_at
  FROM watches w JOIN watch_rules r USING(watch_id,rule_version) WHERE ${ownerWhere} AND read_revoked=0`;
const checkSql = `SELECT c.*,r.rule_json,r.rule_hash,e.event_id,m.todo_id FROM watch_checks c
  JOIN watch_rules r USING(watch_id,rule_version) LEFT JOIN watch_events e USING(watch_id,check_id)
  LEFT JOIN watch_reminders m USING(event_id) WHERE c.watch_id=?`;
function decodeRule(row: Row): WatchRule {
  if (sha256Hex(String(row.rule_json)) !== row.rule_hash) stale();
  return JSON.parse(String(row.rule_json));
}
function decodeWatch(row: Row): Watch {
  if (sha256Hex(String(row.spec_json)) !== row.spec_hash) stale();
  const spec: Spec = JSON.parse(String(row.spec_json));
  return {
    ...spec, watchId: String(row.watch_id), principalId: String(row.principal_id), scopeId: String(row.scope_id),
    vaultBinding: String(row.vault_binding), runtimeEpoch: String(row.runtime_epoch), scopeEpoch: Number(row.scope_epoch),
    policyRevision: String(row.policy_revision), readRevoked: row.read_revoked !== 0, active: row.active === 1,
    receipt: String(row.receipt), intentHash: String(row.intent_hash), sourceId: String(row.source_id),
    ruleVersion: Number(row.rule_version), rule: decodeRule(row), intervalMinutes: Number(row.interval_minutes),
    reviewAt: row.review_at as number | null, baselineVersionId: row.baseline_version_id as string | null,
    lastCheckId: row.last_check_id as string | null, lastCheckedAt: row.last_checked_at as number | null,
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), nextDueAt: Number(row.next_due_at),
  };
}
function decodeCheck(r: Row): WatchCheck {
  return {
    watchId: String(r.watch_id), checkId: String(r.check_id), seq: Number(r.seq),
    trigger: r.trigger_kind as WatchCheck["trigger"], status: r.status as WatchCheck["status"],
    ruleVersion: Number(r.rule_version), rule: decodeRule(r), ownerTaskId: r.owner_task_id as string | null,
    versionId: r.version_id as string | null, previousVersionId: r.previous_version_id as string | null,
    outcome: r.outcome as WatchCheck["outcome"], reason: r.reason as string | null,
    assessment: r.assessment_json === null ? null : JSON.parse(String(r.assessment_json)),
    eventId: r.event_id as string | null, todoId: r.todo_id as string | null,
    startedAt: Number(r.started_at), finishedAt: r.finished_at as number | null,
  };
}
function putRule(db: DatabaseSync, watchId: string, version: number, input: RuleInput) {
  const { rule, intervalMinutes, reviewAt, now } = input;
  if (!time(now) || (reviewAt !== null && !time(reviewAt)) ||
      !Number.isSafeInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440 ||
      !rule.subject.trim() || !rule.metric.trim() || !rule.unit.trim() || !(Number.isFinite(rule.threshold) || rule.unit === "版" && typeof rule.threshold === "string" && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}$/u.test(rule.threshold)) ||
      !["gte", "gt", "lte", "lt", "eq"].includes(rule.operator)) invalid();
  const json = canonicalJson(rule);
  db.prepare(`INSERT INTO watch_rules(watch_id,rule_version,rule_json,rule_hash,interval_minutes,review_at,created_at)
    VALUES(?,?,?,?,?,?,?)`).run(watchId, version, json, sha256Hex(json), intervalMinutes, reviewAt, now);
}

// A valid owner and an existing published decision/report are necessary,
// never sufficient. L3 re-resolves the origin, all live parents, policy,
// exact destination, input limits and scans before execution and projection.
function verifyOrigin(db: DatabaseSync, input: Creation) {
  const { origin, originSnapshot: basis, url, quoteTarget } = input;
  if (!basis.versionId || !basis.fingerprint || !basis.text.trim() || basis.quotes.length !== basis.anchors.length ||
      basis.state === "missing" || basis.state === "edited" || !URL.canParse(url)) invalid();
  const u = new URL(url);
  if (u.href !== url || !["http:", "https:"].includes(u.protocol) || u.username || u.password || u.hash ||
      (quoteTarget === null ? input.quoteReserveMu !== null :
        quoteTarget.slotName !== "router" || input.quoteReserveMu === null ||
        !Number.isSafeInteger(input.quoteReserveMu) || input.quoteReserveMu <= 0)) invalid();
  if (origin.kind === "wiki") {
    if (!db.prepare(`SELECT 1 FROM wiki_revisions r WHERE ${ownerWhere} AND proposal_id=? AND status='APPLIED'
      AND EXISTS(SELECT 1 FROM wiki_revision_events e WHERE e.proposal_id=r.proposal_id AND e.event LIKE 'wiki_published:%')
      AND EXISTS(SELECT 1 FROM json_each(r.evidence_json,'$.claims') WHERE json_extract(value,'$.claimId')=?)`)
      .get(...ownerArgs(input), origin.proposalId, origin.claimId)) blocked();
  } else if (origin.kind === "research") {
    if (!Number.isSafeInteger(origin.gapIndex) || origin.gapIndex < 0 ||
        !db.prepare(`SELECT 1 FROM research_tasks WHERE ${ownerWhere} AND task_id=? AND revision=?
          AND status IN ('completed','partial') AND runtime_epoch=? AND read_revoked=0
          AND json_type(report_json,?)='text'`)
          .get(...ownerArgs(input), origin.taskId, origin.revision, input.runtimeEpoch, "$.nextChecks[" + origin.gapIndex + "]")) blocked();
  } else invalid();
}

export function canRetryBaseline(w: Watch, last: WatchCheck | null) {
  return !w.baselineVersionId && last?.seq === 1 && !last.ownerTaskId &&
    (last.status === "interrupted" || ["url_unavailable", "web_timeout", "watch_http_error"].includes(last.reason ?? ""));
}

export function createWatchStore(db: DatabaseSync) {
  function by(owner: VaultOwner, field: "watch_id" | "receipt", value: string) {
    const current = scope(db, owner);
    if (!current) return null;
    const row = db.prepare(watchSql + ` AND runtime_epoch=? AND scope_epoch=? AND ${field}=?`)
      .get(...ownerArgs(owner), current.runtimeEpoch, current.scopeEpoch, value);
    return row ? decodeWatch(row) : null;
  }
  const get = (owner: VaultOwner, watchId: string) => by(owner, "watch_id", watchId);
  const receipt = (owner: VaultOwner, value: string) => by(owner, "receipt", value);
  const read = (w: Watch) => get(w, w.watchId) ?? blocked();
  const permitted = (w: Watch) => w.active && w.policyRevision === vaultPolicyRevision(db, w) &&
    db.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked === 0;
  function current(w: Watch) {
    const live = read(w);
    if (live.ruleVersion !== w.ruleVersion || !live.active) stale();
    return permitted(live) ? live : blocked();
  }
  function lookup(w: Watch, checkId: string) {
    const row = db.prepare(checkSql + " AND c.check_id=?").get(w.watchId, checkId);
    return row ? decodeCheck(row) : null;
  }
  function history(w: Watch, limit = 50, before?: number) {
    if (!get(w, w.watchId)) return [];
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) invalid();
    return db.prepare(checkSql + " AND c.seq<? ORDER BY c.seq DESC LIMIT ?")
      .all(w.watchId, before ?? Number.MAX_SAFE_INTEGER, pageSize(limit)).map(decodeCheck);
  }
  const latest = (w: Watch) => history(w, 1)[0] ?? null;

  function create(input: Creation): Watch {
    return withImmediateTx(db, () => {
      const { runtimeEpoch, now, receipt: key, origin, originSnapshot, url, quoteTarget } = input;
      if (!id(key) || !/^[a-f0-9]{64}$/u.test(input.intentHash)) invalid();
      const actor = scope(db, input);
      if (!actor || actor.runtimeEpoch !== runtimeEpoch ||
          db.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked !== 0) return blocked();
      const prior = receipt(input, key);
      if (prior) {
        if (prior.intentHash !== input.intentHash) throw new Error("watch_receipt_conflict");
        return prior;
      }
      if (db.prepare(`SELECT 1 FROM watches WHERE ${ownerWhere} AND receipt=?`).get(...ownerArgs(input), key)) blocked();
      verifyOrigin(db, input);
      const spec = canonicalJson({ origin, originSnapshot, url, quoteTarget, quoteReserveMu: input.quoteReserveMu });
      const watchId = randomUUID();
      // A URL is stable only inside the current read generation. An old
      // capture time, parent or reference must never reappear after a new
      // grant, even when the freshly fetched body happens to be identical.
      const policy = vaultPolicyRevision(db, input);
      const peer = db.prepare(`SELECT source_id,spec_json,spec_hash FROM watches WHERE ${ownerWhere}
        AND runtime_epoch=? AND scope_epoch=? AND policy_revision=? AND read_revoked=0
        AND json_extract(spec_json,'$.url')=? LIMIT 1`)
        .get(...ownerArgs(input), runtimeEpoch, actor.scopeEpoch, policy, url);
      if (peer && sha256Hex(String(peer.spec_json)) !== peer.spec_hash) stale();
      const sourceId = peer ? String(peer.source_id) : randomUUID();
      db.prepare(`INSERT INTO watches(watch_id,principal_id,scope_id,vault_binding,runtime_epoch,scope_epoch,
        policy_revision,receipt,intent_hash,source_id,spec_json,spec_hash,rule_version,next_due_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`)
        .run(watchId, ...ownerArgs(input), runtimeEpoch, actor.scopeEpoch, policy,
          key, input.intentHash, sourceId, spec, sha256Hex(spec), now + input.intervalMinutes * 60_000, now, now);
      putRule(db, watchId, 1, input);
      return get(input, watchId) ?? stale();
    });
  }

  function list(owner: VaultOwner, limit = 50, after?: Pick<Watch, "createdAt" | "watchId">) {
    const actor = scope(db, owner);
    if (!actor) return [];
    if (after && (!time(after.createdAt) || !id(after.watchId))) invalid();
    const seek = after ? " AND (w.created_at<? OR (w.created_at=? AND watch_id>?))" : "";
    const args = after ? [after.createdAt, after.createdAt, after.watchId] : [];
    return db.prepare(watchSql + " AND runtime_epoch=? AND scope_epoch=?" + seek +
      " ORDER BY w.created_at DESC,watch_id ASC LIMIT ?")
      .all(...ownerArgs(owner), actor.runtimeEpoch, actor.scopeEpoch, ...args, pageSize(limit)).map(decodeWatch);
  }
  function due(owner: VaultOwner, now: number, limit = 10) {
    const actor = scope(db, owner);
    if (!actor || db.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked !== 0) return [];
    if (!time(now)) invalid();
    return db.prepare(watchSql + ` AND runtime_epoch=? AND scope_epoch=? AND active=1
      AND policy_revision=? AND next_due_at<=? AND NOT EXISTS (
        SELECT 1 FROM watch_checks c WHERE c.watch_id=w.watch_id AND status='running'
      ) ORDER BY next_due_at,coalesce(last_checked_at,w.created_at),watch_id LIMIT ?`)
      .all(...ownerArgs(owner), actor.runtimeEpoch, actor.scopeEpoch, vaultPolicyRevision(db, owner), now, pageSize(limit))
      .map(decodeWatch);
  }

  function dueOwners(now: number): VaultOwner[] {
    if (!time(now)) invalid();
    // Only return owners with a currently runnable row. Scope access,
    // binding, policy and recovery state are rechecked again on begin.
    return db.prepare(`SELECT DISTINCT principal_id,scope_id,vault_binding FROM watches
      WHERE active=1 AND read_revoked=0 AND next_due_at<=? ORDER BY principal_id,scope_id,vault_binding`)
      .all(now).map(r => ({ principalId: String(r.principal_id), scopeId: String(r.scope_id),
        vaultBinding: String(r.vault_binding) })).filter(o => due(o, now, 1).length > 0);
  }
  function defer(w: Watch, now: number) {
    if (!time(now)) invalid();
    return withImmediateTx(db, () => {
      const live = get(w, w.watchId);
      if (!live || !permitted(live) || live.ruleVersion !== w.ruleVersion || live.nextDueAt !== w.nextDueAt) return false;
      return db.prepare(`UPDATE watches SET next_due_at=? WHERE watch_id=? AND next_due_at<=?
        AND NOT EXISTS (SELECT 1 FROM watch_checks WHERE watch_id=? AND status='running')`)
        .run(now + live.intervalMinutes * 60_000, live.watchId, now, live.watchId).changes === 1;
    });
  }

  function stopRunning(w: Watch, reason: string, now: number) {
    db.prepare(`UPDATE watch_checks SET status='interrupted',outcome='interrupted',reason=?,finished_at=?
      WHERE watch_id=? AND status='running'`).run(reason, now, w.watchId);
  }
  function revise(w: Watch, input: RuleInput) {
    return withImmediateTx(db, () => {
      const live = current(w);
      const changed = canonicalJson(live.rule) !== canonicalJson(input.rule);
      if (!changed && live.intervalMinutes === input.intervalMinutes && live.reviewAt === input.reviewAt) return live;
      stopRunning(live, "rule_changed", input.now);
      putRule(db, live.watchId, live.ruleVersion + 1, input);
      const anchor = changed ? input.now : (live.lastCheckedAt ?? live.createdAt);
      db.prepare(`UPDATE watches SET rule_version=rule_version+1,next_due_at=?,updated_at=?
        WHERE watch_id=? AND rule_version=? AND active=1`)
        .run(anchor + input.intervalMinutes * 60_000, input.now, live.watchId, live.ruleVersion);
      return read(live);
    });
  }
  function cancel(w: Watch, now: number) {
    return withImmediateTx(db, () => {
      const live = read(w);
      if (!live.active) return live;
      if (live.ruleVersion !== w.ruleVersion || !time(now)) stale();
      stopRunning(live, "cancelled", now);
      db.prepare("UPDATE watches SET active=0,updated_at=? WHERE watch_id=?").run(now, live.watchId);
      return read(live);
    });
  }

  // BEGIN IMMEDIATE and the partial unique index serialize manual and
  // scheduled checks. Only the caller that inserted a row may do any I/O.
  function begin(w: Watch, start: Start) {
    return withImmediateTx(db, () => {
      const { checkId, trigger, now, ownerTaskId } = start;
      if (!time(now) || !id(checkId) || !["manual", "scheduled"].includes(trigger)) invalid();
      const live = read(w);
      const inputHash = sha256Hex(canonicalJson([w.watchId, w.ruleVersion, trigger, live.sourceId]));
      const existing = db.prepare("SELECT input_hash FROM watch_checks WHERE watch_id=? AND check_id=?")
        .get(w.watchId, checkId);
      if (existing) {
        if (existing.input_hash !== inputHash) throw new Error("watch_receipt_conflict");
        return { check: lookup(live, checkId) ?? stale(), replay: true };
      }
      current(w);
      if (ownerTaskId != null && (!live.quoteTarget || !/^cognitive:radar:[a-f0-9-]{36}$/iu.test(ownerTaskId))) blocked();
      const last = latest(live);
      if (last?.status === "running") throw new Error("watch_busy");
      // A real rule edit permits one immediate manual recheck; a timing-only
      // edit must not create another such exception.
      const first = !last || canonicalJson(last.rule) !== canonicalJson(live.rule);
      const retryBaseline = canRetryBaseline(live, last);
      if (now < live.nextDueAt && !((first || retryBaseline) && trigger === "manual")) throw new Error("watch_rate_limited");
      db.prepare(`INSERT INTO watch_checks(watch_id,check_id,seq,rule_version,trigger_kind,input_hash,
        status,owner_task_id,started_at,previous_version_id) VALUES(?,?,?,?,?,?,'running',?,?,?)`)
        .run(live.watchId, checkId, (last?.seq ?? 0) + 1, live.ruleVersion, trigger, inputHash,
          ownerTaskId ?? null, now, live.baselineVersionId);
      db.prepare(`UPDATE watches SET last_check_id=?,last_checked_at=?,next_due_at=?,updated_at=? WHERE watch_id=?`)
        .run(checkId, now, now + live.intervalMinutes * 60_000, now, live.watchId);
      return { check: lookup(live, checkId) ?? stale(), replay: false };
    });
  }
  function finish(w: Watch, checkId: string, input: WatchObservation) {
    return withImmediateTx(db, () => {
      const live = read(w);
      const check = lookup(live, checkId) ?? stale();
      if (w.ruleVersion !== check.ruleVersion) stale();
      if (check.status === "finished") {
        const saved = db.prepare("SELECT result_hash FROM watch_checks WHERE watch_id=? AND check_id=?")
          .get(live.watchId, checkId);
        if (saved?.result_hash !== resultHash(input)) throw new Error("watch_receipt_conflict");
        return { check, notify: false };
      }
      if (check.status !== "running" || checkId !== live.lastCheckId || !time(input.now)) stale();
      current(w);
      const notify = appendObservation(db, live, check, input);
      return { check: lookup(live, checkId) ?? stale(), notify };
    });
  }

  // Closing a known in-flight slot is always safe, including after a grant
  // change. This path accepts no body, creates no todo and never touches bills.
  function interrupt(w: Watch, checkId: string, reason: string, now: number) {
    if (!time(now) || !/^[a-z0-9_]{1,100}$/u.test(reason)) invalid();
    return withImmediateTx(db, () => {
      return db.prepare(`UPDATE watch_checks SET status='interrupted',outcome='interrupted',reason=?,finished_at=?
        WHERE watch_id=? AND check_id=? AND rule_version=? AND status='running'
        AND EXISTS(SELECT 1 FROM watches WHERE watch_id=? AND ${ownerWhere} AND runtime_epoch=?)`)
        .run(reason, now, w.watchId, checkId, w.ruleVersion, w.watchId, ...ownerArgs(w), w.runtimeEpoch).changes === 1;
    });
  }
  function recover(now: number) {
    if (!time(now)) invalid();
    // Called once under the exclusive host lock, before polling starts.
    return withImmediateTx(db, () => {
      db.prepare(`UPDATE watches SET next_due_at=max(next_due_at,? + 60000 * (
          SELECT interval_minutes FROM watch_rules r WHERE r.watch_id=watches.watch_id AND r.rule_version=watches.rule_version))
        WHERE watch_id IN (SELECT watch_id FROM watch_checks WHERE status='running')`).run(now);
      return Number(db.prepare(`UPDATE watch_checks
        SET status='interrupted',outcome='interrupted',reason='host_interrupted',finished_at=?
        WHERE status='running'`).run(now).changes);
    });
  }
  return {
    create, get, receipt, list, due, dueOwners, defer, revise, cancel, begin, finish, interrupt, recover, history, latest,
    first(w: Watch) {
      if (!get(w, w.watchId)) return null;
      const row = db.prepare(checkSql + " AND c.status='finished' AND c.version_id IS NOT NULL ORDER BY c.seq LIMIT 1")
        .get(w.watchId);
      return row ? decodeCheck(row) : null;
    },
    lastKnown(w: Watch) {
      if (!get(w, w.watchId)) return null;
      const row = db.prepare(checkSql + " AND c.status='finished' AND c.outcome<>'unknown' ORDER BY c.seq DESC LIMIT 1")
        .get(w.watchId);
      return row ? decodeCheck(row) : null;
    },
    canRead: (w: Watch) => Boolean(get(w, w.watchId)),
    canRun(w: Watch) {
      const live = get(w, w.watchId);
      return Boolean(live && live.ruleVersion === w.ruleVersion && permitted(live));
    },
    check: (w: Watch, checkId: string) => get(w, w.watchId) && lookup(w, checkId),
    cost(w: Watch, checkId: string) {
      const live = get(w, w.watchId);
      const c = live && lookup(live, checkId);
      return live && c ? watchCost(db, live, c) : null;
    },
    snapshot(w: Watch, versionId: string) {
      const live = get(w, w.watchId);
      return live && readSnapshot(db, live, versionId);
    },
  };
}
