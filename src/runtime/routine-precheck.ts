import { canonicalCaptureUrl } from "../capabilities/cognitive/capture.ts";
import { parseRssFeed, RSS_XML_BYTES } from "../capabilities/cognitive/rss-parser.ts";
import { fetchWebPage, rejectWebSecret } from "../capabilities/web/reader.ts";
import { parseWebUrl, readWebResponse, type WebHttpFixture } from "../capabilities/web/http.ts";
import { createCognitiveStore } from "../governance/cognitive-store.ts";
import type { DatabaseSync } from "node:sqlite";
import { readImapMessageReadOnly, type ImapEndpointConfig } from "../capabilities/mail/imap-client.ts";
import type { RoutinePrecheckSpec, RoutineRow } from "../capabilities/timers/routines.ts";
import { isWorkspaceReadablePath, statOperatorWorkspaceFile, validateWorkspaceReadRoot } from "../capabilities/workspace/reader.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { HostCredentialVault } from "../governance/credentials.ts";
import { checkSourceReadAuthorized, workspacePathMatchesRule } from "../governance/policy.ts";
import type { GitHubMcpBridge } from "./mcp-bridge.ts";

type WebPrecheck = { kind: "rss_feed_delta" | "web_content_delta"; url: string };
type WebPrecheckOptions = { fixture?: WebHttpFixture; guard: (value: string) => void; signal: AbortSignal };

export async function fetchRoutineWebDelta(request: WebPrecheck, options: WebPrecheckOptions) {
  if (request.kind === "rss_feed_delta") {
    const response = await readWebResponse(parseWebUrl(request.url), {
      signal: options.signal, fixture: options.fixture, xml: true, maxBodyBytes: RSS_XML_BYTES, maxRedirects: 3,
      headers: { accept: "application/atom+xml, application/rss+xml, application/rdf+xml, application/xml, text/xml" },
      checkUrl: (url) => options.guard(url.href),
    });
    if (response.status < 200 || response.status > 299 || response.truncated) throw new Error("precheck_failed");
    options.guard(response.body);
    const entries = parseRssFeed(response.body).flatMap((entry) => {
      if (!entry.url) return [entry];
      try { return [{ ...entry, url: canonicalCaptureUrl(parseWebUrl(entry.url, new URL(response.url)).href) }]; }
      catch { return []; }
    });
    const ids = [...new Set(entries.map(({ id, url }) => canonicalJson([id.trim(), url])))].sort();
    return { kind: request.kind, hash: sha256Hex(canonicalJson(ids)), entries } as const;
  }
  const page = await fetchWebPage(request.url, { ...options, maxTextBytes: 65536, preferArticle: true, fullTextDigest: true });
  if (page.status < 200 || page.status > 299 || !page.text || !page.contentDigest) throw new Error("precheck_failed");
  return { kind: request.kind, hash: page.contentDigest, page } as const;
}

type ImapDeltaConfig = { db: DatabaseSync; vault: HostCredentialVault; now: () => number; imap: () => ImapEndpointConfig | null };

export async function fetchRoutineImapDelta(config: ImapDeltaConfig, auth: { principalId: string; scopeId: string },
  signal: AbortSignal, grok = false) {
  const endpoint = config.imap();
  if (!endpoint) throw new Error("precheck_unavailable");
  const destination = (value: ImapEndpointConfig) => [value.host, value.port, value.servername, value.username,
    value.mailbox, value.credentialSlotId, value.operatorConnectionId ?? null];
  const assertAuthorized = () => {
    signal.throwIfAborted();
    const current = config.imap();
    if (!current || canonicalJson(destination(current)) !== canonicalJson(destination(endpoint)) ||
        !checkSourceReadAuthorized(config.db, { ...auth, sourceType: "imap", resourceId: `imap:${endpoint.mailbox}`,
          operation: "read", operatorConnectionId: endpoint.operatorConnectionId }).ok) throw new Error("precheck_denied");
  };
  assertAuthorized();
  const result = await readImapMessageReadOnly({ ...auth, govDb: config.db, vault: config.vault,
    endpoint, unreadUidOnly: true, unreadGrokBriefings: grok, signal, now: config.now() });
  assertAuthorized();
  if (!result.ok || !result.readOnlyExamine || !result.uidValidity || result.unreadUid === undefined) {
    throw new Error("precheck_failed");
  }
  const identity = sha256Hex(canonicalJson([...destination(endpoint), result.uidValidity]));
  return { hash: `imap:${identity}:${result.unreadUid}`, identity, endpoint, uidValidity: result.uidValidity,
    unreadUids: result.unreadUids ?? [], assertAuthorized };
}

export function createRoutinePrecheck(config: {
  db: DatabaseSync;
  vault: HostCredentialVault;
  now: () => number;
  imap: () => ImapEndpointConfig | null;
  github: () => GitHubMcpBridge | null;
  workspaceRoot?: string;
  workspaceProtectedDataDir?: string;
  workspacePaths?: readonly string[];
  webFixture?: WebHttpFixture;
}) {
  return async (spec: RoutinePrecheckSpec, routine: RoutineRow, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    const auth = { principalId: routine.principal_id, scopeId: routine.scope_id };
    const active = () => hasActiveScopeAccess(config.db, auth.scopeId, auth.principalId);
    if (!active()) throw new Error("precheck_denied");
    if (spec.kind === "workspace_mtime_delta") {
      const path = spec.path.replaceAll("\\", "/");
      const allowed = (relative: string) => (!config.workspacePaths || config.workspacePaths.some((rule) => workspacePathMatchesRule(relative, rule))) &&
        checkSourceReadAuthorized(config.db, { ...auth, sourceType: "workspace", resourceId: "workspace",
          operation: "read", path: relative }).ok;
      if (!config.workspaceRoot || !allowed(path)) throw new Error("precheck_denied");
      const root = validateWorkspaceReadRoot(config.workspaceRoot);
      if (!isWorkspaceReadablePath(root, path, config.workspaceProtectedDataDir)) throw new Error("precheck_denied");
      const result = statOperatorWorkspaceFile(root, path);
      signal.throwIfAborted();
      if (!allowed(result.relPath)) throw new Error("precheck_denied");
      return sha256Hex(canonicalJson([root, result]));
    }
    if (spec.kind === "imap_unread_delta") {
      return (await fetchRoutineImapDelta(config, auth, signal)).hash;
    }
    if ("sourceId" in spec) {
      const repository = createCognitiveStore(config.db);
      const source = repository.getRadarSource(auth, spec.sourceId);
      if (!source?.enabled || source.kind !== (spec.kind === "rss_feed_delta" ? "rss" : "web_sentinel")) {
        throw new Error("precheck_denied");
      }
      const guard = (value: string) => rejectWebSecret(value, config.vault.registeredSecretMarkersForAudit());
      const result = await fetchRoutineWebDelta({ kind: spec.kind, url: source.url_or_query }, {
        signal, fixture: config.webFixture, guard,
      });
      if (!active() || JSON.stringify(repository.getRadarSource(auth, spec.sourceId)) !== JSON.stringify(source)) {
        throw new Error("precheck_denied");
      }
      return result.hash;
    }
    const bridge = config.github();
    if (!bridge) throw new Error("precheck_unavailable");
    const request = { ...auth, repoId: spec.repoId, ref: spec.ref, path: spec.path };
    const result = await bridge.readRepositoryFile(request, signal);
    signal.throwIfAborted();
    if (config.github() !== bridge || !active() || !checkSourceReadAuthorized(config.db, {
      ...request, sourceType: "github_mcp", resourceId: `github:${spec.repoId}`, operation: "read_file",
      operatorConnectionId: bridge.operatorConnectionId,
    }).ok) throw new Error("precheck_denied");
    if (!result.ok) throw new Error("precheck_failed");
    return sha256Hex(canonicalJson([bridge.serverId, bridge.operatorConnectionId ?? null,
      spec.repoId, spec.ref, spec.path, result.text ?? ""]));
  };
}
