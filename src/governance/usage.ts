import type { DatabaseSync } from "node:sqlite";
import type { BudgetPool } from "./budget.ts";

interface Binding {
  runtime_epoch: string;
  conversation_id: string;
  owner_task_id: string;
}

// The pool alone does not prove replay ownership. Match the actual fork and task.
function isShadowReplay(db: DatabaseSync, r: Binding, principal: string, scope: string) {
  return r.owner_task_id.startsWith("shadow:") && !!db.prepare(`SELECT 1 FROM shadow_runs
    WHERE runtime_epoch=? AND shadow_conversation_id=? AND budget_owner_task_id=?
    AND principal_id=? AND scope_id=?`).get(r.runtime_epoch,r.conversation_id,r.owner_task_id,principal,scope);
}

// Both worker registries are keyed by epoch and child. Never join a reservation
// to the many task observations recorded for one conversation.
export function usageOwner(db: DatabaseSync, r: Binding) {
  const epoch = r.runtime_epoch;
  const scope = db.prepare("SELECT principal_id,scope_id FROM conversation_scopes WHERE runtime_epoch=? AND conversation_id=?");
  const pool = db.prepare("SELECT principal_id,scope_id FROM budget_pool_bindings WHERE runtime_epoch=? AND owner_task_id=?")
    .get(epoch, r.owner_task_id);
  let id = r.conversation_id;
  const child = scope.get(epoch, id);
  const owner = pool ?? child;
  if (!owner) return null;
  const matches = (value: typeof child) => value?.principal_id === owner.principal_id && value?.scope_id === owner.scope_id;
  if (child && !matches(child)) return null;
  const identity = { principal: String(owner.principal_id), scope: String(owner.scope_id) };
  const independent = { ...identity, root: null };
  if (!child || isShadowReplay(db,r,identity.principal,identity.scope) || /^(research|cognitive|dreaming):/.test(r.owner_task_id)) return independent;
  const seen = new Set<string>();
  while (!seen.has(id)) {
    seen.add(id);
    const worker = db.prepare(`SELECT parent_conversation_id,principal_id,scope_id FROM background_worker_bindings
      WHERE runtime_epoch=? AND child_conversation_id=?`).get(epoch,id);
    const direct = db.prepare(`SELECT parent_conversation_id FROM worker_execution_roots
      WHERE runtime_epoch=? AND worker_conversation_id=?`).get(epoch,id);
    if (worker && (!matches(worker) || (direct && direct.parent_conversation_id !== worker.parent_conversation_id)))
      return independent;
    const parent = worker ?? direct;
    if (!parent) return { ...identity, root: id };
    id = String(parent.parent_conversation_id);
    if (!matches(scope.get(epoch,id))) return independent;
  }
  return independent;
}

function totals() {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, known: 0,
    sentUnknown: 0, pending: 0, local: 0, independent: 0, pools: { prod: 0, summary: 0, shadow: 0 } };
}
type Totals = ReturnType<typeof totals>;
interface Reservation extends Binding {
  purpose: string;
  principal_id: string | null;
  scope_id: string | null;
  root_conversation_id: string | null;
  usage_kind: string | null;
  send_evidence: string | null;
  charge_day: string;
  zone: string;
  pool: BudgetPool;
  operation: string | null;
  settled: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  cache_write_tokens: number | null;
}

function add(t: Totals, r: Reservation, independent: boolean) {
  if (r.usage_kind === "local" || (r.usage_kind === null && r.operation === "deterministic_dreaming" &&
    r.owner_task_id.startsWith("dreaming:") && r.conversation_id === r.owner_task_id &&
    r.pool === "summary" && r.purpose === "summary")) {
    t.local++;
    return;
  }
  if (independent) t.independent++;
  const values = [r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens];
  const amount = r.settled && values.every((v): v is number => v !== null && Number.isSafeInteger(v) && v >= 0)
    ? values.reduce((a,b) => a+b, 0) : 0;
  if (amount > 0 && Number.isSafeInteger(amount)) {
    if (!Number.isSafeInteger(t.total + amount)) throw new RangeError("usage_total_overflow");
    t.known++;
    t.total += amount;
    t.pools[r.pool] += amount;
    t.input += r.input_tokens!;
    t.output += r.output_tokens!;
    t.cacheRead += r.cache_read_tokens!;
    t.cacheWrite += r.cache_write_tokens!;
  } else if (r.send_evidence) t.sentUnknown++;
  else t.pending++;
}

export function summarizeUsage(db: DatabaseSync, principal: string, chargeDay: string, zone: string,
  target?: { runtimeEpoch: string; conversationId: string; scopeId: string }) {
  const lifetime = totals(), today = totals(), current = target ? totals() : null;
  // SQLite INTEGER can exceed Number.MAX_SAFE_INTEGER. Keep invalid columns
  // out of the JS conversion so one corrupt receipt becomes one gap.
  const columns = ["input_tokens","output_tokens","cache_read_tokens","cache_write_tokens"]
    .map(column => `CASE WHEN typeof(${column})='integer' AND ${column} BETWEEN 0 AND 9007199254740991
      THEN ${column} END AS ${column}`).join(",");
  const rows = db.prepare(`SELECT runtime_epoch,conversation_id,owner_task_id,purpose,principal_id,scope_id,
      root_conversation_id,usage_kind,send_evidence,charge_day,zone,
      CASE WHEN task_account LIKE 'acct:pool:summary:%' THEN 'summary'
           WHEN task_account LIKE 'acct:pool:shadow:%' THEN 'shadow' ELSE 'prod' END pool,
      CASE WHEN usage_kind IS NULL AND json_valid(binding_json) THEN json_extract(binding_json,'$.operation') END operation,
      (state='SETTLED' OR (state='CHARGED_BOUND' AND EXISTS (
        SELECT 1 FROM audit_events a WHERE a.entity_type='budget_reservation'
        AND a.entity_id=r.request_id AND a.event_type='budget_bill_corrected'))) settled,
      ${columns}
    FROM budget_reservations r WHERE (principal_id=? OR (principal_id IS NULL AND usage_kind IS NULL))
      AND state!='RELEASED'`);
  for (const row of rows.iterate(principal)) {
    const r = row as unknown as Reservation;
    const owner = r.usage_kind === null ? usageOwner(db,r) :
      { principal: r.principal_id, scope: r.scope_id, root: r.root_conversation_id };
    if (owner?.principal !== principal || !owner.scope) continue;
    // Early v25 builds persisted the private fork as a chat root.
    if (r.usage_kind !== null && owner.root && isShadowReplay(db,r,principal,owner.scope)) owner.root = null;
    add(lifetime,r,!owner.root);
    if (r.charge_day === chargeDay && r.zone === zone) add(today,r,!owner.root);
    if (target && current && r.runtime_epoch === target.runtimeEpoch && owner.root === target.conversationId &&
        owner.scope === target.scopeId) add(current,r,false);
  }
  return { current, today, lifetime, chargeDay, zone };
}
