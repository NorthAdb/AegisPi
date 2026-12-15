import { canRetryBaseline } from "../governance/watch.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { CognitiveOwner } from "../governance/cognitive-store.ts";
import { createWatchStore, type Watch, type WatchBasis, type WatchCheck } from "../governance/watch.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { createWatchEvidence } from "./watch-evidence.ts";
import { liveRouter, presentTarget, watchError } from "./watch-input.ts";

export function decisionView(b: WatchBasis) {
  const { state, subject, scope, text, reason, condition, quotes, checkedAt, reviewAt } = b;
  return { state, subject, scope, text, reason, condition, quotes, checkedAt, reviewAt };
}

export function createWatchViews(host: AegisHostRuntime, owner: CognitiveOwner, guard: (value: string) => void) {
  const repo = createWatchStore(host.govDb);
  const evidence = createWatchEvidence(host, owner, guard);
  const now = () => host.config.now?.() ?? Date.now();
  const hidden = (): never => watchError("not_found");
  function readable(w: Watch | null) {
    if (!w || !repo.canRead(w)) return hidden();
    try {
      guard(w.url);
      guard(canonicalJson(w.rule));
      return { w, basis: evidence.resolve(w.origin, w.originSnapshot) };
    } catch { return hidden(); }
  }
  const byId = (id: string) => readable(repo.get(owner, id));
  // Never use a sibling's version number, raw fingerprint or parent as a
  // cursor. Only the relationship of this watch to its OWN previous check
  // is visible. A removed original cannot be replaced by cached quote text.
  function project(w: Watch, c: WatchCheck) {
    const ref = (id: string | null) => id && sha256Hex(canonicalJson([w.watchId, id]));
    const { checkId, seq, ruleVersion, rule, trigger, status, outcome, startedAt, finishedAt, todoId } = c;
    guard(canonicalJson(rule));
    const snapshot = c.versionId ? repo.snapshot(w, c.versionId) : null;
    let missing = Boolean(c.versionId && !snapshot);
    const a = c.assessment;
    if (snapshot) {
      guard(snapshot.text);
      if (a?.quote && (a.startByte === null || a.endByte === null || a.startByte < 0 ||
          Buffer.from(snapshot.text).subarray(a.startByte, a.endByte).toString("utf8") !== a.quote)) missing = true;
    }
    const cost = repo.cost(w, checkId) ?? hidden();
    const delivered = Boolean(todoId && host.govDb.prepare("SELECT 1 FROM audit_events " +
      "WHERE entity_type='personal_todo' AND entity_id=? AND event_type='todo_reminder_fired' LIMIT 1").get(todoId));
    return { checkId, seq, ruleVersion, rule, trigger, status, outcome, startedAt, finishedAt, cost,
      reason: missing ? "snapshot_missing" : c.reason, assessment: missing ? null : a, missing,
      coverage: snapshot?.coverage ?? null, versionId: ref(c.versionId), previousVersionId: ref(c.previousVersionId),
      changed: Boolean(c.eventId), notified: Boolean(todoId), delivered, todoId };
  }
  function summary({ w, basis }: ReturnType<typeof readable>) {
    const { watchId, active, ruleVersion, rule, intervalMinutes, reviewAt, createdAt, updatedAt, lastCheckedAt } = w;
    const { state, subject, scope } = basis;
    const recent = repo.latest(w);
    const latest = recent && project(w, recent);
    const canRevise = active && evidence.accepts(basis, rule) && repo.canRun(w) && liveRouter(host, w);
    const fresh = canRetryBaseline(w, recent) || !recent || canonicalJson(recent.rule) !== canonicalJson(rule);
    const canCheck = canRevise && latest?.status !== "running" && (fresh || w.nextDueAt <= now());
    const needsRecheck = state !== "current" || (reviewAt !== null && reviewAt <= now()) || active && !canRevise ||
      Boolean(latest?.missing || latest?.outcome === "unknown" || latest?.outcome === "interrupted" || recent && fresh);
    return { watchId, active, ruleVersion, rule, intervalMinutes, reviewAt, createdAt, updatedAt, lastCheckedAt,
      originKind: w.origin.kind, nextCheckAt: canRevise ? w.nextDueAt : null, decision: { subject, scope, state },
      latest, needsRecheck, canCheck, canRevise };
  }
  function detail(watchId: string, before?: number, checkId?: string) {
    const row = byId(watchId), { w } = row;
    const present = (c: WatchCheck | null) => c && project(w, c);
    const checks = repo.history(w, 21, before);
    const history = checks.slice(0, 20).map(c => project(w, c));
    return { ok: true, watch: { ...summary(row), origin: w.origin, url: w.url, decision: decisionView(row.basis),
      quoteTarget: presentTarget(w.quoteTarget, w.quoteReserveMu), first: present(repo.first(w)),
      lastKnown: present(repo.lastKnown(w)) }, history, next: checks.length > 20 ? history.at(-1)!.seq : null,
      ...(checkId ? { check: project(w, repo.check(w, checkId) ?? hidden()) } : {}) };
  }
  function locate(watchId: string, checkId: string) {
    const { w } = byId(watchId);
    const check = repo.check(w, checkId) ?? hidden();
    const view = project(w, check);
    const a = view.assessment;
    if (!a?.quote || !check.versionId || !view.coverage || view.missing) return hidden();
    // Re-read the frozen bytes. No network request and no model is involved.
    const snapshot = repo.snapshot(w, check.versionId) ?? hidden();
    return { ok: true, quote: a.quote, startByte: a.startByte, endByte: a.endByte,
      capturedAt: snapshot.capturedAt, coverage: view.coverage, versionId: view.versionId };
  }
  function list(limit: number, after?: string) {
    let cursor: Watch | undefined = after ? byId(after).w : undefined;
    const watches: ReturnType<typeof summary>[] = [];
    while (watches.length <= limit) {
      const rows = repo.list(owner, 32, cursor);
      for (const row of rows) {
        cursor = row;
        try { watches.push(summary(readable(row))); } catch { continue; }
        if (watches.length > limit) break;
      }
      if (rows.length < 32) break;
    }
    return { ok: true, watches: watches.slice(0, limit),
      next: watches.length > limit ? watches[limit - 1]!.watchId : null };
  }
  return { byId, detail, locate, list };
}
