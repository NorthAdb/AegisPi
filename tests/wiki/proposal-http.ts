import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { rotateVaultBinding, vaultPolicyRevision } from "../../src/governance/vault-ledger.ts";
import { createQuoteChecks } from "../../src/runtime/project-quote.ts";
import { startWebServer, type WebServerConfig } from "../../src/web/server.ts";
import { createWikiReviewRefs } from "../../src/web/wiki-review.ts";
import { startFakeModelServer } from "../fakes/client.ts";
import { eventually, openCognitiveFixture, owner, router, tokens, triage, worker } from "../fakes/cognitive-fixture.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const proposals = "/api/v3/wiki/proposals";
const digest = "server-only-review-digest";
const statement = "Zephyr 4.6 supports FreeBSD.";
const counts: Record<number, number> = {};
type Options = { auth?: string | null; origin?: string; type?: string; raw?: string | Uint8Array<ArrayBuffer> };

async function client(origin: string) {
  async function login(token = tokens.owner) {
    const response = await fetch(origin + "/api/auth/login", { method: "POST", body: JSON.stringify({ token }),
      headers: { origin, "content-type": "application/json" } });
    assert.equal(response.status, 200);
    await response.json();
    return response.headers.get("set-cookie")!.split(";")[0]!;
  }
  const cookie = await login();
  async function request(route: string, expected: number, input?: unknown, options: Options = {}) {
    const auth = options.auth === undefined ? cookie : options.auth;
    const method = input === undefined && options.raw === undefined ? "GET" : "POST";
    const empty = options.raw === "";
    const response = await fetch(origin + route, { method, headers: { origin: options.origin ?? origin,
      ...(auth ? { cookie: auth } : {}), ...(empty ? {} : { "content-type": options.type ?? "application/json" }) },
      body: empty ? undefined : options.raw ?? JSON.stringify(input) });
    counts[response.status] = (counts[response.status] ?? 0) + 1;
    assert.equal(response.status, expected, route + ": expected " + expected + " got " + response.status);
    assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/i);
    const text = await response.text();
    assert.ok(!text.includes("reviewDigest") && !text.includes(digest), "internal review digest leaked");
    if (expected >= 400) {
      for (const marker of ["wiki/topics", statement, "reviewRef", "vaultBinding", "conflictPath"]) {
        assert.ok(!text.includes(marker), "error echoed review data");
      }
    }
    return JSON.parse(text);
  }
  return { request, login };
}

function lifecycle() {
  let now = 0;
  const refs = createWikiReviewRefs(() => now);
  const scope = { session: "first", scopeId: owner.scopeId, policy: "one", id: "p1" };
  const ref = refs.issue(scope, digest);
  assert.equal(refs.resolve(scope, ref), digest);
  assert.equal(refs.resolve({ ...scope, session: "second" }, ref), null);
  assert.equal(refs.resolve({ ...scope, id: "p2" }, ref), null);
  now += 15 * 60_000;
  assert.equal(refs.resolve(scope, ref), null);
  const first = refs.issue(scope, digest);
  for (let i = 0; i < 1024; i++) refs.issue(scope, digest);
  assert.equal(refs.resolve(scope, first), null);
  const beforeLogout = refs.issue(scope, digest);
  refs.logout(scope.session);
  assert.equal(refs.resolve(scope, beforeLogout), null);
  const beforeStop = refs.issue(scope, digest);
  refs.clear();
  assert.equal(refs.resolve(scope, beforeStop), null);
}

// Isolate the actual Hono routes, Web session store and governance checks from
// the model and worker. This fixture cannot certify proposal generation/writes.
async function transport() {
  const { db } = openGovernanceDb(":memory:");
  const access = db.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)");
  access.run(owner.scopeId, JSON.stringify([owner.principalId]));
  access.run("scope:second", JSON.stringify([owner.principalId]));
  const update = db.prepare("UPDATE scopes SET cancelled=? WHERE scope_id=?");
  let binding = "first";
  let standard = true;
  let applied = 0;
  rotateVaultBinding(db, owner.principalId, owner.scopeId, binding);
  const host = { govDb: db, isAcceptingCommands: true, config: { egressPolicy: { stage: 3 } },
    onConversationChange: () => () => {} } as unknown as WebServerConfig["host"];
  const cognitive = {
    quoteCheck: createQuoteChecks(async () => assert.fail("Wiki transport must not request quote analysis")),
    console(principalId: string, scopeId: string) {
      return {
        owner: { principalId, scopeId, vaultBinding: binding }, canCapture: standard,
        reviewEpoch: () => vaultPolicyRevision(db, { principalId, scopeId, vaultBinding: binding }),
        proposals: (status: string) => [{ id: "p1", status }],
        review(id: string) {
          if (id === "absent" || id === "WRITING" || id === "UNKNOWN") return null;
          if (id === "rotate") binding = "changed";
          const status = ["p1", "rotate", "stale", "uncertain"].includes(id) ? "PENDING" : id;
          return { id, status, revision: 1, reviewDigest: digest, canApply: status === "PENDING",
            path: "wiki/topics/demo.md", claims: [], quotes: [], gaps: [], relation: null, diff: statement };
        },
        apply(id: string, received?: string) {
          if (id === "lint" && received === undefined) return { status: "APPLIED" };
          if (received === undefined) throw new Error("wiki_review_required");
          assert.equal(received, digest);
          if (id === "stale") throw new Error("wiki_revision_stale");
          if (id === "uncertain") return { status: "UNKNOWN" };
          applied++;
          return { id, status: "APPLIED" };
        },
        reject: (id: string) => ({ id, status: "REJECTED" }),
        rebuild: () => ({ id: "i1", compileRequested: true }),
      };
    },
  } as unknown as WebServerConfig["cognitive"];
  const web = await startWebServer({ host, cognitive, consoleTokens: tokens, uiMode: "stage2", port: 0 });
  try {
    const { request, login } = await client(web.baseUrl);
    const other = await login();
    const observer = await login(tokens.observer);
    const review = proposals + "/p1/review";
    const apply = proposals + "/p1/apply";
    for (const status of ["NEEDS_REVIEW", "WRITING", "UNKNOWN", "SUPERSEDED", "REJECTED", "APPLIED", "CONFLICT_SAVED"]) {
      assert.equal((await request(proposals + "?status=" + status, 200)).proposals[0].status, status);
      if (status === "WRITING" || status === "UNKNOWN") {
        await request(proposals + "/" + status + "/review", 404, {});
        continue;
      }
      const result = await request(proposals + "/" + status + "/review", 200, {});
      assert.equal(result.reviewRef, null);
      assert.equal(result.proposal.canApply, false);
    }
    await request(proposals + "?status=invalid", 400);
    await request(proposals + "/absent/review", 404, {});
    await request(proposals + "/rotate/review", 404, {});
    const detail = await request(review, 200, {}, { raw: "{}".padEnd(8192) });
    assert.match(detail.reviewRef, /^[A-Za-z0-9_-]{43}$/u);
    assert.equal(detail.proposal.diff, statement);
    const body = { reviewRef: detail.reviewRef };
    for (const action of ["review", "apply", "rebuild", "reject"]) {
      const route = proposals + "/p1/" + action;
      const valid = action === "apply" ? body : {};
      await request(route, 401, valid, { auth: null });
      await request(route, 403, valid, { auth: observer });
      await request(route, 403, valid, { origin: "http://localhost:" + web.port });
      await request(route, 403, valid, { origin: "https://unrelated.invalid" });
      await request(route + "?scopeId=denied", 403, valid);
      await request(route + "?extra=1", 400, valid);
      await request(route + "?scopeId=scope:default&scopeId=scope:second", 400, valid);
      await request(route, 400, valid, { type: "text/plain" });
      await request(route, 400, valid, { raw: new Uint8Array([123, 255, 125]) });
      await request(route, 413, valid, { raw: JSON.stringify(valid).padEnd(8193) });
      for (const malformed of [null, [], false, { ...valid, revision: 1 }, { ...valid, path: "wiki/topics/demo.md" },
        { ...valid, vaultBinding: binding }, { ...valid, reviewDigest: digest }, { ...valid, content: statement }]) {
        await request(route, 400, malformed);
      }
      if (action !== "apply") await request(route, 400, body);
    }
    for (const ref of [null, "bad", 1, {}, [], true]) await request(apply, 400, { reviewRef: ref });
    const field = JSON.stringify(body).slice(1, -1);
    await request(apply, 400, {}, { raw: "{" + field + "," + field + "}" });
    await request(apply, 404, body, { auth: other });
    await request(apply + "?scopeId=scope:second", 404, body);
    await request(proposals + "/p2/apply", 404, body);
    await request(apply, 404, { reviewRef: "x".repeat(43) });
    await request(apply, 409, {}, { raw: "" });
    assert.equal((await request(apply, 409, {})).error, "wiki_review_required");
    standard = false;
    await request(review, 403, {});
    await request(apply, 403, body);
    await request(proposals + "/p1/rebuild", 403, {});
    standard = true;
    assert.equal(applied, 0);
    assert.equal((await request(apply, 200, body)).proposal.status, "APPLIED");
    assert.equal(applied, 1);
    for (const [id, code] of [["stale", "wiki_revision_stale"], ["uncertain", "wiki_revision_unknown"]]) {
      const { reviewRef } = await request(proposals + "/" + id + "/review", 200, {});
      assert.equal((await request(proposals + "/" + id + "/apply", 409, { reviewRef })).error, code);
    }
    assert.equal((await request(proposals + "/lint/apply", 200, {}, { raw: "" })).proposal.status, "APPLIED");
    assert.equal((await request(proposals + "/p2/reject", 200, {}, { raw: "" })).proposal.status, "REJECTED");
    assert.ok((await request(proposals + "/p2/rebuild", 202, {})).item.compileRequested);
    update.run(1, owner.scopeId);
    await request(apply, 403, body);
    await request(review, 403, {});
    update.run(0, owner.scopeId);
    await request(apply, 404, body);
    const fresh = await request(review, 200, {});
    binding = "another";
    rotateVaultBinding(db, owner.principalId, owner.scopeId, binding);
    await request(apply, 404, { reviewRef: fresh.reviewRef });
    const last = await request(review, 200, {});
    await request("/api/auth/logout", 200, {});
    await request(apply, 401, { reviewRef: last.reviewRef });
    await request(apply, 404, { reviewRef: last.reviewRef }, { auth: await login() });
    assert.equal(applied, 1);
  } finally { await web.close(); db.close(); }
}

lifecycle();
await transport();
console.log(JSON.stringify({ id: "proposal-http-transport", status: "PASS", counts,
  node: process.version, sqlite: process.versions.sqlite, platform: process.platform }));

// Full worker path: no transport doubles, only the normal synthetic model.
async function integration() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "aegis-proposal-http-")));
  const vault = path.join(root, "Vault");
  mkdirSync(vault, { recursive: true });
  const fake = await startFakeModelServer(path.join(root, "model"));
  let fixture: Awaited<ReturnType<typeof openCognitiveFixture>> | undefined;
  try {
    fixture = await openCognitiveFixture(path.join(root, "host"), vault, fake.baseUrl,
      undefined, { now: Date.UTC(2026, 11, 6, 6) });
    const { request, login } = await client(fixture.origin);
    const other = await login();
    await fake.queue({ scripts: [
      { modelId: router, kind: "text", text: JSON.stringify({ ...triage("must_read"), takeaways: [statement] }) },
      { modelId: worker, kind: "text", text: JSON.stringify({ content: "# Zephyr\n" + statement + "\n", summary: "Zephyr release." }) },
    ] });
    const capture = await request("/api/v3/cognitive/capture-batch", 202, { text: statement });
    const id = capture.items[0].id;
    await eventually(async () => {
      const { item } = await request("/api/v3/cognitive/items/" + id, 200);
      assert.notEqual(item.status, "FAILED", "positive source failed to compile");
      return item.status === "READY" && !item.compileRequested;
    });
    const list = await request(proposals + "?status=PENDING&origin_kind=ingest", 200);
    assert.equal(list.proposals.length, 1);
    const page = await request(proposals + "?includePending=1&limit=1&offset=1", 200);
    assert.deepEqual([page.proposals.length, page.pendingCount], [0, 1]);
    const row = list.proposals[0];
    assert.equal(row.originId, id);
    assert.ok(!("reviewRef" in row));
    const route = proposals + "/" + row.id;
    const target = path.join(vault, row.path);
    const index = path.join(vault, "wiki/index.md");
    const log = path.join(vault, "wiki/log.md");
    const initial = [index, log].map(file => readFileSync(file, "utf8"));
    assert.equal((await request(route + "/apply", 409, {})).error, "wiki_review_required");
    const detail = await request(route + "/review", 200, {});
    assert.match(detail.reviewRef, /^[A-Za-z0-9_-]{43}$/u);
    assert.equal(detail.proposal.revision, 1);
    assert.equal(detail.proposal.canApply, true);
    assert.ok(detail.proposal.claims.length > 0 && detail.proposal.quotes.length > 0);
    assert.ok(JSON.stringify(detail.proposal.quotes).includes("FreeBSD"));
    assert.equal(detail.proposal.sources.length, 1);
    const [source] = detail.proposal.sources;
    assert.deepEqual(Object.keys(source).sort(), ["basis", "capturedAt", "coverage", "kind", "sourceId", "versionId"]);
    assert.equal(source.basis, "archived_body");
    const [anchor] = detail.proposal.claims[0].anchors;
    assert.equal(anchor.sourceId, source.sourceId);
    assert.equal(anchor.versionId, source.versionId);
    assert.equal(anchor.basis, source.basis);
    assert.ok(anchor.startByte >= 0 && anchor.endByte > anchor.startByte);
    for (const field of ["contentSha256", "fingerprint", "vaultBinding", "policy_revision", "content_sha256"]) {
      assert.ok(!JSON.stringify(detail.proposal).includes(field), "non-public evidence field leaked");
    }
    assert.equal(detail.proposal.path, row.path);
    assert.equal(detail.proposal.diff, row.diff);
    const reviewed = { reviewRef: detail.reviewRef };
    await request(route + "/apply", 404, reviewed, { auth: other });
    await request(route + "/apply", 400, { ...reviewed, path: "wiki/topics/elsewhere.md" });
    assert.equal(existsSync(target), false);
    assert.deepEqual([index, log].map(file => readFileSync(file, "utf8")), initial);
    const result = await request(route + "/apply", 200, reviewed);
    assert.equal(result.proposal.status, "APPLIED");
    const snapshot = () => [target, index, log].map(file => readFileSync(file, "utf8"));
    const committed = snapshot();
    assert.ok(committed[0]!.includes(statement));
    assert.notEqual(committed[1], initial[0]);
    assert.equal(committed[2]!.split(row.id).length - 1, 1);
    assert.deepEqual(await request(route + "/apply", 200, reviewed), result);
    assert.deepEqual(snapshot(), committed);
    const applied = await request(route + "/review", 200, {});
    assert.equal(applied.reviewRef, null);
    assert.equal(applied.proposal.canApply, false);
    const access = fixture.host.govDb.prepare("UPDATE scopes SET cancelled=? WHERE scope_id=?");
    access.run(1, owner.scopeId);
    await request(route + "/review", 403, {});
    await request(route + "/apply", 403, reviewed);
    access.run(0, owner.scopeId);
    await request(route + "/apply", 404, reviewed);
    assert.deepEqual(snapshot(), committed);
    const stats = await fake.stats();
    assert.equal(stats.totalPhysicalRequests, 2);
    assert.equal(stats.queuedScripts, 0);
  } finally {
    await fixture?.close();
    await fake.stop();
    await rmDirWithRetry(root);
  }
}

if (process.argv[2] === "--transport-only") {
  console.log(JSON.stringify({ id: "proposal-http-integration", status: "NOT_RUN" }));
} else {
  await integration();
  console.log(JSON.stringify({ id: "proposal-http-integration", status: "PASS", modelRequests: 2, repeatedWrites: 0 }));
}
