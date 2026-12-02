import { randomUUID } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { withImmediateTx, writeAuditEvent } from "./db.ts";
import { listMcpServerPins, pinMcpServerBinary, sha256File } from "./mcp-pin.ts";
import { openOperatorCredentials } from "./operator-credentials.ts";

const serverIdPattern = /^custom-[a-z0-9](?:[a-z0-9-]{0,19}[a-z0-9])?$/;
const environmentKey = /^[A-Z][A-Z0-9_]{0,63}$/;
const forbiddenEnv = /^(?:AEGISPI_|NODE_|NPM_|LD_|DYLD_|SYSTEMROOT$|WINDIR$|PATH$|PATHEXT$|COMSPEC$|TEMP$|TMP$|HOME$|USERPROFILE$|PSMODULEPATH$)/;

type CustomMcpRow = { server_id: string; display_name: string; command: string; command_sha256: string; args_json: string;
  pinned_artifact_path: string; env_keys_json: string; credential_refs_json: string;
  risk_mode: "read_only" | "approved_write"; enabled: number; created_at: number; updated_at: number };
type CredentialChange = Record<string, string | null>;
export type CustomMcpServer = ReturnType<typeof publicServer>;

export class CustomMcpError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(code: string, status: 400 | 403 | 404 | 409 = 400) {
    super(code);
    this.status = status;
  }
}

function publicServer(row: CustomMcpRow) {
  return { serverId: row.server_id, displayName: row.display_name, command: row.command, args: JSON.parse(row.args_json) as string[],
    pinnedArtifactPath: row.pinned_artifact_path, envKeys: JSON.parse(row.env_keys_json) as string[], riskMode: row.risk_mode,
    enabled: row.enabled === 1, revision: row.updated_at, commandSha256: row.command_sha256 };
}

function canonicalExecutable(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 1024 || !path.isAbsolute(raw) ||
      raw.startsWith("\\") || /[\x00-\x1f]/.test(raw)) throw new CustomMcpError("mcp_absolute_local_artifact_required");
  const full = path.resolve(raw);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(full);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 ||
        path.relative(full, realpathSync.native(full)) !== "") throw new Error();
  } catch { throw new CustomMcpError("mcp_artifact_unavailable"); }
  if (info.size <= 0 || info.size > 128 * 1024 * 1024) throw new CustomMcpError("mcp_artifact_size");
  return full;
}

export function verifyCustomMcpLaunch(command: unknown, artifact: unknown, args: unknown) {
  const executable = canonicalExecutable(command);
  const target = canonicalExecutable(artifact || executable);
  if (!Array.isArray(args) || args.length > 32 ||
      !args.every((item) => typeof item === "string" && item.length <= 1024 && !/[\x00-\x1f]/.test(item))) {
    throw new CustomMcpError("mcp_args_invalid");
  }
  if (process.platform === "win32" && !/\.exe$/i.test(executable) ||
      /^(?:cmd|(?:pwsh|powershell)(?:_ise)?|wscript|cscript|mshta|rundll32|regsvr32|bash|sh|wsl)(?:\.exe)?$/i.test(path.basename(executable))) {
    throw new CustomMcpError("mcp_shell_launch_denied");
  }
  const isHostNode = path.relative(process.execPath, executable) === "";
  if (isHostNode || target !== executable) {
    if (!isHostNode || !/\.(?:cjs|mjs|js)$/i.test(target) || args[0] !== target) {
      throw new CustomMcpError("mcp_wrapper_requires_pinned_node_script");
    }
  }
  return { command: executable, pinnedArtifactPath: target, args: [...args] as string[] };
}

function requireCredentialChanges(raw: unknown): CredentialChange {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length > 16) {
    throw new CustomMcpError("mcp_env_invalid");
  }
  const fields = Object.entries(raw);
  if (!fields.every(([key, value]) => environmentKey.test(key) && !forbiddenEnv.test(key) &&
      (value === null || typeof value === "string" && value.length > 0 && value.length <= 4096 && !value.includes("\0")))) {
    throw new CustomMcpError("mcp_env_invalid");
  }
  return Object.fromEntries(fields);
}

export class CustomMcpSettings {
  readonly #db: DatabaseSync;
  readonly #credentials: ReturnType<typeof openOperatorCredentials>;
  readonly #guard: (value: string) => void;
  constructor(db: DatabaseSync, dataDir: string, guard: (value: string) => void) {
    this.#db = db;
    this.#credentials = openOperatorCredentials(dataDir);
    this.#guard = guard;
  }

  #read(id: string) {
    return this.#db.prepare("SELECT * FROM custom_mcp_servers WHERE server_id = ?").get(id) as CustomMcpRow | undefined;
  }

  list() {
    return (this.#db.prepare("SELECT * FROM custom_mcp_servers ORDER BY created_at, server_id").all() as CustomMcpRow[])
      .map(publicServer);
  }

  get(id: string) {
    const record = this.#read(id);
    return record && publicServer(record);
  }

  credentials(id: string) {
    const row = this.#read(id);
    if (!row || row.enabled !== 1) throw new CustomMcpError("mcp_server_disabled", 409);
    const refs = JSON.parse(row.credential_refs_json) as Record<string, string>;
    return Object.fromEntries(Object.entries(refs).map(([key, ref]) => [key, this.#credentials.resolve(ref)]));
  }

  save(raw: unknown, actor: string, now: number, id?: string) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new CustomMcpError("mcp_settings_invalid");
    const data = raw as Record<string, unknown>;
    if (Object.keys(data).some((key) => !["serverId", "displayName", "command", "args", "pinnedArtifactPath",
      "riskMode", "enabled", "credentialEnv"].includes(key))) throw new CustomMcpError("mcp_settings_invalid");
    const before = id === undefined ? undefined : this.#read(id);
    if (id !== undefined && !before) throw new CustomMcpError("mcp_server_missing", 404);
    const current = before && publicServer(before);
    const serverId = id ?? data["serverId"] ?? "custom-" + randomUUID().replaceAll("-", "").slice(0, 12);
    if (typeof serverId !== "string" || !serverIdPattern.test(serverId) || (data["serverId"] !== undefined && data["serverId"] !== serverId)) {
      throw new CustomMcpError("mcp_server_id_invalid");
    }
    const serverPin = listMcpServerPins(this.#db).find((entry) => entry.server_id === serverId);
    if (!before && (serverPin || this.list().length >= 12)) throw new CustomMcpError("mcp_server_id_unavailable", 409);
    const displayName = data["displayName"] ?? current?.displayName;
    const riskMode = data["riskMode"] ?? current?.riskMode ?? "read_only";
    const enabled = data["enabled"] ?? current?.enabled ?? true;
    if (typeof displayName !== "string" || !displayName.trim() || displayName.length > 80 || /[\p{Cc}\p{Cf}]/u.test(displayName) ||
        (riskMode !== "read_only" && riskMode !== "approved_write") || typeof enabled !== "boolean") {
      throw new CustomMcpError("mcp_settings_invalid");
    }
    const launchChange = data["command"] !== undefined || data["pinnedArtifactPath"] !== undefined || data["args"] !== undefined;
    const launch = !launchChange && current ? current :
      verifyCustomMcpLaunch(data["command"] ?? current?.command, data["pinnedArtifactPath"] ?? current?.pinnedArtifactPath,
        data["args"] ?? current?.args ?? []);
    if (current && (current.command !== launch.command || current.pinnedArtifactPath !== launch.pinnedArtifactPath ||
        JSON.stringify(current.args) !== JSON.stringify(launch.args))) throw new CustomMcpError("mcp_launch_binding_immutable", 409);
    const changes = requireCredentialChanges(data["credentialEnv"]);
    const clear = [displayName, launch.command, launch.pinnedArtifactPath, ...launch.args];
    const oldRefs = before ? JSON.parse(before.credential_refs_json) as Record<string, string> : {};
    const newRefs = { ...oldRefs };
    const verifyCleartext = (value: string, secret: string) => {
      if (value.includes(secret) || value.includes(encodeURIComponent(secret)) || value.includes(Buffer.from(secret).toString("base64"))) {
        throw new CustomMcpError("mcp_secret_in_configuration");
      }
    };
    for (const value of clear) {
      this.#guard(value);
      if (/\bBearer\s+\S|(?:^|[?&])(?:key|token|password|secret)=|^--?(?:api[-_]?key|token|password|secret|credential)(?:=|$)/i.test(value)) {
        throw new CustomMcpError("mcp_secret_in_configuration");
      }
      for (const secret of Object.values(changes)) if (secret) verifyCleartext(value, secret);
    }
    const nextRefs = new Set([...Object.keys(oldRefs), ...Object.keys(changes)].filter((key) => changes[key] !== null));
    if (nextRefs.size > 16) throw new CustomMcpError("mcp_env_invalid");

    try {
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) delete newRefs[key];
        else {
          this.#guard(value);
          newRefs[key] = this.#credentials.save(value);
        }
      }
      if (!before) {
        const digest = sha256File(launch.pinnedArtifactPath);
        pinMcpServerBinary(this.#db, { serverId, executablePath: launch.pinnedArtifactPath, executableSha256: digest,
          command: launch.command, args: launch.args, readOnlyMode: riskMode === "read_only", approvedBy: actor, now });
      }
      withImmediateTx(this.#db, () => {
        this.#db.prepare("INSERT INTO custom_mcp_servers(server_id,display_name,command,command_sha256,args_json,pinned_artifact_path,env_keys_json," +
          "credential_refs_json,risk_mode,enabled,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) " +
          "ON CONFLICT(server_id) DO UPDATE SET display_name=excluded.display_name,env_keys_json=excluded.env_keys_json," +
          "credential_refs_json=excluded.credential_refs_json,risk_mode=excluded.risk_mode,enabled=excluded.enabled,updated_at=excluded.updated_at")
          .run(serverId, displayName.trim(), launch.command, before?.command_sha256 ?? sha256File(launch.command),
            JSON.stringify(launch.args), launch.pinnedArtifactPath,
            JSON.stringify(Object.keys(newRefs).sort()), JSON.stringify(newRefs), riskMode, Number(enabled),
            now, Math.max(now, (before?.updated_at ?? 0) + 1));
        if (before && before.risk_mode !== riskMode) {
          this.#db.prepare("UPDATE mcp_server_pins SET read_only_mode=? WHERE server_id=?").run(Number(riskMode === "read_only"), serverId);
          this.#db.prepare("UPDATE mcp_tool_pins SET state='QUARANTINED', reason='server_risk_mode_changed', present_in_last_list=0, updated_at=? " +
            "WHERE server_id=? AND state <> 'REVOKED'").run(now, serverId);
        }
        writeAuditEvent(this.#db, { entityType: "mcp_server", entityId: serverId, eventKey: randomUUID(), occurredAt: now,
          eventType: before ? "custom_mcp_server_updated" : "custom_mcp_server_registered",
          details: { principalId: actor, enabled, riskMode } });
      });
    } catch (error) {
      for (const [key, ref] of Object.entries(newRefs)) if (ref !== oldRefs[key]) this.#credentials.discard(ref);
      if (!before) this.#db.prepare("DELETE FROM mcp_server_pins WHERE server_id=?").run(serverId);
      if (error instanceof CustomMcpError) throw error;
      throw new CustomMcpError("mcp_settings_write_failed");
    }
    for (const [key, ref] of Object.entries(oldRefs)) if (ref !== newRefs[key]) this.#credentials.discard(ref);
    return this.get(serverId)!;
  }

  delete(id: string, actor: string, now: number) {
    const row = this.#read(id);
    if (!row) throw new CustomMcpError("mcp_server_missing", 404);
    withImmediateTx(this.#db, () => {
      this.#db.prepare("DELETE FROM custom_mcp_servers WHERE server_id=?").run(id);
      this.#db.prepare("UPDATE mcp_tool_pins SET state='REVOKED',reason='server_removed',present_in_last_list=0,updated_at=? WHERE server_id=?").run(now, id);
      writeAuditEvent(this.#db, { entityType: "mcp_server", entityId: id, eventKey: randomUUID(), eventType: "custom_mcp_server_removed",
        occurredAt: now, details: { principalId: actor } });
    });
    for (const ref of Object.values(JSON.parse(row.credential_refs_json) as Record<string, string>)) this.#credentials.discard(ref);
  }

  guard(id: string, content: string, environment?: Record<string, string>) {
    this.#guard(content);
    for (const secret of Object.values(environment ?? this.credentials(id))) {
      if (content.includes(secret) || content.includes(encodeURIComponent(secret)) || content.includes(Buffer.from(secret).toString("base64"))) {
        throw new CustomMcpError("mcp_secret_detected");
      }
    }
  }
}
