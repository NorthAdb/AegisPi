import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { hasConversationAccess, hasActiveScopeAccess } from "../governance/access.ts";
import { type ScopeRow } from "../governance/approvals.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { hasProductionConversation } from "../governance/conversation-authority.ts";
import { CustomMcpError, CustomMcpSettings, type CustomMcpServer } from "../governance/custom-mcp.ts";
import { withImmediateTx, writeAuditEvent } from "../governance/db.ts";
import { getMcpToolPin } from "../governance/mcp-pin.ts";
import { verifyProposalSourcesReadAuthorized } from "../governance/policy.ts";
import { ControlledMcpBridge, type ControlledMcpTool } from "./mcp-bridge.ts";

export { CustomMcpError };

export type CustomMcpAuthority = { runtimeEpoch: string; conversationId: string; principalId: string; scopeId: string };
export type CustomMcpSelection = {
  bridge: ControlledMcpBridge; server: CustomMcpServer; tool: ControlledMcpTool; name: string; target: string; configurationHash: string;
};

function toolName(id: string, name: string) {
  return "mcp_" + id + "__" + name;
}

export function isCustomMcpServerId(id: string) { return id.startsWith("custom-"); }
export function isCustomMcpToolName(name: string) { return name.startsWith("mcp_custom-"); }

type CustomMcpRegistryConfig = {
  db: DatabaseSync; dataDir: string; principalId: string; scopeId: string;
  now: () => number; guard: (text: string) => void;
};

export class CustomMcpRegistry {
  readonly #config: CustomMcpRegistryConfig;
  readonly #settings: CustomMcpSettings;
  readonly #live = new Map<string, ControlledMcpBridge>();
  #published = new Map<string, CustomMcpSelection>();
  #queue: Promise<unknown> = Promise.resolve();
  #closed = false;
  #listener: ((tools: CustomMcpSelection[]) => void) | undefined;

  constructor(config: CustomMcpRegistryConfig) {
    this.#config = config;
    this.#settings = new CustomMcpSettings(config.db, config.dataDir, config.guard);
  }

  onChanged(listener: (tools: CustomMcpSelection[]) => void) {
    this.#listener = listener;
  }

  list() {
    return this.#settings.list().map((server) => ({ ...server, ...this.#live.get(server.serverId)?.state }));
  }

  #serialize<T>(fn: () => Promise<T>) {
    if (this.#closed) return Promise.reject(new CustomMcpError("mcp_registry_closed", 409));
    const result = this.#queue.then(fn);
    this.#queue = result.catch(() => {});
    return result;
  }

  #scope() {
    return this.#config.db.prepare("SELECT * FROM scopes WHERE scope_id=?").get(this.#config.scopeId) as ScopeRow | undefined;
  }

  #eligible(selection: CustomMcpSelection) {
    const { db, principalId, scopeId } = this.#config;
    const approval = getMcpToolPin(db, selection.server.serverId, selection.tool.name);
    const scope = this.#scope();
    return approval?.state === "APPROVED" && approval.schema_sha256 === selection.tool.schemaSha256 &&
      Boolean(scope && hasActiveScopeAccess(db, scopeId, principalId) &&
        (JSON.parse(scope.allowed_tools_json) as string[]).includes(selection.name));
  }

  #publish() {
    if (this.#closed) return;
    const next = new Map<string, CustomMcpSelection>();
    for (const server of this.#settings.list()) {
      const bridge = this.#live.get(server.serverId);
      if (!bridge || !server.enabled || !bridge.state.binarySha256) continue;
      const configurationHash = sha256Hex(canonicalJson({ serverId: server.serverId, revision: server.revision,
        riskMode: server.riskMode, binarySha256: bridge.state.binarySha256 }));
      for (const tool of bridge.approvedTools()) {
        const name = toolName(server.serverId, tool.name);
        const selection = { bridge, server, tool, name, configurationHash, target: "mcp:" + server.serverId + ":" + tool.name };
        if (this.#eligible(selection)) next.set(name, selection);
      }
    }
    // Retain publication order for existing definitions and append discoveries.
    const ordered = [...this.#published.keys(), ...next.keys()].flatMap((name, index, names) =>
      names.indexOf(name) === index && next.has(name) ? [next.get(name)!] : []);
    const changed = ordered.length !== this.#published.size || ordered.some((selection) => {
      const previous = this.#published.get(selection.name);
      return !previous || previous.tool.schemaSha256 !== selection.tool.schemaSha256 ||
        previous.configurationHash !== selection.configurationHash;
    });
    this.#published = new Map(ordered.map((selection) => [selection.name, selection]));
    if (changed) this.#listener?.(ordered);
  }

  async #disconnect(id: string, publish = true) {
    const bridge = this.#live.get(id);
    this.#live.delete(id);
    if (publish) this.#publish();
    await bridge?.close();
  }

  async #connect(id: string) {
    const server = this.#settings.get(id);
    if (!server) throw new CustomMcpError("mcp_server_missing", 404);
    if (!server.enabled) throw new CustomMcpError("mcp_server_disabled", 409);
    await this.#disconnect(id, false);
    let env: Record<string, string>;
    try { env = this.#settings.credentials(id); }
    catch {
      this.#publish();
      throw new CustomMcpError("mcp_credentials_unavailable", 409);
    }
    const cwd = path.join(this.#config.dataDir, "custom-mcp", id);
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const bridge: ControlledMcpBridge = new ControlledMcpBridge({ server, env, cwd, govDb: this.#config.db, now: this.#config.now,
      guard: (text) => this.#settings.guard(id, text, env),
      onChanged: () => { if (this.#live.get(id) === bridge) this.#publish(); } });
    this.#live.set(id, bridge);
    const state = await bridge.connect();
    this.#publish();
    return state;
  }

  connect(id: string) { return this.#serialize(() => this.#connect(id)); }

  async reconnectEnabled() {
    return this.#serialize(async () => {
      const results = [];
      for (const server of this.#settings.list().filter((item) => item.enabled)) {
        try { results.push({ serverId: server.serverId, ...await this.#connect(server.serverId) }); }
        catch (error) { results.push({ serverId: server.serverId, connected: false,
          code: error instanceof CustomMcpError ? error.message : "mcp_connect_failed" }); }
      }
      return results;
    });
  }

  save(input: unknown, actor: string, id?: string) {
    return this.#serialize(async () => {
      const server = this.#settings.save(input, actor, this.#config.now(), id);
      if (id) await this.#disconnect(id);
      return server;
    });
  }

  delete(id: string, actor: string) {
    return this.#serialize(async () => {
      this.#settings.delete(id, actor, this.#config.now());
      await this.#disconnect(id);
    });
  }

  async canApprove(id: string, name: string) {
    const server = this.#settings.get(id);
    const bridge = this.#live.get(id);
    if (!server?.enabled || !bridge) return false;
    try { await bridge.refresh(); } catch { return false; }
    return this.#live.get(id) === bridge && bridge.canApproveTool(name) && this.#scope()?.cancelled === 0;
  }

  pinChanged(id: string, name: string, approved: boolean) {
    const { db, scopeId, principalId, now } = this.#config;
    const label = toolName(id, name);
    const target = "mcp:" + id + ":" + name;
    const scope = this.#scope();
    if (scope && hasActiveScopeAccess(db, scopeId, principalId)) {
      const tools = new Set(JSON.parse(scope.allowed_tools_json) as string[]);
      const targets = new Set(JSON.parse(scope.allowed_targets_json) as string[]);
      const change = approved ? (!tools.has(label) || !targets.has(target)) : tools.has(label) || targets.has(target);
      if (change) withImmediateTx(db, () => {
        if (approved) { tools.add(label); targets.add(target); }
        else { tools.delete(label); targets.delete(target); }
        db.prepare("UPDATE scopes SET allowed_tools_json=?, allowed_targets_json=? WHERE scope_id=?")
          .run(JSON.stringify([...tools]), JSON.stringify([...targets]), scopeId);
        writeAuditEvent(db, { entityType: "scope", entityId: scopeId, eventKey: randomUUID(), occurredAt: now(),
          eventType: approved ? "custom_mcp_tool_scope_granted" : "custom_mcp_tool_scope_revoked", details: { name: label, target, principalId } });
      });
    }
    this.#publish();
  }

  authorized(auth: CustomMcpAuthority) {
    return !this.#closed && auth.principalId === this.#config.principalId && auth.scopeId === this.#config.scopeId &&
      hasConversationAccess(this.#config.db, auth) && hasProductionConversation(this.#config.db, auth) &&
      verifyProposalSourcesReadAuthorized(this.#config.db, auth).ok;
  }

  select(name: string, auth: CustomMcpAuthority) {
    const selection = this.#published.get(name);
    if (!selection || !this.authorized(auth) || !this.#eligible(selection) ||
        !selection.bridge.selectedTool(selection.tool.name, selection.tool.schemaSha256)) return undefined;
    return selection;
  }

  guardArguments(selection: CustomMcpSelection, args: unknown) {
    const encoded = canonicalJson(args);
    if (Buffer.byteLength(encoded) > 16 * 1024) throw new CustomMcpError("mcp_input_too_large");
    selection.bridge.guardText(encoded);
  }

  async close() {
    this.#closed = true;
    await this.#queue;
    await Promise.allSettled([...this.#live.values()].map((bridge) => bridge.close()));
    this.#live.clear();
    this.#published.clear();
  }
}
