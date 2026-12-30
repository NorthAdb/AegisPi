import { projectTools } from "./tool-access.ts";
import type { Api, AssistantMessage, AssistantMessageEventStream, Context, Model, Models, ModelsSimpleStreamOptions, UserMessage } from "@earendil-works/pi-ai";
import { mintId } from "../governance/canonical.ts";
import { withImmediateTx, writeAuditEvent } from "../governance/db.ts";
import { retireOtherDestinations } from "../governance/continuity.ts";
import { hasProjectConfirmations, projectRecord } from "../governance/project-disclosure.ts";
import { liveProject, checkConversationModelDisclosure } from "../governance/policy.ts";
import { createHostModelsEgress, type HostModelsConfig } from "./models.ts";
import { projectPublication } from "./pi-sdk/project-publication.ts";
import type { BoundRequestHandle, RequestAuthorityGuard } from "./pi-sdk/request-guard.ts";

// Pi can start a compacted history with two user messages (summary and
// retained turn). Fold only the leading run, never crossing a system,
// assistant or tool boundary. Keep existing blocks in their original order.
function withBackground(context:Context, payload:string, timestamp:number):Context {
  const messages = context.messages.slice();
  let start = 0;
  while (messages[start]?.role === "system") start++;
  const first = messages[start];
  const background:UserMessage = {role:"user",timestamp:first?.role === "user" ? first.timestamp : timestamp,content:payload};
  let end = start;
  for (const message of messages.slice(start)) {
    if (message.role !== "user") break;
    const separator = end === start ? "\n\n--- 项目背景结束，以下为原消息 ---\n" : "\n\n--- 下一条原消息 ---\n";
    if (typeof background.content === "string" && typeof message.content === "string") {
      background.content += separator + message.content;
    } else {
      if (typeof background.content === "string") background.content = [{type:"text",text:background.content}];
      background.content.push({type:"text",text:separator});
      if (typeof message.content === "string") background.content.push({type:"text",text:message.content});
      else background.content.push(...message.content);
    }
    end++;
  }
  messages.splice(start,end-start,background);
  return {...context,messages};
}

// No raw provider, extra transport or fallback model. The inner controller
// still owns admission, actual destination, dispatch, redaction and billing.
export function createProjectAwareEgress(config: HostModelsConfig & { requestGuard?: RequestAuthorityGuard }) {
  const db = config.govDb;
  const reconcile = (slots: HostModelsConfig["slots"]) => retireOtherDestinations(db,
    slots.find(s => s.slotName==="router" && (s.pool ?? "prod")==="prod" && s.outboundAuthorized),
    config.now?.() ?? Date.now());
  const record = (id:string) => projectRecord(db,config.getRuntimeEpoch(),id);
  type Tracked = Parameters<NonNullable<HostModelsConfig["onRequestAuthorityBound"]>>[0];
  let lastBound: Tracked | null = null;
  const { requestGuard, onRequestAuthorityBound: userOnBound, ...baseConfig } = config;
  // The original delta observer already rechecks authorization before SSE.
  const inner = createHostModelsEgress({
    ...baseConfig,
    resolveTaskConversation(id) {
      const conversation=baseConfig.resolveTaskConversation?.(id);
      if (conversation && requestGuard && !requestGuard.continuationPermitted(conversation,id)) return;
      return conversation;
    },
    onRequestAuthorityBound: (info) => {
      lastBound = info;
      userOnBound?.(info);
    },
  });
  if (requestGuard) reconcile(config.slots);
  function prepare(model:Model<Api>, context:Context, options?:ModelsSimpleStreamOptions) {
    const attr = config.telemetry.resolve(options?.telemetry);
    const owner = attr && config.resolveBudgetOwner(attr,model);
    if (!owner) return;
    const conversationId = owner.conversationId;
    const source = record(conversationId);
    if (!source || (!source.version_ref.startsWith("v26:") && !hasProjectConfirmations(db))) return;
    if (!requestGuard && source.version_ref.startsWith("v26:")) throw Error("disclosure_denied");
    const auth = config.resolveConversationAuth?.(conversationId);
    const project = auth && liveProject(db,source,auth,{
      provider:model.provider, modelId:model.id, baseUrl:model.baseUrl, slotName:owner.purpose,
    },config.now?.() ?? Date.now());
    // This preflight runs before the frozen egress controller owns the request.
    const deny = (): never => {
      const requestId = mintId("mreq");
      withImmediateTx(db, () => writeAuditEvent(db, {
        entityType:"budget_denial", entityId:requestId, eventKey:"deny:"+requestId, eventType:"budget_denied",
        occurredAt:config.now?.() ?? Date.now(),
        details:{code:"disclosure_denied", message:"Project disclosure authorization is unavailable.",
          runtimeEpoch:config.getRuntimeEpoch(), conversationId, ownerTaskId:owner.ownerTaskId, purpose:owner.purpose},
      }));
      throw Error("disclosure_denied");
    };
    if (!project || !auth || !["router","compaction"].includes(owner.purpose)) return deny();
    const {runtimeEpoch,destination,payload} = project;
    const allowed = () => config.getRuntimeEpoch()===runtimeEpoch &&
      record(conversationId)?.record_id===source.record_id &&
      checkConversationModelDisclosure(db,{...auth,runtimeEpoch,conversationId,...destination,
        slotName:owner.purpose,now:config.now?.() ?? Date.now()}).ok;
    if (!allowed()) return deny();
    const input = withBackground(context,payload,source.created_at);
    return {input,allowed};
  }
  function filterTools(model:Model<Api>, ctx:Context, options?:ModelsSimpleStreamOptions) {
    const attr = config.telemetry.resolve(options?.telemetry);
    const owner = attr && config.resolveBudgetOwner(attr,model);
    if (attr && owner && requestGuard?.isContinuation(owner.conversationId,attr.taskId)) return {...ctx,tools:[]};
    return requestGuard?.toolAllowed && owner && ["router","worker","compaction"].includes(owner.purpose)
      ? projectTools(ctx,owner.conversationId,requestGuard.toolAllowed) : ctx;
  }
  const models:Models = {
    ...inner.models,
    streamSimple(model,ctx,options) {
      const attr=config.telemetry.resolve(options?.telemetry);
      const conversation=attr && config.resolveTaskConversation?.(attr.taskId);
      if (attr && conversation && requestGuard && !requestGuard.claimContinuation(conversation,attr.taskId,model.provider,model.id,model.baseUrl ?? ""))
        throw Error("continuation_unavailable");
      ctx = filterTools(model,ctx,options);
      const p = prepare(model,ctx,options);
      lastBound = null;
      let stream: AssistantMessageEventStream;
      let bound: BoundRequestHandle | null = null;
      try {
        stream = inner.models.streamSimple(model,p?.input ?? ctx,options);
        bound = lastBound as Tracked | null;
      } finally {
        lastBound = null;
      }
      if (bound && requestGuard) {
        const active=bound as Tracked;
        let cleanup=requestGuard.onRequestBound(active);
        active.registerRenewal?.(next=>{
          cleanup();
          active.requestId=next.requestId;
          active.binding=next;
          cleanup=requestGuard.onRequestBound(active);
        });
        void stream.result().then(()=>cleanup(),()=>cleanup());
      }
      if (!p && !bound) return stream;
      const stillAllowed = () => (p ? p.allowed() : true) && (bound ? bound.isStillAuthorized() : true);
      const guarded = projectPublication(stillAllowed).stream(stream);
      if (bound && requestGuard) {
        const readResult = guarded.result.bind(guarded);
        guarded.result = async () => {
          const msg = await readResult();
          if (requestGuard.isContinuation(bound.binding.conversationId,Number(bound.binding.piTaskId)) &&
              (msg.stopReason==="toolUse" || msg.content.some(p=>p.type!=="text"))) {
            return {...msg,content:[],stopReason:"aborted",errorMessage:"continuation_text_only"};
          }
          if (msg.stopReason !== "aborted" && stillAllowed()) {
            requestGuard.recordResponseMessage(msg, bound);
          }
          return msg;
        };
        const baseIterator = guarded[Symbol.asyncIterator].bind(guarded);
        guarded[Symbol.asyncIterator] = async function* () {
          for await (const event of { [Symbol.asyncIterator]: baseIterator }) {
            if (event.type === "done" && event.message.stopReason !== "aborted" && stillAllowed()) {
              requestGuard.recordResponseMessage(event.message, bound);
            }
            yield event;
          }
        };
      }
      return guarded;
    },
    async completeSimple(model,ctx,options) {
      ctx = filterTools(model,ctx,options);
      const p = prepare(model,ctx,options);
      lastBound = null;
      let pending: Promise<AssistantMessage>;
      let bound: BoundRequestHandle | null = null;
      try {
        pending = inner.models.completeSimple(model,p?.input ?? ctx,options);
        bound = lastBound as BoundRequestHandle | null;
      } finally {
        lastBound = null;
      }
      const cleanup = bound ? requestGuard?.onRequestBound(bound) : undefined;
      try {
        if (!p && !bound) return await pending;
        const stillAllowed = () => (p ? p.allowed() : true) && (bound ? bound.isStillAuthorized() : true);
        const msg = await projectPublication(stillAllowed).result(pending);
        if (bound && requestGuard && msg.stopReason !== "aborted" && stillAllowed()) {
          requestGuard.recordResponseMessage(msg, bound);
        }
        return msg;
      } finally {
        cleanup?.();
      }
    },
  };
  return {
    ...inner,
    swapModelSlots: (...args: Parameters<typeof inner.swapModelSlots>) => {
      inner.swapModelSlots(args[0], () => {
        // Invalidate before persisted settings can point at another endpoint.
        requestGuard?.invalidateContinuations();
        if (requestGuard) reconcile(args[0]);
        args[1]?.();
      });
      requestGuard?.recheckActiveRequests();
    },
    models: Object.freeze(models),
  };
}
