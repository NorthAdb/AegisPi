import { bodyLimit } from "hono/body-limit";
import { exportAuthorizedMemoryMarkdown } from "../runtime/console-facade.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import {
  DEFAULT_PERSONA_ID,
  DEFAULT_SOUL_TEMPLATE,
  getAgentPersona,
  isPersonaAuthorizedForDestination,
  personaSourceId,
  saveAgentPersona,
} from "../governance/persona.ts";
import { grantModelDisclosure, listDestinationDisclosureGrants, revokeModelDisclosureGrant } from "../governance/policy.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerPersona(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "defaultPrincipalId">) {
  const { config, nowFn, defaultPrincipalId } = services;

  // --- §3.6 Single-Agent Persona Settings & Preview ---
  app.get("/api/persona", (c) => {
    const session = c.get("authSession");
    const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
    const persona = getAgentPersona(config.host.govDb, session.principalId);
    const routerSlot = config.host.config.modelSlots.find((s) => s.slotName === "router") ?? config.host.config.modelSlots[0] ?? null;
    const destination = routerSlot
      ? {
          provider: routerSlot.provider,
          modelId: routerSlot.modelId,
          baseUrl: routerSlot.baseUrl,
          slotName: routerSlot.slotName,
        }
      : null;
    const destinationAuthorized = destination
      ? isPersonaAuthorizedForDestination(config.host.govDb, {
          principalId: session.principalId,
          scopeId,
          ...destination,
        })
      : false;
    return c.json({
      ok: true,
      persona: persona ?? {
        personaId: DEFAULT_PERSONA_ID,
        principalId: session.principalId,
        version: 0,
        contentText: "",
        contentSha256: "",
        updatedBy: session.principalId,
        updatedAt: 0,
      },
      ...(!persona ? { templateText: DEFAULT_SOUL_TEMPLATE } : {}),
      destination,
      destinationAuthorized,
      willSendOnNextRequest: Boolean(persona && persona.contentText.length > 0 && destinationAuthorized),
    });
  });

  app.put("/api/persona", bodyLimit({ maxSize: 32_768 }), async (c) => {
    const session = c.get("authSession");
    if (session.principalId !== defaultPrincipalId) {
      return c.json({ ok: false, code: "forbidden", error: "Only the owner can update persona" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      contentText?: string;
      authorizeDestination?: boolean;
      expectedVersion?: number;
      scopeId?: string;
    };
    const scopeId = body.scopeId ?? config.host.config.defaultScopeId ?? "scope:default";
    if (!hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) {
      return c.json({ ok: false, code: "scope_revoked", error: "Scope is unavailable" }, 403);
    }
    const now = nowFn();
    if (body.expectedVersion!==undefined &&
        body.expectedVersion!==(getAgentPersona(config.host.govDb,session.principalId)?.version ?? 0))
      return c.json({ok:false,error:"persona_version_changed"},409);
    const persona = saveAgentPersona(config.host.govDb, {
      expectedVersion:body.expectedVersion,
      principalId: session.principalId,
      contentText: typeof body.contentText === "string" ? body.contentText : "",
      now,
    });
    const routerSlot = config.host.config.modelSlots.find((s) => s.slotName === "router") ?? config.host.config.modelSlots[0] ?? null;
    if (routerSlot && typeof body.authorizeDestination === "boolean") {
      const existingGrants = listDestinationDisclosureGrants(config.host.govDb, {
        principalId: session.principalId,
        scopeId,
        provider: routerSlot.provider,
        modelId: routerSlot.modelId,
        baseUrl: routerSlot.baseUrl,
        slotName: routerSlot.slotName,
      }).filter((g) => g.source_type === "persona" && g.source_id === personaSourceId());

      if (body.authorizeDestination) {
        if (existingGrants.length === 0) {
          grantModelDisclosure(config.host.govDb, {
            principalId: session.principalId,
            scopeId,
            sourceType: "persona",
            sourceId: personaSourceId(),
            provider: routerSlot.provider,
            modelId: routerSlot.modelId,
            baseUrl: routerSlot.baseUrl,
            slotName: "*",
            now,
          });
        }
      } else {
        for (const g of existingGrants) {
          revokeModelDisclosureGrant(config.host.govDb, {
            grantId: g.grant_id,
            now,
            reason: "owner_revoked_persona_disclosure",
          });
        }
      }
    }
    const destinationAuthorized = routerSlot
      ? isPersonaAuthorizedForDestination(config.host.govDb, {
          principalId: session.principalId,
          scopeId,
          provider: routerSlot.provider,
          modelId: routerSlot.modelId,
          baseUrl: routerSlot.baseUrl,
          slotName: routerSlot.slotName,
        })
      : false;
    return c.json({
      ok: true,
      persona,
      destinationAuthorized,
      willSendOnNextRequest: Boolean(persona.contentText.length > 0 && destinationAuthorized),
    });
  });

  // --- §3.6 MEMORY.md Authorized Preview & Export ---
  app.get("/api/memory/export", (c) => {
    const session = c.get("authSession");
    const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
    const download = c.req.query("download") === "1" || c.req.query("download") === "true";
    const exported = exportAuthorizedMemoryMarkdown(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      now: nowFn(),
    });
    if (download) {
      c.header("Content-Type", "text/markdown; charset=utf-8");
      c.header("Content-Disposition", 'attachment; filename="MEMORY.md"');
      c.header("Cache-Control", "no-store");
      return c.body(exported.markdown);
    }
    return c.json({ ok: true, ...exported });
  });
}
