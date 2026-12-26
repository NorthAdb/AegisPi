import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const dataDir = mkdtempSync(path.join(tmpdir(), "aegis-project-http-"));
const token = "SYNTHETIC_PROJECT_TEST_CREDENTIAL";
const observer = "SYNTHETIC_PROJECT_OBSERVER_TOKEN";
let sends = 0;
let projectId = "";
try {
  for (const reopen of [false, true]) {
    const host = await AegisHostRuntime.start({ dataDir, vault: new HostCredentialVault(), modelSlots: [],
      egressPolicy: { stage: 3 }, fetchImpl: async () => { sends++; throw new Error("unexpected request"); },
      smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" } });
    try {
      let now = Date.now();
      const web = await startWebServer({ host, uiMode: "stage2", port: 0, consoleToken: token,
        consoleTokens: { observer }, now: () => now });
      try {
        const origin = web.baseUrl;
        const post = (endpoint: string, body: unknown, cookie = "", source = origin) => fetch(origin + "/api/" + endpoint,
          { method: "POST", headers: { origin: source, "content-type": "application/json", cookie }, body: JSON.stringify(body) });
        async function login(secret: string) {
          const res = await post("auth/login", { token: secret });
          assert.equal(res.status, 200);
          return res.headers.get("set-cookie")!.split(";")[0]!;
        }
        const cookie = await login(token);
        const save = (body: unknown) => post("projects/save", body, cookie);
        const create = { action: "create", receipt: "create", name: "工具链", goal: "验证跨平台构建" };
        const created = await save(create);
        assert.equal(created.status, 200);
        const initial = await created.json();
        assert.equal(initial.revision, 1);
        if (reopen) assert.equal(initial.projectId, projectId);
        else projectId = initial.projectId;
        assert.equal((await save({action:"continuity",receipt:"internal",projectId,expectedRevision:1,
          choice:{kind:"bind",root:"synthetic"}})).status,403);
        const view = await post("projects/list", {}, cookie);
        assert.equal(view.headers.get("cache-control"), "no-store");
        assert.equal((await view.json()).projects.length, 1);
        if (!reopen) {
          assert.equal((await post("projects/list", {})).status, 401);
          assert.equal((await post("projects/list", {}, cookie, "https://example.invalid")).status, 403);
          assert.equal((await post("projects/list", { principalId: "observer" }, cookie)).status, 400);
          assert.equal((await post("projects/list?scopeId=other", {}, cookie)).status, 400);
          assert.equal((await post("projects/detail", { projectId }, await login(observer))).status, 403);
          for (const goal of [token, Buffer.from(observer).toString("base64"), cookie.split("=")[1], "password=synthetic"]) {
            const res = await save({ ...create, receipt: "secret", goal });
            assert.equal(res.status, 400);
            assert.deepEqual(await res.json(), { ok: false, error: "project_sensitive_data" });
          }
          const command = { action: "entries", expectedRevision: 1, projectId, receipt: "progress",
            entries: [{ kind: "progress", status: "confirmed", origin: "implemented", body: "完成本地验证" }] };
          const writes = await Promise.all([save(command), save({ ...command, receipt: "race" })]);
          assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
          assert.equal((await save(writes[0]!.ok ? command : { ...command, receipt: "race" })).status, 200);
        }
        const detail = await post("projects/detail", { projectId }, cookie);
        const { project } = await detail.json();
        assert.equal(project.history.length, 1);
        assert.equal(project.revision, 2);
        assert.equal(project.entries[0].body, "完成本地验证");
        const plan = {projectId,expectedRevision:2,target:"Editor",purpose:"review",fields:["goal",project.entries[0].entryId],fourLines:true};
        const preview = await (await post("projects/handoff",plan,cookie)).json();
        assert.match(preview.text,/独立评审/);
        assert.match(preview.text,/完成本地验证/);
        const copy = {...plan,confirm:preview.confirmation};
        assert.equal((await post("projects/handoff",copy,await login(token))).status,409);
        assert.equal((await post("projects/handoff",{...copy,target:"Other"},cookie)).status,409);
        assert.equal((await post("projects/handoff",copy,cookie)).status,409);
        assert.equal((await post("projects/handoff",{...plan,fields:["not-visible"]},cookie)).status,403);
        const again = async () => {
          const result = await post("projects/handoff",plan,cookie);
          assert.equal(result.status,200);
          return {...plan,confirm:(await result.json()).confirmation};
        };
        const fresh = await again();
        assert.equal((await (await post("projects/handoff",fresh,cookie)).json()).text,preview.text);
        assert.equal((await post("projects/handoff",fresh,cookie)).status,409);
        const previousScope = await again();
        host.govDb.exec("UPDATE scopes SET scope_epoch=scope_epoch+1 WHERE scope_id='scope:default'");
        assert.equal((await post("projects/handoff",previousScope,cookie)).status,409);
        const timed = await again();
        now += 300_001;
        assert.equal((await post("projects/handoff",timed,cookie)).status,409);
        const old = await again();
        const edit = {action:"edit",receipt:"change",projectId,expectedRevision:2,name:create.name,goal:"调整构建范围"};
        if (reopen) {
          assert.equal((await save(edit)).status,200);
          assert.equal((await post("projects/handoff",old,cookie)).status,409);
        }
        assert.equal((await post("auth/logout", {}, cookie)).status, 200);
        assert.equal((await post("projects/handoff",old,cookie)).status,401);
        assert.equal((await save(create)).status, 401);
        const expired = await login(token);
        now += 365 * 86400_000;
        assert.equal((await post("projects/list", {}, expired)).status, 401);
        assert.equal(host.govDb.prepare("SELECT COUNT(*) n FROM budget_reservations").get()?.n, 0);
      } finally { await web.close(); }
    } finally { await host.close(); }
  }
  assert.equal(sends, 0);
  console.log("PASS project HTTP: offline, CAS, idempotency, restart, scope, origin, sensitive content, logout, expiry");
} finally { await rmDirWithRetry(dataDir); }
