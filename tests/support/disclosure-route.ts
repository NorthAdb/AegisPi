import assert from "node:assert/strict";
import { Hono } from "hono";
import { ensureScope } from "../../src/governance/approvals.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { grantSourceRead } from "../../src/governance/policy.ts";
import { registerSettings } from "../../src/web/settings-routes.ts";
import { routerDestination, type WebEnv, type RouteServices } from "../../src/web/route-services.ts";

export async function disclosureRoute() {
  const { db } = openGovernanceDb(":memory:");
  try {
    const scopeId = "scope:alternate";
    const model = { provider: "fixture", modelId: "first", baseUrl: "https://model.invalid" };
    const active = { model: { ...model }, gmail: { mailbox: "INBOX", connectionId: "connection" } };
    const router = { ...model, slotName: "router", outboundAuthorized: true };
    const config = { host: { govDb: db, config: { defaultScopeId: scopeId,
      modelSlots: [router] } },
      operatorConnections: { active } } as unknown as RouteServices["config"];
    ensureScope(db, { scopeId, allowedPrincipals: ["owner"], allowedTargets: ["*"], allowedTools: [] });
    grantSourceRead(db, { principalId: "owner", scopeId, sourceType: "imap", resourceId: "imap:INBOX",
      operations: ["read"], constraints: { operatorConnectionId: "connection" }, now: Date.now() });
    const app = new Hono<WebEnv>();
    let switchOnRead = false;
    registerSettings(app, { config, nowFn: Date.now, canManageSettings: () => true,
      activeRouterDestination: routerDestination(config), checkOperatorSettings: async (c, next) => {
        c.set("authSession", { principalId: "owner" } as WebEnv["Variables"]["authSession"]);
        const read = c.req.json.bind(c.req);
        c.req.json = async () => {
          const body = await read();
          if (switchOnRead) router.modelId = active.model.modelId = "second";
          return body;
        };
        await next();
      } });
    const url = "/api/operator-settings/disclosure/gmail";
    const { confirmation } = await (await app.request(url)).json() as { confirmation: string };
    const put = (authorized: boolean) => app.request(url, {
      method: "PUT", body: JSON.stringify({ confirmation, authorized }),
    });
    const rows = () => db.prepare("SELECT scope_id FROM model_disclosure_grants WHERE revoked_at IS NULL")
      .all().map(row => row.scope_id);
    assert.equal((await put(true)).status, 200);
    assert.deepEqual(rows(), [scopeId]);
    switchOnRead = true;
    assert.equal((await put(false)).status, 400);
    assert.deepEqual(rows(), [scopeId]);
    switchOnRead = false;
    assert.equal((await put(true)).status, 400);
    router.modelId = active.model.modelId = "first";
    assert.equal((await put(false)).status, 200);
    assert.deepEqual(rows(), []);
  } finally { db.close(); }
}

if (import.meta.main) await disclosureRoute();
