import type { Api, Context, Model, Models, ModelsSimpleStreamOptions } from "@earendil-works/pi-ai";
import { mintId } from "../governance/canonical.ts";
import { withImmediateTx, writeAuditEvent } from "../governance/db.ts";
import { hasProjectConfirmations, liveProject, projectRecord } from "../governance/project-disclosure.ts";
import { checkConversationModelDisclosure } from "../governance/policy.ts";
import { createHostModelsEgress, type HostModelsConfig } from "./models.ts";
import { projectPublication } from "./pi-sdk/project-publication.ts";

// No raw provider, extra transport or fallback model. The inner controller
// still owns admission, actual destination, dispatch, redaction and billing.
export function createProjectAwareEgress(config:HostModelsConfig) {
  const db = config.govDb;
  const record = (id:string) => projectRecord(db,config.getRuntimeEpoch(),id);
  // The original delta observer already rechecks authorization before SSE.
  const inner = createHostModelsEgress(config);
  function prepare(model:Model<Api>, context:Context, options?:ModelsSimpleStreamOptions) {
    // Without an active confirmation the original egress still checks all
    // historical sources and denies revoked transcripts.
    if (!hasProjectConfirmations(db)) return;
    const attr = config.telemetry.resolve(options?.telemetry);
    const owner = attr && config.resolveBudgetOwner(attr,model);
    if (!owner) return;
    const conversationId = owner.conversationId;
    const source = record(conversationId);
    if (!source) return;
    const auth = config.resolveConversationAuth?.(conversationId);
    const project = auth && liveProject(db,source,auth);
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
    // Never persist an artificial user turn. Only this request sees the data.
    const input:Context = {...context,messages:[
      {role:"user",timestamp:source.created_at,content:payload},...context.messages,
    ]};
    return {input,gate:projectPublication(allowed)};
  }
  const models:Models = {
    ...inner.models,
    streamSimple(model,ctx,options) {
      const p = prepare(model,ctx,options);
      const stream = inner.models.streamSimple(model,p?.input ?? ctx,options);
      return p ? p.gate.stream(stream) : stream;
    },
    async completeSimple(model,ctx,options) {
      const p = prepare(model,ctx,options);
      const result = inner.models.completeSimple(model,p?.input ?? ctx,options);
      return p ? p.gate.result(result) : result;
    },
  };
  return {...inner,models:Object.freeze(models)};
}
