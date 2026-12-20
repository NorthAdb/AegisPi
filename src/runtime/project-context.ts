import type { createProjectStore } from "../governance/project-store.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";

type Project = ReturnType<ReturnType<typeof createProjectStore>["get"]>;

// Local projection only. Exclude timeline metadata and unverified excerpts.
// Its digest identifies the fields, never an authorization to send them.
export function projectContext(project: Project) {
  const entries = project.entries
    .filter(e => !e.linked && e.origin !== "external_claim" && e.status === "confirmed" &&
      (e.kind === "constraint" || e.kind === "decision"))
    .sort((a,b) => a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0)
    .map(({entryId,version,kind,body,reason,conditions,match}) =>
      ({entryId,version,kind,body,reason,conditions,match}));
  const data = {name:project.name, goal:project.goal, entries};
  return { ...data, digest:sha256Hex(canonicalJson([project.projectId,data])) };
}
