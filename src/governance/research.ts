import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { hasActiveScopeAccess, hasConversationAccess } from "./access.ts";
import { canonicalJson, sha256BytesHex, sha256Hex } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";
import { vaultPolicyRevision, type VaultOwner } from "./vault-ledger.ts";
import type { WikiSnapshot } from "./wiki-revisions.ts";

export type ResearchKey = { taskId: string; revision: number };
export type ResearchSource = {
  kind: "item" | "wiki" | "web"; id: string; sourceId: string; versionId: string;
  contentSha256: string; supplementary?: boolean;
};
export type ResearchSnapshot = WikiSnapshot & { source: ResearchSource };
export type ResearchTool = "search" | "locate" | "web";
export type ResearchRequest = {
  entry: "selection" | "chat"; question: string; materials: unknown[];
  itemIds: string[]; pages: string[]; extraPages: string[]; urls: string[]; tools: ResearchTool[];
  target: { provider: string; modelId: string; baseUrl: string; slotName: "router" | "worker" };
  maxTools: number; maxModels: number; maxCostMu: number; deadlineAt: number;
};
export type ResearchTerminal = "completed" | "partial" | "blocked" | "cancelled" | "failed";
export type ResearchStatus = "queued" | "running" | "paused" | ResearchTerminal;
export type ResearchTask = ResearchKey & VaultOwner & {
  runtimeEpoch: string; scopeEpoch: number; policyRevision: string; readRevoked: boolean; pauseRequested: boolean;
  ownerTaskId: string; conversationId: string | null; piTaskId: number | null;
  receipt: string; intentHash: string; request: ResearchRequest;
  status: ResearchStatus; reason: string | null; report: unknown | null; createdAt: number; updatedAt: number;
};
export type ResearchStep = {
  step: number; kind: "tool" | "model" | "local"; action: string; inputHash: string;
  status: "started" | "succeeded" | "failed" | "unknown"; result: unknown | null;
  requestId: string | null; createdAt: number; updatedAt: number;
};
export type ResearchUsage = {
  tools: number; models: number; settledMu: number; heldMu: number; conservativeMu: number;
  remainingMu: number; unresolved: string[];
};

type Row = Record<string, SQLOutputValue>;
const keyArgs = (key: ResearchKey) => [key.taskId, key.revision] as const;
const ownerArgs = (owner: VaultOwner) => [owner.principalId, owner.scopeId, owner.vaultBinding] as const;
const partition = "principal_id=? AND scope_id=? AND vault_binding=?";
const taskKey = "task_id=? AND revision=?";
const active = (status: ResearchStatus) => status === "queued" || status === "running" || status === "paused";
const digest = (s: string) => /^[a-f0-9]{64}$/u.test(s);
const stale = (): never => { throw new Error("research_stale"); };
const blocked = (): never => { throw new Error("research_blocked"); };

function decodeTask(row: Row): ResearchTask {
  const raw = String(row.request_json);
  if (sha256Hex(raw) !== row.request_hash) stale();
  return {
    taskId: String(row.task_id), revision: Number(row.revision),
    principalId: String(row.principal_id), scopeId: String(row.scope_id), vaultBinding: String(row.vault_binding),
    scopeEpoch: Number(row.scope_epoch), policyRevision: String(row.policy_revision), readRevoked: row.read_revoked !== 0,
    pauseRequested: row.pause_requested === 1,
    runtimeEpoch: String(row.runtime_epoch), ownerTaskId: String(row.owner_task_id),
    conversationId: row.conversation_id as string | null, piTaskId: row.pi_task_id as number | null,
    receipt: String(row.receipt), intentHash: String(row.intent_hash), request: JSON.parse(raw) as ResearchRequest,
    status: row.status as ResearchStatus, reason: row.reason as string | null,
    report: row.report_json === null ? null : JSON.parse(String(row.report_json)),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

// Internal host lookups for dispatch/reconciliation, NOT public projections.
// The runtime must also check the caller, live files and all source parents.
export function getResearchTask(db: DatabaseSync, key: ResearchKey): ResearchTask | null {
  const row = db.prepare("SELECT * FROM research_tasks WHERE " + taskKey).get(...keyArgs(key));
  return row ? decodeTask(row) : null;
}
function requireTask(db: DatabaseSync, key: ResearchKey) {
  return getResearchTask(db, key) ?? stale();
}
export function getResearchReceipt(db: DatabaseSync, owner: VaultOwner, receipt: string): ResearchTask | null {
  const row = db.prepare(`SELECT * FROM research_tasks WHERE ${partition} AND receipt=?`).get(...ownerArgs(owner), receipt);
  return row ? decodeTask(row) : null;
}
// Internal bounded page. Only the runtime may expose rows after rechecking
// live sources. Do not deserialize a report merely to find the next cursor.
export function listResearchTasks(db: DatabaseSync, owner: VaultOwner, limit = 100,
  after?: ResearchKey & { createdAt: number }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
      (after && (!Number.isSafeInteger(after.createdAt) || !after.taskId ||
        !Number.isSafeInteger(after.revision) || after.revision < 1))) throw new Error("research_invalid");
  // Keep the leading timestamp bound seekable. Ties continue by ID upwards,
  // then by revision downwards, matching the mixed-direction ordering below.
  const seek = after ? `AND created_at<=? AND
    (created_at<? OR task_id>? OR (task_id=? AND revision<?))` : "";
  const cursor = after ? [after.createdAt, after.createdAt, after.taskId, after.taskId, after.revision] : [];
  return db.prepare(`SELECT task_id,revision,principal_id,scope_id,vault_binding,scope_epoch,
      policy_revision,read_revoked,pause_requested,runtime_epoch,owner_task_id,conversation_id,
      pi_task_id,receipt,intent_hash,request_json,request_hash,status,reason,NULL AS report_json,created_at,updated_at
    FROM research_tasks WHERE ${partition} AND read_revoked=0 ${seek}
    ORDER BY created_at DESC,task_id ASC,revision DESC LIMIT ?`)
    .all(...ownerArgs(owner), ...cursor, limit).map(decodeTask);
}
export function pendingResearchTasks(db: DatabaseSync, runtimeEpoch: string) {
  return db.prepare(`SELECT * FROM research_tasks WHERE runtime_epoch=? AND status IN ('queued','running','paused')
    ORDER BY created_at,task_id`).all(runtimeEpoch).map(decodeTask);
}

function currentScope(db: DatabaseSync, owner: VaultOwner, runtimeEpoch: string) {
  if (!hasActiveScopeAccess(db, owner.scopeId, owner.principalId)) return null;
  const row = db.prepare(`SELECT s.scope_epoch FROM scopes s JOIN vault_policy v ON v.scope_id=s.scope_id
    WHERE v.principal_id=? AND v.scope_id=? AND v.binding=?
    AND EXISTS(SELECT 1 FROM runtime_epochs WHERE runtime_epoch=? AND status='ACTIVE')`)
    .get(...ownerArgs(owner), runtimeEpoch);
  return row ? Number(row.scope_epoch) : null;
}

function readable(db: DatabaseSync, task: ResearchTask) {
  return !task.readRevoked && currentScope(db, task, task.runtimeEpoch) === task.scopeEpoch;
}
export function researchCanRead(db: DatabaseSync, key: ResearchKey) {
  const task = getResearchTask(db, key);
  return Boolean(task && readable(db, task));
}

function permitted(db: DatabaseSync, task: ResearchTask) {
  return readable(db, task) && vaultPolicyRevision(db, task) === task.policyRevision &&
    db.prepare("SELECT blocked FROM vault_recovery WHERE id=1").get()?.blocked === 0 &&
    (task.conversationId === null || hasConversationAccess(db, { ...task, conversationId: task.conversationId }));
}
export function researchCanRun(db: DatabaseSync, key: ResearchKey) {
  const task = getResearchTask(db, key);
  return Boolean(task && permitted(db, task));
}

function checkTime(deadline: number, now: number) {
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(deadline) || now >= deadline) throw new Error("research_deadline");
}
function checkActive(db: DatabaseSync, task: ResearchTask, now: number) {
  if (!active(task.status)) stale();
  if (!permitted(db, task)) blocked();
  checkTime(task.request.deadlineAt, now);
}

type Creation = VaultOwner & {
  runtimeEpoch: string; request: ResearchRequest; now: number; receipt: string; intentHash: string;
  parent?: ResearchKey; snapshots?: ResearchSnapshot[];
};
export function createResearchTask(db: DatabaseSync, input: Creation): ResearchTask {
  return withImmediateTx(db, () => {
    const { runtimeEpoch, request, parent, receipt, intentHash, now } = input;
    const scopeEpoch = currentScope(db, input, runtimeEpoch);
    if (!scopeEpoch || !receipt || !digest(intentHash)) return blocked();
    const prior = getResearchReceipt(db, input, receipt);
    if (prior) {
      if (prior.intentHash !== intentHash) throw new Error("research_receipt_conflict");
      if (!readable(db, prior)) blocked();
      return prior;
    }
    checkTime(request.deadlineAt, now);
    if (request.deadlineAt - now > 3_600_000 || !request.question.trim() ||
        !Number.isSafeInteger(request.maxTools) || request.maxTools < 0 || request.maxTools > 12 ||
        !Number.isSafeInteger(request.maxModels) || request.maxModels < 1 || request.maxModels > 16 ||
        !Number.isSafeInteger(request.maxCostMu) || request.maxCostMu < 1 ||
        !request.tools.every(tool => ["search", "locate", "web"].includes(tool)) ||
        !["worker", "router"].includes(request.target.slotName)) blocked();
    if (parent) {
      const predecessor = requireTask(db, parent);
      if (predecessor.principalId !== input.principalId || predecessor.scopeId !== input.scopeId ||
          predecessor.vaultBinding !== input.vaultBinding || !readable(db, predecessor)) blocked();
      if (active(predecessor.status) || db.prepare("SELECT 1 FROM research_tasks WHERE task_id=? AND revision>?")
          .get(...keyArgs(parent))) stale();
    }
    const key = { taskId: parent?.taskId ?? randomUUID(), revision: (parent?.revision ?? 0) + 1 };
    const raw = canonicalJson(JSON.parse(JSON.stringify(request)));
    db.prepare(`INSERT INTO research_tasks(task_id,revision,principal_id,scope_id,vault_binding,scope_epoch,
      policy_revision,runtime_epoch,owner_task_id,receipt,intent_hash,request_json,request_hash,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,?)`).run(...keyArgs(key), ...ownerArgs(input), scopeEpoch,
      vaultPolicyRevision(db, input), runtimeEpoch, "research:" + randomUUID(), receipt, intentHash, raw, sha256Hex(raw), now, now);
    const task = requireTask(db, key);
    for (const snapshot of input.snapshots ?? []) freezeSnapshot(db, task, snapshot);
    return task;
  });
}

export function attachResearchConversation(db: DatabaseSync, key: ResearchKey, conversationId: string, now: number) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    checkActive(db, task, now);
    if (!hasConversationAccess(db, { ...task, conversationId })) blocked();
    if (task.conversationId !== null && task.conversationId !== conversationId) stale();
    db.prepare(`UPDATE research_tasks SET conversation_id=?,updated_at=? WHERE ${taskKey} AND conversation_id IS NULL`)
      .run(conversationId, now, ...keyArgs(key));
    return requireTask(db, key);
  });
}

export function bindResearchTask(db: DatabaseSync, key: ResearchKey,
  input: { conversationId: string; piTaskId: number; now: number; replacePiTaskId?: number }) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    checkActive(db, task, input.now);
    if (!Number.isSafeInteger(input.piTaskId) || input.piTaskId <= 0 ||
        !hasConversationAccess(db, { ...task, conversationId: input.conversationId })) blocked();
    if (task.conversationId !== null && task.conversationId !== input.conversationId) stale();
    if (task.piTaskId === input.piTaskId) return task;
    // The adapter must verify the previous execution is terminal before a replacement.
    if (task.piTaskId !== null && task.piTaskId !== input.replacePiTaskId) stale();
    db.prepare(`UPDATE research_tasks SET pi_task_id=?,conversation_id=?,updated_at=? WHERE ${taskKey}`)
      .run(input.piTaskId, input.conversationId, input.now, ...keyArgs(key));
    return requireTask(db, key);
  });
}

export function startResearchTask(db: DatabaseSync, key: ResearchKey, now: number) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    checkActive(db, task, now);
    if (task.status === "running") return task;
    db.prepare(`UPDATE research_tasks SET status='running',pause_requested=0,reason=NULL,updated_at=? WHERE ${taskKey}`)
      .run(now, ...keyArgs(key));
    return requireTask(db, key);
  });
}

export function requestResearchPause(db: DatabaseSync, key: ResearchKey, now: number) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    checkActive(db, task, now);
    if (task.status === "paused" || task.pauseRequested) return task;
    if (task.status !== "running") stale();
    db.prepare(`UPDATE research_tasks SET pause_requested=1,updated_at=? WHERE ${taskKey}`)
      .run(now, ...keyArgs(key));
    return requireTask(db, key);
  });
}

export function pauseResearchTask(db: DatabaseSync, key: ResearchKey, reason: string, now: number) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    checkActive(db, task, now);
    if (task.status === "paused") return task;
    const steps = researchSteps(db, key);
    if (task.status !== "running" || !task.piTaskId || !steps.length ||
        steps.some(s => s.status === "started" || s.status === "unknown") || researchUsage(db, key).unresolved.length) stale();
    db.prepare(`UPDATE research_tasks SET status='paused',pause_requested=0,reason=?,updated_at=? WHERE ${taskKey}`)
      .run(reason, now, ...keyArgs(key));
    return requireTask(db, key);
  });
}

export function finishResearchTask(db: DatabaseSync, key: ResearchKey,
  input: { status: ResearchTerminal; reason: string; report?: unknown; now: number }) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    if (!active(task.status)) return task;
    if (active(input.status)) stale();
    if (input.status === "completed") {
      checkActive(db, task, input.now);
      if (task.status !== "running" || input.report == null ||
          researchSteps(db, key).some(s => s.status === "started" || s.status === "unknown") ||
          researchUsage(db, key).unresolved.length) stale();
    }
    // A cancellation or deadline racing a provider must not erase its hold,
    // or allow a late callback to make the output visible again.
    db.prepare(`UPDATE research_steps SET status='unknown',updated_at=? WHERE ${taskKey} AND status='started'`)
      .run(input.now, ...keyArgs(key));
    const report = (input.status === "completed" || input.status === "partial") && readable(db, task)
      ? JSON.stringify(input.report ?? null) : null;
    db.prepare(`UPDATE research_tasks SET status=?,pause_requested=0,reason=?,report_json=?,updated_at=? WHERE ${taskKey}`)
      .run(input.status, input.reason, report, input.now, ...keyArgs(key));
    return requireTask(db, key);
  });
}

function decodeStep(row: Row): ResearchStep {
  return {
    step: Number(row.step), kind: row.kind as ResearchStep["kind"], action: String(row.action), inputHash: String(row.input_hash),
    status: row.status as ResearchStep["status"], result: row.result_json === null ? null : JSON.parse(String(row.result_json)),
    requestId: row.request_id as string | null, createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  };
}

export function researchSteps(db: DatabaseSync, key: ResearchKey) {
  return db.prepare(`SELECT * FROM research_steps WHERE ${taskKey} ORDER BY step`).all(...keyArgs(key)).map(decodeStep);
}

// A late trusted bill keeps the original CHARGED_BOUND ledger state. Its
// audit event, not a difference in price, distinguishes a reconciled charge.
const billingFields = `b.state,b.upper_mu,b.actual_mu,
  EXISTS(SELECT 1 FROM audit_events a WHERE a.entity_type='budget_reservation'
    AND a.entity_id=s.request_id AND a.event_type='budget_bill_corrected') corrected`;

export function researchBilling(db: DatabaseSync, requestId: string) {
  const row = db.prepare(`SELECT ${billingFields}
    FROM research_steps s JOIN budget_reservations b ON b.request_id=s.request_id
    WHERE s.request_id=?`).get(requestId);
  return row ? { state: String(row.state), upperMu: Number(row.upper_mu),
    actualMu: row.actual_mu === null ? null : Number(row.actual_mu), corrected: row.corrected === 1 } : null;
}

// Attempts are rows, not successes. Each physical call links to exactly one
// original reservation. Never reprice or reset a hold when resuming a job.
export function researchUsage(db: DatabaseSync, key: ResearchKey): ResearchUsage {
  const { request } = requireTask(db, key);
  const usage: ResearchUsage = { tools: 0, models: 0, settledMu: 0, heldMu: 0, conservativeMu: 0,
    remainingMu: request.maxCostMu, unresolved: [] };
  const rows = db.prepare(`SELECT s.kind,s.request_id,${billingFields}
    FROM research_steps s LEFT JOIN budget_reservations b ON b.request_id=s.request_id
    WHERE s.task_id=? AND s.revision=? ORDER BY s.step`).all(...keyArgs(key));
  for (const r of rows) {
    if (r.kind === "tool") usage.tools++;
    if (r.kind === "model") usage.models++;
    if (r.request_id === null || r.state === "RELEASED") continue;
    if (r.state === "HELD") {
      usage.heldMu += Number(r.upper_mu);
      usage.unresolved.push(String(r.request_id));
    } else if (r.state === "CHARGED_BOUND" && !r.corrected) {
      usage.conservativeMu += Number(r.upper_mu);
      usage.unresolved.push(String(r.request_id));
    } else if ((r.state === "SETTLED" || r.state === "CHARGED_BOUND") && r.actual_mu !== null) {
      usage.settledMu += Number(r.actual_mu);
    } else stale();
  }
  usage.remainingMu = Math.max(0, request.maxCostMu - usage.heldMu - usage.conservativeMu - usage.settledMu);
  return usage;
}

type Start = Pick<ResearchStep, "step" | "kind" | "action" | "inputHash"> & { now: number };
export function beginResearchStep(db: DatabaseSync, key: ResearchKey, input: Start) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    checkActive(db, task, input.now);
    if (task.status !== "running" || !digest(input.inputHash)) stale();
    const steps = researchSteps(db, key);
    const existing = steps[input.step - 1];
    if (existing) {
      if (existing.inputHash !== input.inputHash || existing.kind !== input.kind || existing.action !== input.action) stale();
      return { reused: true, step: existing };
    }
    if (input.step !== steps.length + 1 || steps.some(s => s.status === "started" || s.status === "unknown")) stale();
    const usage = researchUsage(db, key);
    if (usage.unresolved.length) throw new Error("research_unresolved");
    if (input.kind === "tool") {
      if (!task.request.tools.some(tool => tool === input.action)) blocked();
      if (usage.tools >= task.request.maxTools) throw new Error("research_tool_limit");
    }
    if (input.kind === "model") {
      if (usage.models >= task.request.maxModels) throw new Error("research_model_limit");
      if (usage.remainingMu === 0) throw new Error("research_cost_limit");
    }
    db.prepare(`INSERT INTO research_steps(task_id,revision,step,kind,action,input_hash,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,'started',?,?)`).run(...keyArgs(key), input.step, input.kind, input.action, input.inputHash, input.now, input.now);
    db.prepare(`UPDATE research_tasks SET updated_at=? WHERE ${taskKey}`).run(input.now, ...keyArgs(key));
    return { reused: false, step: researchSteps(db, key).at(-1)! };
  });
}

type Finish = {
  step: number; inputHash: string; status: Exclude<ResearchStep["status"], "started">;
  result?: unknown; snapshot?: ResearchSnapshot; now: number;
};
export function finishResearchStep(db: DatabaseSync, key: ResearchKey, input: Finish) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    const existing = researchSteps(db, key)[input.step - 1] ?? stale();
    if (existing.inputHash !== input.inputHash) stale();
    if (existing.status !== "started") return existing;
    if (task.status !== "running") stale();
    if (input.status === "succeeded") {
      checkActive(db, task, input.now);
      if (existing.kind === "model" && (!existing.requestId || db.prepare(
        "SELECT state FROM budget_reservations WHERE request_id=?").get(existing.requestId)?.state !== "SETTLED")) {
        throw new Error("research_unresolved");
      }
      if (input.snapshot) freezeSnapshot(db, task, input.snapshot);
    } else if (input.snapshot) stale();
    const result = input.result !== undefined && input.status !== "unknown" && permitted(db, task)
      ? JSON.stringify(input.result) : null;
    db.prepare(`UPDATE research_steps SET status=?,result_json=?,updated_at=?
      WHERE ${taskKey} AND step=? AND status='started'`).run(input.status, result, input.now, ...keyArgs(key), input.step);
    db.prepare(`UPDATE research_tasks SET updated_at=? WHERE ${taskKey}`).run(input.now, ...keyArgs(key));
    return researchSteps(db, key)[input.step - 1]!;
  });
}

function decodeSnapshot(row: Row): ResearchSnapshot {
  const meta = JSON.parse(String(row.metadata_json)) as Omit<ResearchSnapshot, "content">;
  if (!(row.content instanceof Uint8Array) || sha256BytesHex(row.content) !== row.content_sha256) return stale();
  const bytes = Buffer.from(row.content);
  const content = bytes.toString("utf8");
  if (!bytes.equals(Buffer.from(content, "utf8")) || meta.versionId !== row.version_id || meta.sourceId !== row.source_id ||
      meta.contentSha256 !== row.content_sha256 ||
      meta.source.versionId !== meta.versionId || meta.source.sourceId !== meta.sourceId ||
      meta.source.contentSha256 !== meta.contentSha256) stale();
  return { ...meta, content };
}

function freezeSnapshot(db: DatabaseSync, task: ResearchTask, snapshot: ResearchSnapshot) {
  const { content, ...metadata } = snapshot;
  const { versionId, sourceId, source, contentSha256, basis } = snapshot;
  const bytes = Buffer.from(content, "utf8");
  if (!sourceId || !versionId || bytes.toString("utf8") !== content || sha256BytesHex(bytes) !== contentSha256 ||
      versionId !== source.versionId || sourceId !== source.sourceId || contentSha256 !== source.contentSha256 ||
      basis !== (source.kind === "wiki" ? "wiki_file" : "archived_body") ||
      !Number.isSafeInteger(snapshot.capturedAt) || snapshot.capturedAt < 0) stale();
  if (source.kind === "web") {
    if (!task.request.urls.includes(source.id) || !task.request.tools.includes("web")) blocked();
  } else if (!task.request.materials.some(m =>
    canonicalJson(m) === canonicalJson(JSON.parse(JSON.stringify(source))))) blocked();
  const raw = canonicalJson(JSON.parse(JSON.stringify(metadata)));
  const prior = db.prepare(`SELECT * FROM research_snapshots WHERE ${taskKey} AND version_id=?`)
    .get(...keyArgs(task), versionId);
  if (prior) {
    if (raw !== prior.metadata_json) stale();
    return decodeSnapshot(prior);
  }
  db.prepare(`INSERT INTO research_snapshots(task_id,revision,version_id,source_id,content_sha256,content,format,metadata_json)
    VALUES(?,?,?,?,?,?,'utf-8',?)`).run(...keyArgs(task), versionId, sourceId, contentSha256, bytes, raw);
  return snapshot;
}

export function saveResearchSnapshot(db: DatabaseSync, key: ResearchKey, snapshot: ResearchSnapshot) {
  return withImmediateTx(db, () => {
    const task = requireTask(db, key);
    if (!active(task.status) || !permitted(db, task)) blocked();
    return freezeSnapshot(db, task, snapshot);
  });
}
export function researchSnapshots(db: DatabaseSync, key: ResearchKey) {
  if (!researchCanRead(db, key)) return [];
  return db.prepare(`SELECT * FROM research_snapshots WHERE ${taskKey} ORDER BY version_id`)
    .all(...keyArgs(key)).map(decodeSnapshot);
}
export function researchSnapshot(db: DatabaseSync, key: ResearchKey, versionId: string): ResearchSnapshot | null {
  if (!researchCanRead(db, key)) return null;
  const row = db.prepare(`SELECT * FROM research_snapshots WHERE ${taskKey} AND version_id=?`)
    .get(...keyArgs(key), versionId);
  return row ? decodeSnapshot(row) : null;
}
