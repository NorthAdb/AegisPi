import { rejectWebSecret } from "../capabilities/web/reader.ts";
import { CREDENTIAL_REDACTION } from "../governance/leak-scanner.ts";
import { createProjectStore, ProjectError, type ProjectAction, type ProjectCommand } from "../governance/project-store.ts";
import { sanitizeConversationText } from "./conversation-transcript.ts";
import type { AegisHostRuntime } from "./harness.ts";

export { ProjectError };

const actions: Record<"list" | "detail" | "save", ProjectAction[]> = {
  list: ["list", "read"],
  detail: ["read"],
  save: ["create", "edit", "archive", "restore", "entries", "read"],
};

export function projectConsole(host: AegisHostRuntime, principalId: string, current: () => boolean,
  consoleSecrets: readonly string[], operation: keyof typeof actions, input: unknown) {
  const owner = { principalId, scopeId: host.config.defaultScopeId ?? "scope:default" };
  const store = createProjectStore(host.govDb, (target, action) =>
    target.principalId === principalId && target.scopeId === owner.scopeId && actions[operation].includes(action) && current());
  const invalid = () => new ProjectError(400, "invalid_project_input");
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid();
  if (operation === "list") {
    if (Object.keys(input).length) throw invalid();
    return { projects: store.list(owner) };
  }
  if (operation === "detail") {
    if (Object.keys(input).length !== 1 || !("projectId" in input) || typeof input.projectId !== "string" ||
        !/^project_[a-f0-9]{32}$/.test(input.projectId)) throw invalid();
    return { project: store.get(owner, input.projectId) };
  }
  const config = host.config;
  const markers = [...config.vault.registeredSecretMarkersForAudit(), ...consoleSecrets,
    ...(config.consoleCredentials?.values() ?? [])];
  function guard(value: unknown, key = "", depth = 0) {
    if (depth > 6) throw invalid();
    if (value && typeof value === "object") {
      for (const [name, item] of Object.entries(value)) guard(item, name, depth + 1);
    } else if (typeof value === "string") {
      try {
        config.webSearch?.guard(value);
        rejectWebSecret(value, markers);
      } catch { throw new ProjectError(400, "project_sensitive_data"); }
      // Generated IDs contain 32 hexadecimal characters and are not prose.
      if ((key === "projectId" && /^project_[a-f0-9]{32}$/.test(value)) ||
          (key === "entryId" && /^entry_[a-f0-9]{32}$/.test(value))) return;
      if (value.includes(CREDENTIAL_REDACTION) || sanitizeConversationText(value, []) !== value)
        throw new ProjectError(400, "project_sensitive_data");
    }
  }
  guard(input);
  return store.save(owner, input as ProjectCommand);
}
