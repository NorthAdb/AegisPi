import type { DatabaseSync } from "node:sqlite";
import {
  CompactionTask,
  defineExtension,
  GenerationTask,
  hook,
  section,
  type Extension,
  type RunSummary,
} from "@earendil-works/pi-durable";
import { freezeDomainL0Snapshot } from "../../capabilities/memory/store.ts";
import { getOrLockConversationSkillSet } from "../../capabilities/skills/store.ts";
import { writeAuditEvent } from "../../governance/db.ts";
import {
  getAgentPersona,
  isPersonaAuthorizedForDestination,
  personaSourceId,
} from "../../governance/persona.ts";
import {
  checkConversationModelDisclosure,
  listDestinationDisclosureGrants,
  matchesMemoryDisclosureGrant,
  recordConversationSource,
} from "../../governance/policy.ts";
import { finishLatestConversationRun } from "../../governance/runs.ts";

export const AEGIS_CONTEXT_EXTENSION_NAME = "aegis-context";
export const MODEL_PROBE_SCOPE_PREFIX = "scope:model-test:";

export interface AegisContextExtensionOptions {
  govDb: DatabaseSync;
  getRuntimeEpoch: () => string;
  resolveConversationAuth: (conversationId: string) => {
    principalId: string;
    scopeId: string;
    domain: string;
  };
  resolveModelDestinationForConversation: (conversationId: string) => {
    provider: string;
    modelId: string;
    baseUrl: string;
    slotName: string;
  } | null;
  skillsEnabled?: boolean;
  l0RequiresDisclosure?: boolean;
  resolveSkillLockKey?: (conversationId: string) => string;
  onRunFinished?: (conversationId: string, run: RunSummary) => void;
  now?: () => number;
}

export function createAegisContextExtension(options: AegisContextExtensionOptions): Extension {
  const nowFn = options.now ?? (() => Date.now());
  // §3.6: Bind persona version per active run so edits take effect on the NEXT user request
  // while in-flight runs keep their bound version (and still re-check destination authorization live).
  const activeRunPersonaLocks = new Map<string, { version: number; contentText: string; contentSha256: string }>();
  // W2-S2: Freeze L0 strictly per active run while re-checking live source_read_grants on EVERY prompt build
  // so revoking a domain read grant immediately excludes L0 across runs, delegations, compactions, and retries!
  const l0Section = section("aegis-l0", (input) => {
    const convId = String(input.conversationId);
    const runtimeEpoch = options.getRuntimeEpoch();
    const auth = options.resolveConversationAuth(convId);
    if (auth.scopeId.startsWith(MODEL_PROBE_SCOPE_PREFIX)) return undefined;
    const dest = options.resolveModelDestinationForConversation(convId);
    const grants = options.l0RequiresDisclosure
      ? (dest ? listDestinationDisclosureGrants(options.govDb, { ...auth, ...dest }) : [])
      : undefined;
    const snap = freezeDomainL0Snapshot(options.govDb, {
      principalId: auth.principalId,
      scopeId: auth.scopeId,
      domain: auth.domain,
      now: nowFn(),
      includeNote: grants && ((note) => grants.some((grant) =>
        matchesMemoryDisclosureGrant(grant, `memory:${note.noteId}`, `v${note.version}`))),
    });
    for (const note of snap.notes) {
      recordConversationSource(options.govDb, {
        runtimeEpoch,
        conversationId: convId,
        principalId: auth.principalId,
        sourceType: "memory",
        sourceId: `memory:${note.noteId}`,
        versionRef: `v${note.version}`,
        title: note.title,
        contentDigest: note.contentDigest,
        metadata: { tier: "L0", domain: auth.domain },
        now: nowFn(),
      });
    }
    return snap.renderedText.length > 0 ? snap.renderedText : undefined;
  });

  const skillsSection = section("aegis-skills", (input) => {
    if (!options.skillsEnabled) return undefined;
    const convId = String(input.conversationId);
    if (options.resolveConversationAuth(convId).scopeId.startsWith(MODEL_PROBE_SCOPE_PREFIX)) return undefined;
    const lockKey = options.resolveSkillLockKey ? options.resolveSkillLockKey(convId) : convId;
    const locked = getOrLockConversationSkillSet(options.govDb, {
      runtimeEpoch: options.getRuntimeEpoch(),
      conversationId: convId,
      lockKey,
      now: nowFn(),
    });
    return locked.renderedL1Index.length > 0 ? locked.renderedL1Index : undefined;
  });

  const personaSection = section("aegis-persona", (input) => {
    const convId = String(input.conversationId);
    const runtimeEpoch = options.getRuntimeEpoch();
    const auth = options.resolveConversationAuth(convId);
    if (auth.scopeId.startsWith(MODEL_PROBE_SCOPE_PREFIX)) return undefined;
    const dest = options.resolveModelDestinationForConversation(convId);
    if (!dest) return undefined;

    const lockKey = `${runtimeEpoch}:${convId}`;
    let bound = activeRunPersonaLocks.get(lockKey);
    if (!bound) {
      const current = getAgentPersona(options.govDb, auth.principalId);
      if (!current || current.contentText.length === 0) return undefined;
      bound = {
        version: current.version,
        contentText: current.contentText,
        contentSha256: current.contentSha256,
      };
      activeRunPersonaLocks.set(lockKey, bound);
    }

    // Re-check live destination disclosure authorization before injecting persona as business data
    const authorized = isPersonaAuthorizedForDestination(options.govDb, {
      principalId: auth.principalId,
      scopeId: auth.scopeId,
      provider: dest.provider,
      modelId: dest.modelId,
      baseUrl: dest.baseUrl,
      slotName: dest.slotName,
    });
    if (!authorized) {
      return undefined;
    }

    recordConversationSource(options.govDb, {
      runtimeEpoch,
      conversationId: convId,
      principalId: auth.principalId,
      sourceType: "persona",
      sourceId: personaSourceId(),
      versionRef: `v${bound.version}`,
      title: "Agent Persona (SOUL.md)",
      contentDigest: bound.contentSha256,
      metadata: { version: bound.version },
      now: nowFn(),
    });

    return bound.contentText;
  });

  return defineExtension({
    name: AEGIS_CONTEXT_EXTENSION_NAME,
    sections: [l0Section, skillsSection, personaSection],
    hooks: [
      hook(GenerationTask, {
        afterRun: async (run, api) => {
          const convId = String(api.conversationId);
          const runtimeEpoch = options.getRuntimeEpoch();
          activeRunPersonaLocks.delete(`${runtimeEpoch}:${convId}`);
          finishLatestConversationRun(options.govDb, {
            runtimeEpoch,
            conversationId: convId,
            status: "DONE",
            firstEntryId: Number(run.first),
            lastEntryId: Number(run.last),
            answerEntryId: Number(run.answer),
            now: nowFn(),
          });
          options.onRunFinished?.(convId, run);
          return undefined;
        },
        beforeRequest: async ({ messages }, api) => {
          const convId = String(api.conversationId);
          const dest = options.resolveModelDestinationForConversation(convId);
          if (!dest) return undefined;
          const auth = options.resolveConversationAuth(convId);
          const check = checkConversationModelDisclosure(options.govDb, {
            runtimeEpoch: options.getRuntimeEpoch(),
            conversationId: convId,
            principalId: auth.principalId,
            scopeId: auth.scopeId,
            provider: dest.provider,
            modelId: dest.modelId,
            baseUrl: dest.baseUrl,
            slotName: dest.slotName,
          });
          if (!check.ok) {
            writeAuditEvent(options.govDb, {
              entityType: "disclosure_denial",
              entityId: `${convId}:${api.taskId}`,
              eventKey: `before_req:${convId}:${api.taskId}:${nowFn()}`,
              eventType: "model_disclosure_denied",
              occurredAt: nowFn(),
              details: {
                stage: "beforeRequest",
                conversationId: convId,
                blockedSource: check.blockedSource,
                reason: check.reason,
              },
            });
            // Strip prior messages at hook level as defense-in-depth; Models egress will hard-block the send!
            return { messages: [] };
          }
          return { messages };
        },
      }),
      hook(CompactionTask, {
        beforeCompact: async (_compaction, api) => {
          const convId = String(api.conversationId);
          const dest = options.resolveModelDestinationForConversation(convId);
          if (!dest) return undefined;
          const auth = options.resolveConversationAuth(convId);
          const check = checkConversationModelDisclosure(options.govDb, {
            runtimeEpoch: options.getRuntimeEpoch(),
            conversationId: convId,
            principalId: auth.principalId,
            scopeId: auth.scopeId,
            provider: dest.provider,
            modelId: dest.modelId,
            baseUrl: dest.baseUrl,
            slotName: "compaction",
          });
          if (!check.ok) {
            writeAuditEvent(options.govDb, {
              entityType: "disclosure_denial",
              entityId: `${convId}:${api.taskId}`,
              eventKey: `before_compact:${convId}:${api.taskId}:${nowFn()}`,
              eventType: "model_disclosure_denied",
              occurredAt: nowFn(),
              details: {
                stage: "beforeCompact",
                conversationId: convId,
                blockedSource: check.blockedSource,
                reason: check.reason,
              },
            });
            return { decline: true };
          }
          return undefined;
        },
      }),
    ],
  });
}
