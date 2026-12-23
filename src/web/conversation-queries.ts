import type { Hono } from "hono";
import type { AuthSession } from "./auth.ts";
import type { WebServerConfig } from "./server.ts";
import { cognitiveConsole } from "../runtime/console-facade.ts";
import { excludeBackgroundConversations, excludePrivateExecutions, isExecutionConversation, isShadowConversation } from "../governance/conversation-authority.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";

type QueryConfig = Pick<WebServerConfig, "host" | "cognitive">;

export function conversationVisibility(config: QueryConfig) {
  const hasConversationMetadata = Boolean(config.host.govDb.prepare(
    "SELECT 1 FROM sqlite_schema WHERE name = 'conversation_metadata' AND type = 'table'",
  ).get());
  const conversationManagement = hasConversationMetadata && config.host.config.egressPolicy?.stage === 3;
  const conversationMetadataJoin = hasConversationMetadata ? "LEFT JOIN conversation_metadata m USING (runtime_epoch, conversation_id)" : "";
  const undeleted = hasConversationMetadata ? "AND m.deleted_at IS NULL " : "";
  const visibleConversation = undeleted + excludeBackgroundConversations;
  const managementListing = undeleted + excludePrivateExecutions;
  return { hasConversationMetadata, conversationManagement, conversationMetadataJoin, visibleConversation, managementListing };
}

export function registerConversationQueries(
  app: Hono<{ Variables: { authSession: AuthSession } }>,
  config: QueryConfig,
  visibility: ReturnType<typeof conversationVisibility>,
  workflowEnabled: boolean,
) {
  const { hasConversationMetadata, conversationManagement, conversationMetadataJoin, managementListing, visibleConversation } = visibility;
  // Direct mutations bypass the SQL visibility filter.
  app.use("/api/conversations/:id/*", async (c, next) => {
    const id = c.req.param("id");
    const epoch = c.req.method === "GET" ? c.req.query("epoch") : undefined;
    if (/^\d+$/.test(id) && isExecutionConversation(config.host.govDb, {
      conversationId: id, runtimeEpoch: epoch ?? config.host.runtimeEpoch,
    })) return c.json({ ok: false, code: "forbidden" }, 403);
    await next();
  });
  app.get("/api/conversations", (c) => {
    const session = c.get("authSession");
    const activeEpoch = config.host.runtimeEpoch;
    const target = c.req.query("conversationId");
    const rows = config.host.govDb
      .prepare(
        `SELECT c.conversation_id, c.scope_id, c.principal_id, c.runtime_epoch, c.created_at,
            ${hasConversationMetadata ? "m.archived_at" : "NULL AS archived_at"}
           FROM conversation_scopes c ${conversationMetadataJoin}
          WHERE c.principal_id = ? ${c.req.query("includeBackground") === "1" ? managementListing : visibleConversation}
            ${target === undefined ? "" : "AND c.conversation_id = ? AND c.runtime_epoch = ?"}
          ORDER BY c.created_at ASC`,
      )
      .all(session.principalId, ...(target === undefined ? [] : [target, activeEpoch])) as Array<{
      conversation_id: string;
      scope_id: string;
      principal_id: string;
      runtime_epoch: string;
      created_at: number;
      archived_at: number | null;
    }>;
    let cognitiveAccess: "standard" | "read" | "none" = "none";
    const scope = config.host.config.defaultScopeId ?? "scope:default";
    if (config.cognitive && workflowEnabled && hasActiveScopeAccess(config.host.govDb, scope, session.principalId)) {
      try { cognitiveAccess = cognitiveConsole(config.cognitive, session.principalId, scope).canCapture ? "standard" : "read"; }
      catch { /* No active Vault for this principal. */ }
    }
    return c.json({
      cognitiveAccess,
      principalId: session.principalId,
      activeRuntimeEpoch: activeEpoch,
      conversationManagement,
      conversations: rows.filter((r) => !isShadowConversation(config.host.govDb, r.conversation_id)).map((r) => ({
        conversationId: r.conversation_id,
        scopeId: r.scope_id,
        principalId: r.principal_id,
        runtimeEpoch: r.runtime_epoch,
        isActiveEpoch: r.runtime_epoch === activeEpoch,
        createdAt: r.created_at,
        ...(conversationManagement ? {
          title: config.host.getConversationTitle({
            runtimeEpoch: r.runtime_epoch, conversationId: r.conversation_id, principalId: session.principalId,
          }, r.scope_id),
          archived: r.archived_at !== null,
        } : {}),
      })),
    });
  });

  app.get("/api/conversations/search", async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    const query = c.req.query("q")?.trim() ?? "";
    if (!query || Array.from(query).length > 128 || /[\u0000-\u001f\u007f]/u.test(query)) {
      return c.json({ ok: false, code: "invalid_query" }, 400);
    }
    const results = await config.host.searchConversations(c.get("authSession").principalId, query);
    return c.json({ ok: true, results });
  });

  app.get("/api/conversations/:id/export", async (c) => {
    if (!conversationManagement) return c.json({ ok: false, code: "conversation_management_unavailable" }, 404);
    const conversationId = c.req.param("id");
    const markdown = await config.host.exportConversation({
      runtimeEpoch: c.req.query("epoch") ?? config.host.runtimeEpoch, conversationId,
      principalId: c.get("authSession").principalId,
    });
    if (markdown === null) return c.json({ ok: false, code: "forbidden_or_not_found" }, 403);
    return c.body(markdown, 200, {
      "content-type": "text/markdown; charset=utf-8",
      "content-disposition": `attachment; filename="aegispi-conversation-${conversationId}.md"`,
      "x-content-type-options": "nosniff",
    });
  });
}
