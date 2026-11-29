import type { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import {
  CompactionTask, ToolTask, defineDoc, defineExtension, defineTool, hook,
  type Conversation, type ConversationId, type Cursor, type EntryId, type Harness, type Storage,
} from "@earendil-works/pi-durable";
import { hasConversationAccess } from "../governance/access.ts";
import { hasProductionConversation } from "../governance/conversation-authority.ts";
import { canonicalJson, mintId, sha256Hex } from "../governance/canonical.ts";
import { withImmediateTx, writeAuditEvent } from "../governance/db.ts";
import { checkConversationModelDisclosure, listConversationSources } from "../governance/policy.ts";
import { isLoopbackHost } from "../governance/credentials.ts";
import type { ModelSlotConfig, ResolvedBudgetOwner } from "./models.ts";

export const ShadowMetaDoc = defineDoc({
  kind: "aegis.shadow-meta", version: 1, scope: "conversation", history: "latest", fork: "initial",
  initial: () => ({ identity: "" }),
  checkpointWhen: () => true,
});

type ShadowState = "PREPARED" | "BOUND" | "RUNNING" | "COMPLETED" | "FAILED" | "QUARANTINED" | "ABORTED";
interface ShadowRow {
  shadow_run_id: string;
  runtime_epoch: string;
  shadow_conversation_id: string | null;
  parent_conversation_id: string;
  fork_entry_id: number;
  principal_id: string;
  scope_id: string;
  candidate_sha256: string;
  source_snapshot_ref: string;
  fixture_sha256: string;
  budget_owner_task_id: string;
  input_request_id: string;
  state: ShadowState;
}
const replayToolNames = ["workspace_read_file", "workspace_list_files", "mail_list_recent"] as const;
export type ShadowRecording = {
  steps: readonly { tool: typeof replayToolNames[number]; request: Record<string, string | number>; result: "available" | "empty" }[];
};
export type ShadowCheckpoint = (phase: "after_fork" | "after_bind" | "before_receipt", runId: string) => void | Promise<void>;

function identity(row: ShadowRow): string {
  const { shadow_conversation_id, state, ...prepared } = row;
  return canonicalJson(prepared);
}

function syntheticSlot(slot: ModelSlotConfig): boolean {
  return slot.pool === "shadow" && slot.slotName === "router" && slot.provider === "fake-local" &&
    slot.outboundAuthorized === true && isLoopbackHost(new URL(slot.baseUrl).hostname);
}

export class ShadowReplay {
  readonly #db: DatabaseSync;
  readonly #epoch: () => string;
  readonly #now: () => number;
  readonly #markers = new Map<string, string>();
  readonly #fixtures = new Map<string, ShadowRecording>();
  readonly slot: ModelSlotConfig | undefined;

  constructor(db: DatabaseSync, epoch: () => string, now: () => number, slots: ModelSlotConfig[]) {
    this.#db = db;
    this.#epoch = epoch;
    this.#now = now;
    this.slot = slots.find(syntheticSlot);
  }

  #rowsForConversation(conversationId: string): ShadowRow[] {
    return this.#db.prepare("SELECT * FROM shadow_runs WHERE shadow_conversation_id = ?")
      .all(conversationId) as unknown as ShadowRow[];
  }

  #row(runId: string): ShadowRow {
    return this.#db.prepare("SELECT * FROM shadow_runs WHERE shadow_run_id = ?").get(runId) as unknown as ShadowRow;
  }

  #mark(conversationId: string): void {
    writeAuditEvent(this.#db, {
      entityType: "shadow_identity", entityId: conversationId, eventKey: conversationId,
      eventType: "shadow_production_excluded", occurredAt: this.#now(),
    });
  }

  #sourceSnapshot(row: ShadowRow): string {
    const scope = this.#db.prepare("SELECT scope_epoch FROM scopes WHERE scope_id = ?").get(row.scope_id);
    const sources = listConversationSources(this.#db, row.runtime_epoch, row.parent_conversation_id)
      .map((source) => source.record_id).sort();
    return canonicalJson({ scopeEpoch: scope?.scope_epoch ?? null, sources: sha256Hex(canonicalJson(sources)) });
  }

  canReviewSource(source: { runtimeEpoch: string; conversationId: string; principalId: string; scopeId: string }): boolean {
    return source.runtimeEpoch === this.#epoch() && hasProductionConversation(this.#db, source) && this.#disclosureAllowed(source);
  }

  #disclosureAllowed(source: { runtimeEpoch: string; conversationId: string; principalId: string; scopeId: string }): boolean {
    const slot = this.slot;
    return Boolean(slot && checkConversationModelDisclosure(this.#db, {
      ...source, provider: slot.provider,
      modelId: slot.modelId, baseUrl: slot.baseUrl, slotName: slot.slotName, now: this.#now(),
    }).ok);
  }

  #authorized(row: ShadowRow, conversationId: string): boolean {
    const source = { runtimeEpoch: row.runtime_epoch, principalId: row.principal_id, scopeId: row.scope_id };
    return row.source_snapshot_ref === this.#sourceSnapshot(row) &&
      this.canReviewSource({ ...source, conversationId: row.parent_conversation_id }) &&
      (conversationId === row.parent_conversation_id || this.#disclosureAllowed({ ...source, conversationId }));
  }

  #bound(row: ShadowRow, conversationId: string): boolean {
    const rows = this.#rowsForConversation(conversationId);
    const binding = this.#db.prepare(`
      SELECT 1 FROM budget_pool_bindings WHERE runtime_epoch = ? AND owner_task_id = ?
        AND principal_id = ? AND scope_id = ? AND pool = 'shadow'
    `).get(row.runtime_epoch, row.budget_owner_task_id, row.principal_id, row.scope_id);
    return rows.length === 1 && rows[0]?.shadow_run_id === row.shadow_run_id &&
      this.#markers.get(conversationId) === identity(row) && Boolean(binding) &&
      hasConversationAccess(this.#db, {
        runtimeEpoch: row.runtime_epoch, conversationId, principalId: row.principal_id, scopeId: row.scope_id,
      }) && this.#authorized(row, conversationId);
  }

  running(conversationId: string): ShadowRow | undefined {
    const [row] = this.#rowsForConversation(conversationId);
    if (row?.state === "RUNNING" && this.#fixtures.has(conversationId) && this.#bound(row, conversationId)) return row;
  }

  modelOwner(conversationId: string, taskName: string): ResolvedBudgetOwner | null {
    const row = taskName === "pi.generation" ? this.running(conversationId) : undefined;
    return row ? { conversationId, ownerTaskId: row.budget_owner_task_id, purpose: "router" } : null;
  }

  #tools = replayToolNames.map((name) => defineTool({
    name, description: "Replay a synthetic recording for this exact request.",
    parameters: { type: "object", additionalProperties: true },
    callers: ["model"], replay: "safe",
    execute: async (args, api) => {
      const id = String(api.conversationId);
      const step = this.running(id) && this.#fixtures.get(id)?.steps.find(
        (entry) => entry.tool === name && canonicalJson(entry.request) === canonicalJson(args),
      );
      return {
        isError: !step,
        output: [{ type: "text", text: step ? "synthetic_fixture_" + step.result : "shadow_unverified_input" }],
      };
    },
  }));

  readonly extension = defineExtension({
    name: "aegis-shadow-replay", tools: this.#tools,
    hooks: [
      hook(ToolTask, {
        beforeTool: (call, api) => {
          if (call.parent || !this.running(String(api.conversationId)) || !replayToolNames.some((name) => name === call.name)) {
            return { block: "shadow_tool_denied" };
          }
          return undefined;
        },
      }),
      hook(CompactionTask, { beforeCompact: () => ({ decline: true }) }),
    ],
  });

  review(input: { runId: string; principalId: string; scopeId: string; candidateSha256: string }) {
    const row = this.#row(input.runId);
    if (!row || row.principal_id !== input.principalId || row.scope_id !== input.scopeId ||
        row.candidate_sha256 !== input.candidateSha256 || !this.#authorized(row, row.parent_conversation_id)) return null;
    const base = { runId: row.shadow_run_id, state: row.state, comparison: null };
    if (!["COMPLETED", "FAILED"].includes(row.state)) return base;
    if (!row.shadow_conversation_id || !this.#bound(row, row.shadow_conversation_id)) return { ...base, state: "QUARANTINED" as const };
    const receipt = this.#db.prepare(`
      SELECT details_json FROM audit_events WHERE entity_type = 'shadow_run' AND entity_id = ? AND event_key = 'receipt'
    `).get(input.runId);
    if (typeof receipt?.details_json !== "string") return { ...base, state: "QUARANTINED" as const };
    const comparison = JSON.parse(receipt.details_json) as {
      passed: boolean; expected: number; calls: number; success: number; failed: number;
    };
    return { ...base, comparison };
  }

  async reconcile(storage: Storage, harness: Harness): Promise<void> {
    const records = new Map<string, { conversationId: ConversationId; at: EntryId } | undefined>();
    let cursor: Cursor | undefined;
    do {
      const page = await storage.scanConversations({}, 100, cursor, context);
      for (const record of page.items) {
        const doc = await harness.snapshot(ShadowMetaDoc, record.id, context);
        if (!doc) continue;
        const id = String(record.id);
        this.#markers.set(id, doc.identity);
        records.set(id, record.owner ? undefined : record.parent);
      }
      cursor = page.next;
    } while (cursor);
    const markerCounts = new Map<string, number>();
    for (const marker of this.#markers.values()) markerCounts.set(marker, (markerCounts.get(marker) ?? 0) + 1);
    withImmediateTx(this.#db, () => {
      for (const id of this.#markers.keys()) this.#mark(id);
      const rows = this.#db.prepare("SELECT * FROM shadow_runs").all() as unknown as ShadowRow[];
      for (const row of rows) {
        const id = row.shadow_conversation_id;
        if (id) this.#mark(id);
        const parent = id ? records.get(id) : undefined;
        const unique = markerCounts.get(identity(row)) === 1;
        const matched = id && unique && parent && String(parent.conversationId) === row.parent_conversation_id &&
          Number(parent.at) === row.fork_entry_id && this.#bound(row, id);
        // An interrupted run requires review. Its local recording is unavailable after restart.
        if (!matched || row.state === "PREPARED" || row.state === "BOUND" || row.state === "RUNNING") {
          this.#db.prepare("UPDATE shadow_runs SET state = 'QUARANTINED' WHERE shadow_run_id = ?").run(row.shadow_run_id);
        }
      }
    });
  }

  async start(harness: Harness, input: {
    principalId: string; scopeId: string; parentConversationId: string; forkEntryId: number;
    candidateSha256: string; instructions: string; recording: ShadowRecording;
  }, checkpoint?: ShadowCheckpoint) {
    const slot = this.slot;
    const runtimeEpoch = this.#epoch();
    if (!slot) throw new Error("shadow_model_unavailable");
    if (!hasProductionConversation(this.#db, { ...input, runtimeEpoch, conversationId: input.parentConversationId })) {
      throw new Error("shadow_forbidden");
    }
    if (!/^[a-f0-9]{64}$/.test(input.candidateSha256) || !Number.isSafeInteger(input.forkEntryId) ||
        input.forkEntryId < 1 || input.recording.steps.length > 20 || input.instructions.length > 16_000 ||
        input.recording.steps.some((step) => !replayToolNames.includes(step.tool) ||
          !["available", "empty"].includes(step.result) || canonicalJson(step.request).length > 512)) {
      throw new Error("shadow_invalid_input");
    }
    const recording = structuredClone(input.recording);
    const parent = await harness.conversation(Number(input.parentConversationId) as ConversationId, context);
    if (!parent) throw new Error("shadow_parent_missing");
    const runId = mintId("shadow");
    const row: ShadowRow = {
      shadow_run_id: runId, runtime_epoch: runtimeEpoch, shadow_conversation_id: null,
      parent_conversation_id: input.parentConversationId, fork_entry_id: input.forkEntryId,
      principal_id: input.principalId, scope_id: input.scopeId, candidate_sha256: input.candidateSha256,
      source_snapshot_ref: "", fixture_sha256: sha256Hex(canonicalJson(recording)),
      budget_owner_task_id: "shadow:" + runId, input_request_id: "shadow-input:" + runId, state: "PREPARED",
    };
    row.source_snapshot_ref = this.#sourceSnapshot(row);
    if (!this.#authorized(row, row.parent_conversation_id)) throw new Error("shadow_forbidden");
    this.#db.prepare(`
      INSERT INTO shadow_runs(shadow_run_id,runtime_epoch,parent_conversation_id,fork_entry_id,principal_id,scope_id,
        candidate_sha256,source_snapshot_ref,fixture_sha256,budget_owner_task_id,input_request_id,state)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'PREPARED')
    `).run(runId, runtimeEpoch, row.parent_conversation_id, row.fork_entry_id, row.principal_id, row.scope_id,
      row.candidate_sha256, row.source_snapshot_ref, row.fixture_sha256, row.budget_owner_task_id, row.input_request_id);
    let conversationId: string | undefined;
    try {
      const fork = await parent.fork(input.forkEntryId as EntryId, {
        ownership: { kind: "ownerless" },
        agent: {
          model: { provider: slot.provider, modelId: slot.modelId }, thinkingLevel: "off",
          extensions: [this.extension], tools: this.#tools, modelTools: this.#tools,
          compaction: { enabled: false }, cwd: null, maxTurns: 8,
          instructions: "Perform a synthetic replay using only the available recorded tool inputs. Report missing inputs.",
        },
        init: async (tx, id) => {
          (await tx.doc(ShadowMetaDoc, id)).identity = identity(row);
          // The fork retains lineage; model context starts at the synthetic replay boundary.
          await tx.appendEntry(id, { kind: "aegis.shadow-input-boundary", head: "self" });
        },
      }, context);
      conversationId = String(fork.id);
      const marker = await harness.snapshot(ShadowMetaDoc, fork.id, context);
      if (marker) this.#markers.set(conversationId, marker.identity);
      this.#mark(conversationId);
      await checkpoint?.("after_fork", runId);
      const id = conversationId;
      const agent = await fork.agent(context);
      if (marker?.identity !== identity(row) || agent.extensions.length !== 1 ||
          agent.extensions[0]?.name !== this.extension.name || agent.compaction?.enabled !== false ||
          agent.tools.length !== this.#tools.length || agent.tools.some((tool) => !this.#tools.some((registered) => registered === tool)) ||
          agent.callable.length !== 0 || agent.deferred.length !== 0) throw new Error("shadow_agent_mismatch");
      withImmediateTx(this.#db, () => {
        if (this.#row(runId).state !== "PREPARED" || !this.#authorized(row, id)) throw new Error("shadow_binding_denied");
        this.#db.prepare(`
          INSERT INTO conversation_scopes(runtime_epoch,conversation_id,scope_id,principal_id,created_at) VALUES (?,?,?,?,?)
        `).run(runtimeEpoch, id, row.scope_id, row.principal_id, this.#now());
        this.#db.prepare(`
          INSERT INTO budget_pool_bindings(runtime_epoch,owner_task_id,principal_id,scope_id,pool) VALUES (?,?,?,?,'shadow')
        `).run(runtimeEpoch, row.budget_owner_task_id, row.principal_id, row.scope_id);
        this.#db.prepare(`
          INSERT INTO conversation_sources(record_id,runtime_epoch,conversation_id,principal_id,source_type,
            source_id,version_ref,title,content_digest,metadata_json,parent_source_ids_json,created_at)
          SELECT 'src:' || lower(hex(randomblob(16))), runtime_epoch, ?, principal_id, source_type,
            source_id,version_ref,title,content_digest,metadata_json,
            json_insert(parent_source_ids_json,'$[#]',record_id), ?
          FROM conversation_sources WHERE runtime_epoch = ? AND conversation_id = ?
        `).run(id, this.#now(), runtimeEpoch, row.parent_conversation_id);
        this.#db.prepare("UPDATE shadow_runs SET shadow_conversation_id = ?, state = 'BOUND' WHERE shadow_run_id = ?")
          .run(id, runId);
      });
      await checkpoint?.("after_bind", runId);
      if (!this.#bound(this.#row(runId), id)) throw new Error("shadow_dispatch_denied");
      this.#fixtures.set(id, recording);
      this.#db.prepare("UPDATE shadow_runs SET state = 'RUNNING' WHERE shadow_run_id = ? AND state = 'BOUND'").run(runId);
      const sub = await fork.submit({
        type: "input", requestId: row.input_request_id, whenBusy: "reject",
        content: input.instructions || "Replay the synthetic recording.",
      }, context);
      const result = await sub.wait(context);
      const observed = await this.#observations(fork, fork.id, result.entry);
      await checkpoint?.("before_receipt", runId);
      const passed = result.status === "done" && observed.failed === 0 && recording.steps.length > 0 &&
        canonicalJson(observed.requests) === canonicalJson(recording.steps.map(({ tool, request }) =>
          canonicalJson([tool, request])).sort()) && observed.success === recording.steps.length &&
        this.running(id) !== undefined;
      const { requests, ...comparison } = observed;
      withImmediateTx(this.#db, () => {
        this.#db.prepare("UPDATE shadow_runs SET state = ? WHERE shadow_run_id = ? AND state = 'RUNNING'")
          .run(passed ? "COMPLETED" : "FAILED", runId);
        writeAuditEvent(this.#db, {
          entityType: "shadow_run", entityId: runId, eventKey: "receipt", eventType: "shadow_replay_result",
          occurredAt: this.#now(), details: { passed, expected: recording.steps.length, ...comparison },
        });
      });
      return { runId, conversationId: id, passed, ...comparison };
    } catch (error) {
      this.#db.prepare("UPDATE shadow_runs SET state = 'QUARANTINED' WHERE shadow_run_id = ?").run(runId);
      throw error;
    } finally {
      if (conversationId) this.#fixtures.delete(conversationId);
    }
  }

  async #observations(conversation: Conversation, id: ConversationId, first?: EntryId) {
    const observed = { calls: 0, success: 0, failed: 0, requests: [] as string[] };
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries({ minEntryId: first }, 100, cursor, context);
      for (const entry of page.items) {
        if (entry.conversationId !== id) continue;
        for (const message of entry.model ?? []) {
          if (message.role === "assistant") {
            for (const part of message.content) {
              if (part.type !== "toolCall") continue;
              observed.calls++;
              observed.requests.push(canonicalJson([part.name, part.arguments]));
            }
          }
          if (message.role === "toolResult") {
            if (message.isError) observed.failed++;
            else observed.success++;
          }
        }
      }
      cursor = page.next;
    } while (cursor);
    observed.requests.sort();
    return observed;
  }
}
