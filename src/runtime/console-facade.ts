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
  cancelTodoDraft,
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
export { readWorkspaceFile } from "../capabilities/workspace/reader.ts";
