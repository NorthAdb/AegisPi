import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { ConversationId } from "@earendil-works/pi-durable";
import { chatCommandUiStatusLabel, markChatCommandPendingReconcile, recordChatCommandAdmitted,
  type RegisterChatCommandResult } from "../governance/chat-commands.ts";
import { hasInteractiveConversation } from "../governance/conversation-authority.ts";
import type { AegisHostRuntime, SubmitChatCommandResult } from "./harness.ts";

// Looking up a receipt must never replay a submission or create a new grant.
export async function chatReceipt(host: AegisHostRuntime, prior: RegisterChatCommandResult,
  now: number): Promise<SubmitChatCommandResult> {
  let cmd = prior.command;
  const { runtime_epoch: runtimeEpoch, conversation_id: conversationId, principal_id: principalId,
    command_id: commandId, chat_key: chatKey, pi_request_id: piRequestId } = cmd;
  if (prior.action === "conflict") {
    return {ok:false,httpStatus:409,code:"chat_key_conflict",commandId,status:cmd.status,runtimeEpoch};
  }
  if (cmd.status === "FAILED") return {ok:false,httpStatus:409,code:cmd.reason ?? "admission_failed",status:cmd.status};
  if (cmd.status === "REGISTERED" || cmd.status === "PENDING_RECONCILE") {
    const cid = Number(conversationId) as ConversationId;
    const submission = await host.harness.conversation(cid, BACKGROUND_CONTEXT)
      .then(conv => conv?.commit(tx => tx.submissionByRequest(cid,piRequestId), BACKGROUND_CONTEXT))
      .catch(() => undefined);
    if (runtimeEpoch !== host.runtimeEpoch ||
        !hasInteractiveConversation(host.govDb,{runtimeEpoch,conversationId,principalId})) {
      return {ok:false,httpStatus:403,code:"forbidden"};
    }
    cmd = submission?.type === "input" && submission.conversationId === cid
      ? recordChatCommandAdmitted(host.govDb,{commandId,submissionId:Number(submission.id),now,reconciled:true})
      : cmd.status === "PENDING_RECONCILE" ? cmd
      : markChatCommandPendingReconcile(host.govDb,{commandId,reason:"admission_unconfirmed",now});
  }
  const admitted = cmd.status === "ADMITTED";
  return {
    ok:true,httpStatus:admitted ? 200 : 202,code:admitted ? "idempotent_replay" : "pending_reconcile",
    idempotentReplay:true, commandId, chatKey, piRequestId, submissionId:cmd.submission_id,
    status:cmd.status, uiStatusLabel:chatCommandUiStatusLabel(cmd.status), conversationId,runtimeEpoch,
  };
}
