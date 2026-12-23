// S2-P1-5: L3 Runtime facade for Web Console so src/web/ strictly calls only src/runtime/ (L3) and src/governance/ (L1),
// never importing src/capabilities/ (L2) directly (v2.3 §5.2).

import type { createCognitivePipeline } from "./cognitive-pipeline.ts";
export { cognitiveSources, cognitiveStatuses, cognitiveVerdicts, type WikiProposal } from "../governance/cognitive-store.ts";
export type { CognitiveEvent } from "./cognitive-pipeline.ts";

export type CognitiveConsoleService = ReturnType<typeof createCognitivePipeline>;
export function cognitiveConsole(service: CognitiveConsoleService, principalId: string, scopeId: string) {
  return service.console(principalId, scopeId);
}

export {
  deleteMemoryNoteWithTombstone,
  exportAuthorizedMemoryMarkdown,
  freezeDomainL0Snapshot,
  isNoteAccessible,
  recallMemory,
  type MemoryNoteRow,
} from "../capabilities/memory/store.ts";

import { listArchivedMemory, MemoryWriteError, restoreArchivedMemory, saveOperatorMemory, validateMemoryEditorInput } from "../capabilities/memory/store.ts";
import { decideDreamingSuggestion, listDreamingSuggestions } from "../capabilities/memory/dreaming.ts";
import { approveToolMemoryDraft, listToolMemoryDrafts } from "../capabilities/memory/tool-save.ts";
import { scanBufferInMemory } from "../governance/leak-scanner.ts";

export { MemoryWriteError };

export function memoryConsole(host: AegisHostRuntime, principalId: string, scopeId: string, now: number) {
  const actor = { principalId, scopeId, runtimeEpoch: host.runtimeEpoch, now };
  const db = host.govDb;
  return {
    revision: () => db.prepare(`SELECT note_id, version, archived_at, deleted_at
      FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY note_id`).all(principalId, scopeId, now),
    review: () => ({
      suggestions: listDreamingSuggestions(db, actor, now), drafts: listToolMemoryDrafts(db, actor),
      archived: listArchivedMemory(db, actor).map((note) => ({
        noteId: note.note_id, version: note.version, title: note.title, domain: note.domain, archivedAt: note.archived_at,
      })),
    }),
    write: (raw: unknown) => {
      if (raw && typeof raw === "object" && "draftId" in raw) {
        const { draftId, revision, remember } = raw as { draftId: unknown; revision?: unknown; remember?: unknown };
        if (typeof draftId !== "string" || !/^[a-f0-9]{64}$/.test(draftId) || typeof revision !== "string" ||
            (remember !== undefined && typeof remember !== "boolean")) throw new MemoryWriteError(400, "invalid_memory_confirmation");
        return { noteId: approveToolMemoryDraft(db, actor, draftId, revision, remember === true) };
      }
      const input = validateMemoryEditorInput(raw, host.config.defaultMemoryDomain ?? "default");
      if (scanBufferInMemory(input.title + "\n" + input.body, host.config.vault.registeredSlotMarkersForAudit()).totalForbiddenHits) {
        throw new MemoryWriteError(400, "memory_scan_blocked");
      }
      const deduplicate = raw !== null && typeof raw === "object" && "deduplicate" in raw && raw.deduplicate === true;
      const { note, duplicate } = saveOperatorMemory(db, actor, { ...input, deduplicate });
      return { noteId: note.note_id, tier: note.tier, version: note.version, contentDigest: note.content_digest, duplicate };
    },
    decide: (id: string, action: "accept" | "ignore", revision: string) =>
      decideDreamingSuggestion(db, actor, id, { action, revision, now, markers: host.config.vault.registeredSlotMarkersForAudit() }),
    restore: (id: string, version: number) => restoreArchivedMemory(db, actor, id, version),
  };
}

export {
  computeActiveSkillSetHash,
  listSkillsIndex,
  readSkillDisclosure,
  revokeSkill,
  setSkillActiveVersion,
} from "../capabilities/skills/store.ts";

export {
  confirmRoutineDraft,
  createOrUpdateRoutineDraft,
  createRoutineWithGovernance,
  formatUtcInTimezone,
  listRoutineDraftsForConversation,
  listRoutines,
  parseNaturalLanguageRoutine,
  parseRoutinePrecheck,
  pauseRoutine,
  resumeRoutine,
  type RoutineDraftView,
  type RoutinePrecheckSpec,
  type RoutineScheduleSpec,
  type RoutineSkipCondition,
} from "../capabilities/timers/routines.ts";

export { listManagedFileImportsForConversation } from "../capabilities/workspace/importer.ts";


import type { AegisHostRuntime } from "./harness.ts";
import type { ShadowRecording } from "./shadow-replay.ts";
import {
  candidateBatchInput, candidateReplayInput, candidateView, changeCandidateVersion, createSkillCandidate, editSkillCandidate,
  listSkillCandidates, recordCandidateReplay, SkillCandidateError,
} from "../capabilities/skills/candidates.ts";

export { SkillCandidateError };

export function skillCandidateConsole(host: AegisHostRuntime, principalId: string, scopeId: string) {
  const db = host.govDb;
  const actor = { principalId, scopeId, runtimeEpoch: host.runtimeEpoch };
  const canManage = principalId === (host.config.defaultPrincipalId ?? "owner");
  const markers = () => host.config.vault.registeredSlotMarkersForAudit();
  const review = ({ sourceConversationId, ...candidate }: ReturnType<typeof candidateView>) => {
    const source = { ...actor, conversationId: sourceConversationId };
    const canReviewShadow = host.canReviewShadowSource(source);
    if (!canReviewShadow && !host.canReviewCandidateDraftSource(source)) {
      const state = candidate.state === "DRAFT" || candidate.state === "SHADOW_VERIFIED"
        ? "DISCLOSURE_RESTRICTED" as const : candidate.state;
      return { ...candidate, state, body: null, steps: [], originalToolCalls: null, matchedShadowRunId: null,
        shadowRuns: [], shadowBatches: [], eligible: false };
    }
    const runs = canReviewShadow ? db.prepare(`
      SELECT s.shadow_run_id FROM shadow_runs s WHERE s.runtime_epoch = ? AND s.principal_id = ? AND s.scope_id = ?
        AND s.candidate_sha256 = ? AND NOT EXISTS (SELECT 1 FROM shadow_batch_branches b WHERE b.shadow_run_id = s.shadow_run_id)
        ORDER BY s.rowid DESC LIMIT 8
    `).all(actor.runtimeEpoch, principalId, scopeId, candidate.digest).flatMap(({ shadow_run_id }) => {
      const run = host.reviewShadow({ ...actor, runId: String(shadow_run_id), candidateSha256: candidate.digest });
      return run ? [run] : [];
    }) : [];
    const batchMatch = candidate.matchedShadowRunId && db.prepare(`SELECT b.control_version FROM shadow_batch_branches br
      JOIN shadow_recordings r USING(recording_id) JOIN shadow_batch_runs b USING(batch_id) WHERE br.shadow_run_id = ?`).get(candidate.matchedShadowRunId);
    const verified = (!batchMatch || batchMatch.control_version === candidate.activeVersion) && candidate.matchedShadowRunId && host.reviewShadow({
      ...actor, runId: candidate.matchedShadowRunId, candidateSha256: candidate.digest,
    })?.comparison?.passed === true;
    return { ...candidate, shadowRuns: runs, shadowBatches: canReviewShadow
      ? host.reviewShadowBatches({ ...actor, candidateSha256: candidate.digest }) : [],
      eligible: canManage && Boolean(verified) && candidate.state === "SHADOW_VERIFIED" && !candidate.revoked };
  };
  return {
    list: () => {
      const { candidates, runs } = listSkillCandidates(db, actor);
      return { candidates: candidates.map(review), runs, replayAvailable: host.shadowReplayAvailable,
        batchAvailable: host.shadowBatchAvailable, draftingAvailable: canManage && host.skillDraftingAvailable, canManage };
    },
    create: (skillId: string, runId: string) => review(createSkillCandidate(db, actor, skillId, runId, markers())),
    edit: (id: string, digest: string, body: string) => review(editSkillCandidate(db, actor, id, digest, body, markers())),
    draft: async (id: string, digest: string, hint: string) => {
      if (!canManage) throw new SkillCandidateError(403, "candidate_management_forbidden");
      try {
        return review(await host.draftCandidate(actor, id, digest, hint));
      } catch (error) {
        if (error instanceof SkillCandidateError) throw error;
        const code = error instanceof Error && error.message.startsWith("candidate_") ? error.message : "candidate_summary_failed";
        throw new SkillCandidateError(code === "candidate_summary_disclosure_denied" ? 403 : 409, code);
      }
    },
    batch: async (id: string, digest: string, runIds: string[]) => {
      if (!host.shadowBatchAvailable) throw new SkillCandidateError(409, "shadow_model_unavailable");
      const input = candidateBatchInput(db, actor, id, digest, runIds, markers());
      let result;
      try {
        result = await host.replayShadowBatch(input);
      } catch (error) {
        const code = error instanceof Error && error.message.startsWith("shadow_") ? error.message : "shadow_batch_failed";
        throw new SkillCandidateError(code === "shadow_forbidden" ? 403 : 409, code);
      }
      const current = candidateBatchInput(db, actor, id, digest, runIds, markers());
      if (current.controlVersion !== input.controlVersion) throw new SkillCandidateError(409, "candidate_version_conflict");
      const original = result.treatment.find((branch) => branch.runId === input.sourceRunId);
      if (original && result.treatment.every((branch) => branch.passed)) {
        return review(recordCandidateReplay(db, actor, id, digest, original.shadowRunId));
      }
      return review(candidateView(db, actor, id));
    },
    replay: async (id: string, digest: string) => {
      if (!host.shadowReplayAvailable) throw new SkillCandidateError(409, "shadow_model_unavailable");
      const input = candidateReplayInput(db, actor, id, digest, markers());
      const steps = input.steps.slice(0, 20).flatMap<ShadowRecording["steps"][number]>(({ toolClass }) => {
        switch (toolClass) {
          case "workspace_read": return [{ tool: "workspace_read_file", request: { path: "synthetic.txt" }, result: "available" }];
          case "workspace_list": return [{ tool: "workspace_list_files", request: {}, result: "available" }];
          case "mail_list": return [{ tool: "mail_list_recent", request: { limit: 1 }, result: "available" }];
          default: return [];
        }
      });
      if (steps.length === 0 || steps.length !== input.steps.length || steps.length !== input.originalToolCalls) {
        throw new SkillCandidateError(409, "shadow_recording_incomplete");
      }
      let result;
      try {
        result = await host.replayShadow({
          ...actor, parentConversationId: input.parentConversationId, forkEntryId: input.forkEntryId, candidateSha256: digest, recording: { steps },
          instructions: input.instructions + "\n\nSynthetic replay requests: " +
            JSON.stringify(steps.map(({ tool, request }) => ({ tool, request }))),
        });
      } catch (error) {
        if (error instanceof Error && error.message.startsWith("shadow_")) {
          throw new SkillCandidateError(error.message === "shadow_forbidden" ? 403 : 409, error.message);
        }
        throw error;
      }
      return review(recordCandidateReplay(db, actor, id, digest, result.runId));
    },
    change: (input: { candidateId: string; action: "promote" | "rollback"; expectedDigest: string;
      expectedVersion: number; operationKey: string; now: number }) => changeCandidateVersion(db, actor, {
      ...input, canManageSkills: canManage, markers: markers(),
      shadowPassed: (runId) => host.reviewShadow({ ...actor, runId, candidateSha256: input.expectedDigest })?.comparison?.passed === true,
    }),
  };
}

export { readWorkspaceFile } from "../capabilities/workspace/reader.ts";
