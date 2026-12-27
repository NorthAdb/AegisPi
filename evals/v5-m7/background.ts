import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { eventually, owner, router, tokens } from "../../tests/fakes/cognitive-fixture.ts";
import { approve, archive, check, intent, model, pageA, research, startLab, statement } from "../../tests/follow/http-fixture.ts";

const lab = await startLab();
const { fake, state } = lab;
const root = realpathSync.native(mkdtempSync(resolve("aegis-foreground-")));
const privateText = "foreground-only-265";
try {
  writeFileSync(join(root, "private.txt"), privateText);
  state.now = Date.now();
  const client = await lab.open();
  try {
    const { host, origin } = client;
    const db = host.govDb;
    const installed = db.prepare("SELECT allowed_tools_json FROM scopes WHERE scope_id=?").get(owner.scopeId);
    const tools = [...JSON.parse(String(installed?.allowed_tools_json)), "read", "write", "edit", "project_test"];
    db.prepare("UPDATE scopes SET allowed_tools_json=? WHERE scope_id=?").run(JSON.stringify(tools), owner.scopeId);
    const { itemId } = await archive(client, fake);
    const { origin: claim } = await approve(client, fake, itemId);
    const watchTarget = (await client.json("/watch/options", {})).target;
    assert.ok(watchTarget);
    const options = await client.json("/research/options", {});
    const login = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ token: tokens.owner }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    async function project(action: string, input: object) {
      const response = await fetch(origin + "/api/projects/" + action, { method: "POST",
        headers: { origin, cookie, "content-type": "application/json" }, body: JSON.stringify(input) });
      assert.equal(response.status, 200, action);
      return response.json();
    }
    const { projectId } = await project("save", { action: "create", receipt: "p", name: "Repair", goal: privateText });
    const conversationId = String((await host.createManagedConversation()).id);
    const source = (await project("search", { kind: "conversation", exactId: conversationId })).sources[0];
    const { revision } = await project("save", { action: "link", receipt: "link", projectId, expectedRevision: 1,
      source: { kind: "conversation", id: conversationId, version: source.version } });
    const context = (selection: object) => project("context", { runtimeEpoch: host.runtimeEpoch, conversationId, selection });
    const selection = { projectId, revision, root, write: true, includeFuture: true, trust: "remember", results: true };
    function checkGrant(expected: boolean[]) {
      const grants = db.prepare("SELECT revoked_at FROM continuity_grants WHERE project_id=? AND operation='delegate'").all(projectId);
      assert.deepEqual(grants.map(g => g.revoked_at === null), expected);
    }
    for (const phase of ["before", "granting", "delegated", "revoking", "revoked"]) {
      checkGrant(["before","granting"].includes(phase) ? [] : [phase !== "revoked"]);
      const last = db.prepare("SELECT max(rowid) n FROM budget_reservations").get()!.n;
      assert.equal(typeof last, "number");
      const start = (await fake.stats()).totalPhysicalRequests;
      const gets = state.requests;
      assert.deepEqual(await client.json("/research/options", {}), options);
      assert.deepEqual((await client.json("/watch/options", {})).target, watchTarget);
      const request = research(itemId, state.now);
      for (const extra of [{ tools: ["project_test"] }, { pages: ["private.txt"] }]) {
        assert.equal((await client.call("/research/create", { ...request, ...extra })).status, 400);
      }
      const watchRequest = intent(claim, lab.url);
      assert.equal((await client.call("/watch/create", { ...watchRequest, quoteTarget: { ...watchTarget, modelId: "other" } })).status, 403);
      assert.equal(state.requests, gets);
      assert.equal((await fake.stats()).totalPhysicalRequests, start);
      const hold = (at: string) => phase === at ? { holdBarrierKey: phase, holdUntilRelease: true } : {};
      await fake.queue({ watchMarkers: [privateText, "private.txt", "project_test", statement, pageA],
        scripts: [{ ...model({ tool: "finish", gap: true }), ...hold("granting") },
          { ...model({ evidenceQuote: pageA }), ...hold("revoking") }] });
      const { task: { taskId, revision: version } } = await client.json("/research/create", request);
      if (phase === "granting") {
        try {
          assert((await fake.waitBarrier(phase, 30000)).arrived);
          const { directory } = await context({ ...selection, mode: "directoryPreview" });
          await context({ ...selection, mode: "directoryAllow", read: true, disclose: true,
            acceptAccountRisk: true, fingerprint: directory.fingerprint });
          checkGrant([true]);
        } finally { await fake.releaseBarrier(phase); }
      }
      const detail = await eventually(async () => {
        const { task } = await client.json("/research/detail", { taskId, revision: version });
        return task.report && task;
      });
      assert.deepEqual([detail.itemIds, detail.pages, detail.tools, detail.modelId], [[itemId], [], ["locate"], router]);
      const { watch: { watchId, ruleVersion } } = await client.json("/watch/create", { ...watchRequest, quoteTarget: watchTarget });
      const checking = client.json("/watch/check", check(watchId, ruleVersion));
      if (phase === "revoking") {
        try {
          assert((await fake.waitBarrier(phase, 30000)).arrived);
          await context({ projectId, revision: revision + 1, mode: "directoryStopDelegate" });
          checkGrant([false]);
        } finally { await fake.releaseBarrier(phase); }
      }
      const result = await checking;
      assert.equal(result.check.outcome, "baseline");
      await client.json("/watch/cancel", { watchId, ruleVersion });
      assert.equal(state.requests, gets + 1);
      const arrivals = (await fake.stats()).records.slice(start);
      assert.deepEqual(arrivals.map(r => r.model), [router, router]);
      assert.ok(arrivals[0]?.markerHits?.[statement] && arrivals[1]?.markerHits?.[pageA]);
      assert.ok(arrivals.every(r => !r.markerHits?.[privateText] && !r.markerHits?.["private.txt"] && !r.markerHits?.project_test));
      const ledger = lab.inspect(read => read.prepare(`
        SELECT conversation_id, state, actual_mu FROM budget_reservations WHERE rowid > ? ORDER BY rowid
      `).all(Number(last)));
      assert.deepEqual(ledger.map(r => [r.state, r.actual_mu]), [["SETTLED", 60], ["SETTLED", 60]]);
      for (const row of ledger) {
        assert.notEqual(String(row.conversation_id), conversationId);
        assert.equal(host.canUseTool(String(row.conversation_id), "project_test"), false);
      }
      assert.equal(db.prepare("SELECT count(*) n FROM project_receipts WHERE receipt GLOB 'local/*'").get()?.n, 0);
      console.log("PASS", phase, "one research request, one watch request, one GET, no local dispatch");
    }
  } finally { await client.close(); }
} finally { await lab.close(); rmSync(root, { recursive: true, force: true }); }
