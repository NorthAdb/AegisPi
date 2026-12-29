import { isExecutionConversation } from "../governance/conversation-authority.ts";
import {
  computeActiveSkillSetHash,
  listSkillsIndex,
  readSkillDisclosure,
  revokeSkill,
  setSkillActiveVersion,
} from "../runtime/console-facade.ts";
import { isPrincipalAuthorizedForScope, type ScopeRow } from "../governance/approvals.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerSkills(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "defaultPrincipalId">) {
  const { config, nowFn, defaultPrincipalId } = services;

  app.get("/api/skills", (c) => {
    const skills = listSkillsIndex(config.host.govDb);
    const activeSet = computeActiveSkillSetHash(config.host.govDb);
    return c.json({
      ok: true,
      skillSetHash: activeSet.skillSetHash,
      skills,
    });
  });

  // S2-P0-3d: Enforce live principal + scope authorization on L2 skill body disclosure!
  app.get("/api/skills/:skillId/body", (c) => {
    const session = c.get("authSession");
    const skillId = c.req.param("skillId");
    const convId = c.req.query("conversationId");
    const verRaw = c.req.query("version");
    const requestedScopeId = c.req.query("scopeId");
    let scopeId = requestedScopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    let lockKey: string | undefined;

    if (convId) {
      if (isExecutionConversation(config.host.govDb, { runtimeEpoch: config.host.runtimeEpoch, conversationId: convId })) return c.json({ ok: false, code: "forbidden" }, 403);
      const convScope = config.host.govDb
        .prepare(
          "SELECT scope_id, principal_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
        )
        .get(config.host.runtimeEpoch, convId) as { scope_id: string; principal_id: string } | undefined;
      if (!convScope || convScope.principal_id !== session.principalId) {
        return c.json({ ok: false, code: "forbidden", error: "Principal is not authorized for this conversation" }, 403);
      }
      scopeId = convScope.scope_id;
      lockKey = config.host.getActiveSkillLockKey(convId);
    }

    const scopeRow = config.host.govDb
      .prepare("SELECT * FROM scopes WHERE scope_id = ?")
      .get(scopeId) as ScopeRow | undefined;
    if (!scopeRow || scopeRow.cancelled === 1 || !isPrincipalAuthorizedForScope(scopeRow, session.principalId)) {
      return c.json({ ok: false, code: "forbidden_scope", error: "Principal is not authorized for this scope" }, 403);
    }

    const res = readSkillDisclosure(config.host.govDb, {
      skillId,
      principalId: session.principalId,
      scopeId,
      ...(convId ? { runtimeEpoch: config.host.runtimeEpoch, conversationId: convId, lockKey } : {}),
      ...(verRaw && /^\d+$/.test(verRaw) ? { requestedVersion: Number(verRaw) } : {}),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, res.code === "skill_not_found" ? 404 : 403);
    }
    return c.json(res);
  });

  app.post("/api/skills/:skillId/activate", async (c) => {
    const session = c.get("authSession");
    const skillId = c.req.param("skillId");
    const body = (await c.req.json().catch(() => ({}))) as { version?: number };
    if (typeof body.version !== "number" || !Number.isInteger(body.version) || body.version < 1) {
      return c.json({ ok: false, error: "invalid_version" }, 400);
    }
    {
      if (session.principalId !== defaultPrincipalId) return c.json({ ok: false, error: "forbidden" }, 403);
      const live = config.host.govDb.prepare("SELECT active_version FROM skills WHERE skill_id = ?").get(skillId);
      if (live?.active_version !== body.version) return c.json({ ok: false, error: "candidate_version_change_required" }, 409);
    }
    const res = setSkillActiveVersion(config.host.govDb, {
      skillId,
      version: body.version,
      actorId: session.principalId,
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, 404);
    }
    return c.json({ ok: true, skill: res.skill });
  });

  app.post("/api/skills/:skillId/revoke", async (c) => {
    const session = c.get("authSession");
    const skillId = c.req.param("skillId");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    if (session.principalId !== defaultPrincipalId) {
      return c.json({ ok: false, error: "forbidden" }, 403);
    }
    const res = revokeSkill(config.host.govDb, {
      skillId,
      actorId: session.principalId,
      reason: body.reason ?? "revoked_by_user",
      now: nowFn(),
    });
    if (!res.ok) {
      return c.json({ ok: false, code: res.code, error: res.reason }, 404);
    }
    return c.json({ ok: true, skill: res.skill });
  });
}
