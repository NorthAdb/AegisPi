import {taskReview} from "../runtime/foreground/task-review.ts";
import { setTimeout as delay } from "node:timers/promises";
import { pagePresence } from "../runtime/foreground/lease.ts";
import { directConsole } from "./local-request.ts";
import { readTaskFacts } from "../governance/task-facts.ts";
import { directoryPin, managedRecord } from "../governance/managed-directory.ts";
import { writeAuditEvent } from "../governance/db.ts";
import { analysisOnly, restrictToAnalysis, setWorkspacePaused, workspacePaused } from "../governance/conversation-workspace.ts";
import { bodyLimit } from "hono/body-limit";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "../governance/approvals.ts";
import { answerBusinessDecision } from "../governance/decisions.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerConversationWrites(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "projectionHub" | "conversationManagement" | "verifyActiveEpochConversationAccess">) {
  const { config, nowFn, projectionHub, conversationManagement, verifyActiveEpochConversationAccess } = services;

  app.patch("/api/conversations/:id", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, code: "host_not_ready" }, 503);
    const body: unknown = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) return c.json({ ok: false, code: "invalid_metadata" }, 400);
    const { title, archived, runtimeEpoch = config.host.runtimeEpoch, ...unknown } = body as Record<string, unknown>;
    if (Object.keys(unknown).length || (title === undefined && archived === undefined) ||
        typeof runtimeEpoch !== "string" || (title !== undefined && (typeof title !== "string" || !title.trim() ||
          Array.from(title.trim()).length > 80 || /[\u0000-\u001f\u007f]/u.test(title))) ||
        (archived !== undefined && typeof archived !== "boolean")) return c.json({ ok: false, code: "invalid_metadata" }, 400);
    const metadata = config.host.updateConversationDetails({
      runtimeEpoch, principalId: c.get("authSession").principalId, conversationId: c.req.param("id"),
    }, { title: typeof title === "string" ? title.trim().normalize("NFKC") : undefined, archived: archived as boolean | undefined });
    if (!metadata) return c.json({ ok: false, code: "forbidden" }, 403);
    return c.json({ ok: true, title: metadata.title, titleSource: metadata.title_source, archived: metadata.archived_at !== null });
  });

  app.delete("/api/conversations/:id", async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    const target = {
      runtimeEpoch: c.req.query("epoch") ?? config.host.runtimeEpoch, conversationId: c.req.param("id"),
      principalId: c.get("authSession").principalId,
    };
    const result = await config.host.deleteConversation(target);
    if (result.status === 200) projectionHub.invalidateConversation(target, "conversation_deleted");
    return c.json({ ok: result.status === 200, code: result.code }, result.status);
  });

  app.post("/api/conversations", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    if (config.host.config.modelSlots.length === 0) return c.json({ error: "model_setup_required" }, 409);
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as {
      slotName?: "router" | "worker";
      scopeId?: string;
      title?: unknown;
      firstChatKey?: unknown;
      runtimeEpoch?: unknown;
    };
    const title = body.title;
    if (title !== undefined && (typeof title !== "string" || !title.trim() || Array.from(title).length > 80 ||
        /[\u0000-\u001f\u007f]/u.test(title))) return c.json({ error: "invalid_metadata" }, 400);
    if (body.scopeId) {
      const scopeRow = config.host.govDb
        .prepare("SELECT * FROM scopes WHERE scope_id = ?")
        .get(body.scopeId) as ScopeRow | undefined;
      if (!scopeRow || !isPrincipalAuthorizedForScope(scopeRow, session.principalId)) {
        return c.json({ error: "forbidden_scope" }, 403);
      }
    }
    // Reserve the empty-state creation before crossing into Pi. If interrupted
    // between the two commits, require inspection instead of creating twice.
    const epoch = config.host.runtimeEpoch;
    const receipt = { entityType: "first_chat", entityId: JSON.stringify([epoch, session.principalId, body.firstChatKey]) };
    if (body.firstChatKey !== undefined) {
      if (typeof body.firstChatKey !== "string" || !/^ui2-[a-f0-9-]{36}$/.test(body.firstChatKey) ||
          body.runtimeEpoch !== epoch || body.slotName !== "router" || body.scopeId !== undefined || title !== undefined)
        return c.json({ error: "invalid_first_chat" }, 400);
      if (!writeAuditEvent(config.host.govDb, { ...receipt, eventKey: "begin", eventType: "first_chat_started", occurredAt: nowFn() })) {
        const id = config.host.govDb.prepare(`SELECT evidence_ref FROM audit_events
          WHERE entity_type=? AND entity_id=? AND event_key='created'`).get(receipt.entityType, receipt.entityId)?.evidence_ref;
        if (typeof id !== "string") return c.json({ error: "creation_unconfirmed" }, 409);
        if (!verifyActiveEpochConversationAccess(id, session.principalId)) return c.json({ error: "forbidden" }, 403);
        return c.json({ ok: true, conversationId: id, runtimeEpoch: epoch,
          budgetTaskId: config.host.getConversationBudgetTaskId(id, epoch) });
      }
    }
    const conv = await config.host.createManagedConversation({
      principalId: session.principalId,
      slotName: body.slotName,
      scopeId: body.scopeId,
    });
    if (body.firstChatKey !== undefined) {
      if (config.host.runtimeEpoch !== epoch) return c.json({ error: "creation_unconfirmed" }, 409);
      writeAuditEvent(config.host.govDb, { ...receipt, eventKey: "created", eventType: "first_chat_created",
        occurredAt: nowFn(), evidenceRef: String(conv.id) });
    }
    if (conversationManagement && typeof title === "string") {
      config.host.updateConversationDetails({ conversationId: String(conv.id), principalId: session.principalId,
        runtimeEpoch: config.host.runtimeEpoch }, { title: title.trim() });
    }
    const budgetTaskId = config.host.getConversationBudgetTaskId(String(conv.id), config.host.runtimeEpoch);
    return c.json({
      ok: true,
      conversationId: String(conv.id),
      runtimeEpoch: config.host.runtimeEpoch,
      budgetTaskId,
    });
  });

  // Keys are never carried in a URL. This is deliberately separate from
  // admission/reconciliation, both of which can change durable state.
  app.post("/api/conversations/:id/facts",bodyLimit({maxSize:2048}),async c=>{
    c.header("cache-control","no-store");
    const body=await c.req.json().catch(()=>null);
    const principalId=c.get("authSession").principalId;
    const conversationId=c.req.param("id");
    const {govDb:db,runtimeEpoch}=config.host;
    if (!body || typeof body.chatKey!=="string" || !body.chatKey.trim() ||
        (body.files!==undefined && body.files!==true) || Object.keys(body).some(key=>!["runtimeEpoch","chatKey","files"].includes(key))) return c.json({ok:false},400);
    if (runtimeEpoch!==body.runtimeEpoch) return c.json({ok:false},403);
    try {
      if (!verifyActiveEpochConversationAccess(conversationId,principalId)) return c.json({ok:false},403);
      const scope=db.prepare("SELECT scope_id FROM conversation_scopes WHERE principal_id=? AND runtime_epoch=? AND conversation_id=?")
        .get(principalId,runtimeEpoch,conversationId);
      if (!scope) return c.json({ok:false},403);
      const facts=readTaskFacts(db,{principalId,runtimeEpoch,conversationId,scopeId:String(scope.scope_id)},body.chatKey.trim());
      if (!facts) return c.json({ok:false},403);
      const files=body.files===true && facts.run && facts.run.inputs===1 && directConsole(config,c.env,c.req.raw) &&
        principalId===(config.host.config.defaultPrincipalId ?? "owner") ?
        taskReview(db,{runtimeEpoch,conversationId,principalId,scopeId:String(scope.scope_id)},
          [...config.host.config.vault.registeredSecretMarkersForAudit(),...(config.host.config.consoleCredentials?.values() ?? [])],body.chatKey.trim()) : undefined;
      return c.json({ok:true,runtimeEpoch,conversationId,...facts,files});
    } catch { return c.json({ok:false,code:"facts_unavailable"},503); }
  });

  app.post("/api/conversations/:id/presence",bodyLimit({maxSize:2048}),async c=>{
    c.header("cache-control","no-store");
    const session=c.get("authSession");
    const {govDb:db,runtimeEpoch}=config.host;
    const {principalId,tokenDigest}=session;
    const conversationId=c.req.param("id");
    const body=await c.req.json().catch(()=>null);
    if (!directConsole(config,c.env,c.req.raw) || body?.runtimeEpoch!==runtimeEpoch ||
        typeof body.proof!=="string" || typeof body.chatKey!=="string" ||
        !verifyActiveEpochConversationAccess(conversationId,principalId)) return c.json({ok:false},403);
    const scope=db.prepare("SELECT scope_id FROM conversation_scopes WHERE principal_id=? AND runtime_epoch=? AND conversation_id=?")
      .get(principalId,runtimeEpoch,conversationId);
    if (!scope) return c.json({ok:false},403);
    const pulse=pagePresence(db,{principalId,runtimeEpoch,conversationId,scopeId:String(scope.scope_id)},
      tokenDigest,body.chatKey,body.proof,body.answer,body.close===true);
    if (!pulse) return c.json({ok:false});
    const {signal}=c.req.raw;
    try {
      // Wait on the host so a throttled hidden document needs no local timer.
      await delay(2500,undefined,{signal});
      const challenge=pulse.next();
      if (!challenge) return c.json({ok:false});
      return c.json({ok:true,challenge});
    } catch {
      pulse.stop();
      return c.json({ok:false});
    }
  });

  // V04: Idempotent cross-DB chat admission requiring explicit runtimeEpoch and chatKey
  app.post("/api/conversations/:id/chat", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    const body = (await c.req.json().catch(() => ({}))) as {
      content?: string;
      chatKey?: string;
      runtimeEpoch?: string;
      whenBusy?: "followUp" | "steer";
      targetDecisionId?: string;
      selectedOption?: string | null;
      expectedVersion?: number;
      attachmentIds?: unknown;
      managedFile?: unknown;
      authorizeAttachments?: unknown;
      attachmentDestination?: unknown;
    };
    // §3.2.2: Targeted chat answer explicitly identifying a pending decision card
    if (typeof body.targetDecisionId === "string" && body.targetDecisionId.trim().length > 0) {
      if (body.attachmentIds !== undefined) return c.json({ error: "invalid_attachment_selection" }, 400);
      if (body.runtimeEpoch !== config.host.runtimeEpoch || !verifyActiveEpochConversationAccess(convIdStr, session.principalId)) {
        return c.json({ error: "forbidden" }, 403);
      }
      const decRes = answerBusinessDecision(config.host.govDb, {
        decisionId: body.targetDecisionId.trim(),
        targetConversation: { runtimeEpoch: body.runtimeEpoch, conversationId: convIdStr },
        expectedVersion: typeof body.expectedVersion === "number" ? body.expectedVersion : undefined,
        actorPrincipalId: session.principalId,
        selectedOption: body.selectedOption ?? null,
        answerText: typeof body.content === "string" ? body.content : null,
        answerSource: "chat_targeted",
        idempotencyKey: typeof body.chatKey === "string" ? body.chatKey.trim() : undefined,
        now: nowFn(),
      });
      if (!decRes.ok) {
        return c.json({ ok: false, code: decRes.code, error: decRes.message }, decRes.httpStatus);
      }
      void config.host.deliverPendingOutbox({ respectPause: true }).catch(() => {});
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: decRes.decision.runtimeEpoch,
        conversationId: decRes.decision.conversationId,
        reason: "business_decision_answered",
        detail: { decisionId: decRes.decision.decisionId },
      });
      return c.json({
        ok: true,
        code: "decision_answered",
        idempotentReplay: decRes.idempotentReplay,
        decision: decRes.decision,
      });
    }
    if (typeof body.content !== "string" || (!body.content && !Array.isArray(body.attachmentIds))) {
      return c.json({ error: "missing_content" }, 400);
    }
    if (!body.chatKey || typeof body.chatKey !== "string" || body.chatKey.trim().length === 0) {
      return c.json({ error: "missing_chat_key" }, 400);
    }
    if (!body.runtimeEpoch || typeof body.runtimeEpoch !== "string" || body.runtimeEpoch.trim().length === 0) {
      return c.json({ error: "missing_runtime_epoch" }, 400);
    }

    if (body.runtimeEpoch.trim() === config.host.runtimeEpoch &&
        !verifyActiveEpochConversationAccess(convIdStr,session.principalId)) return c.json({error:"forbidden"},403);
    const pageProof=c.req.header("x-aegis-page");
    if (pageProof!==undefined && !/^[a-f0-9]{64}$/.test(pageProof)) return c.json({ok:false},400);
    const res = await config.host.submitChatCommand({
      pageProof,
      principalId: session.principalId,
      runtimeEpoch: body.runtimeEpoch.trim(),
      conversationId: convIdStr,
      chatKey: body.chatKey.trim(),
      content: body.content,
      managedFile: body.managedFile,
      directSession: directConsole(config,c.env,c.req.raw) ? session.tokenDigest : undefined,
      attachmentIds: body.attachmentIds,
      authorizeAttachments: body.authorizeAttachments,
      attachmentDestination: body.attachmentDestination,
      whenBusy: body.whenBusy,
    });

    if (res.ok && !res.idempotentReplay) {
      if (pageProof && directConsole(config,c.env,c.req.raw)) {
        const record=managedRecord(config.host.govDb,config.host.runtimeEpoch,convIdStr);
        if (record && directoryPin(record).local) c.header("x-aegis-presence","1");
      }
      await projectionHub.notifyConversationChanged({
        runtimeEpoch: config.host.runtimeEpoch,
        conversationId: convIdStr,
        reason: "chat_command",
        detail: { commandId: res.commandId, status: res.status },
      });
    }

    return c.json(
      res.ok
        ? {
            ok: true,
            code: res.code,
            idempotentReplay: Boolean(res.idempotentReplay),
            commandId: res.commandId,
            chatKey: res.chatKey,
            piRequestId: res.piRequestId,
            submissionId: res.submissionId,
            status: res.status,
            uiStatusLabel: res.uiStatusLabel,
            conversationId: convIdStr,
            runtimeEpoch: res.runtimeEpoch,
          }
        : {
            ok: false,
            error: res.code,
            code: res.code,
            message: res.message,
            commandId: res.commandId,
            status: res.status,
            uiStatusLabel: res.uiStatusLabel,
            runtimeEpoch: res.runtimeEpoch,
          },
      res.httpStatus,
    );
  });

  for (const action of ["abort", "continue"] as const) {
    app.post(`/api/conversations/:id/${action}`, async (c) => {
      const session = c.get("authSession");
      const body = (await c.req.json().catch(() => ({}))) as { runtimeEpoch?: unknown; requestKey?: unknown };
      if (typeof body.runtimeEpoch !== "string" || (body.requestKey !== undefined && typeof body.requestKey !== "string")) {
        return c.json({ ok: false, code: "invalid_control_request" }, 400);
      }
      const result = await config.host.controlForeground({
        action, principalId: session.principalId, conversationId: c.req.param("id"),
        runtimeEpoch: body.runtimeEpoch, requestKey: body.requestKey,
      });
      if (result.status === 200) {
        await projectionHub.notifyConversationChanged({
          runtimeEpoch: body.runtimeEpoch, conversationId: c.req.param("id"), reason: result.code,
        });
      }
      return c.json({ ok: result.status === 200, code: result.code }, result.status);
    });
  }

  app.post("/api/conversations/:id/workspace-access", bodyLimit({ maxSize: 1024 }), async (c) => {
    const { host } = config;
    const owner = { runtimeEpoch: host.runtimeEpoch, conversationId: c.req.param("id"), principalId: c.get("authSession").principalId };
    const body = await c.req.json<{ runtimeEpoch?: unknown; paused?: unknown; analysis?: unknown }>().catch(() => null);
    if (!host.isAcceptingCommands || body?.runtimeEpoch !== owner.runtimeEpoch ||
        !verifyActiveEpochConversationAccess(owner.conversationId, owner.principalId)) return c.json({ ok: false }, 403);
    if (body.analysis !== undefined) {
      if (body.analysis !== true || body.paused !== undefined) return c.json({ok:false},400);
      const directory = managedRecord(host.govDb,owner.runtimeEpoch,owner.conversationId);
      if ((directory && directoryPin(directory).local) || (await host.readConversationMessages(owner.conversationId)).length ||
          host.govDb.prepare("SELECT 1 FROM chat_commands WHERE runtime_epoch=? AND conversation_id=? LIMIT 1")
            .get(owner.runtimeEpoch,owner.conversationId) ||
          !verifyActiveEpochConversationAccess(owner.conversationId, owner.principalId) ||
          owner.runtimeEpoch !== host.runtimeEpoch) return c.json({ok:false},409);
      restrictToAnalysis(host.govDb, owner);
    }
    if (body.paused !== undefined) {
      if (typeof body.paused !== "boolean") return c.json({ ok: false }, 400);
      setWorkspacePaused(host.govDb, owner, body.paused);
    }
    const source=managedRecord(host.govDb,owner.runtimeEpoch,owner.conversationId);
    const trusted=!!source && !!directoryPin(source).local;
    return c.json({ ok: true, trusted, paused: workspacePaused(host.govDb, owner), analysis:analysisOnly(host.govDb,owner),
      canRead:trusted ? host.canUseTool(owner.conversationId,"read") : host.canUseTool(owner.conversationId,"managed_read") || host.canUseTool(owner.conversationId,"workspace_read_file") });
  });

  app.patch("/api/conversations/:id/thinking-level", bodyLimit({ maxSize: 1024 }), async (c) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false }, 503);
    const conversationId = c.req.param("id");
    const principalId = c.get("authSession").principalId;
    const body = (await c.req.json().catch(() => null)) as { runtimeEpoch?: unknown; thinkingLevel?: unknown } | null;
    if (body?.runtimeEpoch !== config.host.runtimeEpoch || !verifyActiveEpochConversationAccess(conversationId, principalId)) {
      return c.json({ ok: false, code: "forbidden" }, 403);
    }
    if (typeof body.thinkingLevel !== "string") return c.json({ ok: false, code: "invalid_thinking_level" }, 400);
    const thinking = await config.host.conversationThinking(conversationId, body.thinkingLevel);
    return thinking ? c.json({ ok: true, thinking }) : c.json({ ok: false, code: "invalid_thinking_level" }, 400);
  });

  app.post("/api/conversations/:id/handoff", bodyLimit({ maxSize: 1024 }), async (c) => {
    const body = await c.req.json().catch(() => null) as { runtimeEpoch?: unknown; requestKey?: unknown } | null;
    if (!body || typeof body.runtimeEpoch !== "string" || typeof body.requestKey !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestKey)) return c.json({ ok: false, code: "invalid_handoff" }, 400);
    const result = await config.host.handoffConversation({
      runtimeEpoch: body.runtimeEpoch, conversationId: c.req.param("id"), principalId: c.get("authSession").principalId,
    }, body.requestKey, c.req.raw.signal);
    return c.json({ ok: result.status < 300, code: result.code, conversationId: result.conversationId }, result.status);
  });

  app.post("/api/conversations/:id/branch-retry", bodyLimit({ maxSize: 131_072 }), async (c) => {
    const body = await c.req.json().catch(() => null) as {
      runtimeEpoch?: unknown; entryId?: unknown; requestKey?: unknown; editedContent?: unknown;
      managedFile?: unknown;
      authorizeAttachments?: unknown; attachmentDestination?: unknown;
    } | null;
    if (!body || typeof body.runtimeEpoch !== "string" || typeof body.entryId !== "number" ||
        !Number.isSafeInteger(body.entryId) || body.entryId < 1 || typeof body.requestKey !== "string" ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(body.requestKey) || (body.editedContent !== undefined &&
        (typeof body.editedContent !== "string" || !body.editedContent.trim() || Buffer.byteLength(body.editedContent) > 64 * 1024))) {
      return c.json({ ok: false, code: "invalid_branch_request" }, 400);
    }
    const result = await config.host.branchRetry({
      runtimeEpoch: body.runtimeEpoch, entryId: body.entryId, requestKey: body.requestKey,
      editedContent: body.editedContent as string | undefined, conversationId: c.req.param("id"),
      authorizeAttachments: body.authorizeAttachments, attachmentDestination: body.attachmentDestination,
      principalId: c.get("authSession").principalId,
    });
    return c.json({ ok: result.status < 300, code: result.code, conversationId: result.conversationId }, result.status);
  });

  app.post("/api/workers/:taskId/cancel", async (c) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, code: "host_not_ready" }, 503);
    const session = c.get("authSession");
    const body = (await c.req.json().catch(() => ({}))) as { runtimeEpoch?: unknown };
    if (typeof body.runtimeEpoch !== "string") return c.json({ ok: false, code: "invalid_runtime_epoch" }, 400);
    const ok = await config.host.cancelBackgroundWorker(c.req.param("taskId"), body.runtimeEpoch, session.principalId);
    return c.json({ ok, code: ok ? "cancel_requested" : "forbidden" }, ok ? 200 : 403);
  });

  app.post("/api/workers/:taskId/interrupt", async (c) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, code: "host_not_ready" }, 503);
    const body = await c.req.json().catch(() => null) as { runtimeEpoch?: unknown; toolTaskId?: unknown } | null;
    if (!body || typeof body.runtimeEpoch !== "string" || (body.toolTaskId !== undefined &&
        (typeof body.toolTaskId !== "string" || !/^[1-9]\d{0,14}$/.test(body.toolTaskId)))) {
      return c.json({ ok: false, code: "invalid_worker_interrupt" }, 400);
    }
    const status = await config.host.interruptBackgroundWorker(c.req.param("taskId"), body.runtimeEpoch,
      c.get("authSession").principalId, body.toolTaskId as string | undefined);
    return c.json({ ok: status === 200, code: status === 200 ? "worker_tool_interrupted" :
      status === 403 ? "forbidden" : "worker_no_active_tool" }, status);
  });

  app.post("/api/conversations/:id/compact", async (c) => {
    if (!config.host.isAcceptingCommands) {
      return c.json({ error: "host_not_ready", health: config.host.health }, 503);
    }
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    if (!verifyActiveEpochConversationAccess(convIdStr, session.principalId)) {
      return c.json({ error: "forbidden" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { instructions?: string; runtimeEpoch?: string };
    if (body.runtimeEpoch !== undefined) {
      if (typeof body.runtimeEpoch !== "string" ||
          (body.instructions !== undefined && (typeof body.instructions !== "string" || body.instructions.length > 4096))) {
        return c.json({ ok: false, code: "invalid_compaction_request" }, 400);
      }
      const result = await config.host.compactIdleConversation({
        runtimeEpoch: body.runtimeEpoch, principalId: session.principalId, conversationId: convIdStr,
      }, c.req.raw.signal, body.instructions);
      return c.json({ ok: result.status === 200, code: result.code, compactionTaskId: result.compactionTaskId }, result.status);
    }
    const res = await config.host.triggerCompaction({
      conversationId: convIdStr,
      instructions: body.instructions,
    });
    if (!res.ok) {
      return c.json({ error: res.code }, 404);
    }
    await projectionHub.notifyConversationChanged({
      runtimeEpoch: config.host.runtimeEpoch,
      conversationId: convIdStr,
      reason: "compaction_triggered",
    });
    return c.json({ ok: true, compactionTaskId: res.compactionTaskId, conversationId: convIdStr });
  });

  app.get("/api/conversations/:id/snapshot", async (c) => {
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    const requestedEpoch = c.req.query("epoch");
    const targetEpoch =
      requestedEpoch && requestedEpoch.trim().length > 0 ? requestedEpoch.trim() : config.host.runtimeEpoch;
    const envelope = await projectionHub.getSnapshotAndCursor({
      principalId: session.principalId,
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
    });
    if (!envelope) {
      return c.json({ error: "forbidden_or_not_found" }, 403);
    }
    return c.json({ ...envelope.snapshot, serverNow: nowFn() });
  });
}
