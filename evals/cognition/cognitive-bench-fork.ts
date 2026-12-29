import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@earendil-works/chord/context";
import { registerConversationScope } from "../../src/governance/approvals.ts";
import { scanMemoryText } from "../../src/governance/scanner.ts";
import type { AegisHostRuntime } from "../../src/runtime/harness.ts";

/** Evaluate a public fixture in governed, tool-free forks of one synthetic checkpoint. */
export async function openCognitiveBenchForks(host: AegisHostRuntime, principalId: string) {
  const parent = await host.createManagedConversation({ principalId, modelProbeOnly: true });
  const runtimeEpoch = host.runtimeEpoch;
  const scope = host.govDb.prepare("SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?")
    .get(runtimeEpoch, String(parent.id));
  if (typeof scope?.scope_id !== "string") throw new Error("bench_fork_scope_missing");
  const scopeId = scope.scope_id;
  const anchor = await host.harness.commit((tx) => tx.appendEntry(parent.id, { kind: "aegis.bench-checkpoint", head: "self" }), context);
  const initial = (await parent.entries({}, 32, undefined, context)).items.map((entry) => entry.id);
  return {
    async run(input: string) {
      if (!scanMemoryText(input, { capacityChars: 20_000 }).clean) throw new Error("bench_fork_input_blocked");
      const child = await parent.fork(anchor.id, { ownership: { kind: "ownerless" }, agent: {
        modelTools: [], tools: [], thinkingLevel: "off", cwd: null, maxTurns: 1, compaction: { enabled: false },
      } }, context);
      const agent = await child.agent(context);
      if (agent.tools.length || agent.callable.length || agent.deferred.length) throw new Error("bench_fork_tools_present");
      const conversationId = String(child.id);
      registerConversationScope(host.govDb, { runtimeEpoch, principalId, scopeId, conversationId, now: Date.now() });
      host.bindConversationBudgetOwner(child.id, "cognitive-bench-fork:" + conversationId, "router");
      const bounded = withAbortSignal(AbortSignal.timeout(60_000), context);
      const submission = await child.submit({ type: "input", content: input }, bounded);
      const result = await submission.wait(bounded);
      const page = await child.entries({}, 32, undefined, bounded);
      const messages = page.items.filter((entry) => entry.conversationId === child.id)
        .flatMap((entry) => entry.model ?? []).filter((message) => message.role === "assistant");
      const message = messages.find((item) => item.stopReason === "stop");
      if (result.status !== "done" || !message || messages.some((item) => item.content.some((part) => part.type === "toolCall"))) {
        throw new Error("bench_fork_incomplete");
      }
      return { conversationId, text: message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("") };
    },
    async parentUnchanged() {
      const current = (await parent.entries({}, 32, undefined, context)).items.map((entry) => entry.id);
      return initial.length === current.length && initial.every((id, i) => id === current[i]);
    },
  };
}
