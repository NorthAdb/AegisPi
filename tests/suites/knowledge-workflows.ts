// Final cross-stage drill: ONE synthetic batch, ONE Vault, ONE pair, and the
// same approved source throughout. --views also navigates the production SPA
// on the very same host. Browser inspection is never the authority for a fee,
// permission, delivered notification, historical version or disk write.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eventually } from "../fakes/cognitive-fixture.ts";
import { check, draft, intent, model, pageA, pageB, ready, research, skim, startLab, statement } from "../follow/http-fixture.ts";

const withViews = process.argv[2] === "--views";
assert.deepEqual(process.argv.slice(2), withViews ? ["--views"] : []);
const lab = await startLab();
type Api = Awaited<ReturnType<typeof lab.start>>;
type Views = Awaited<ReturnType<typeof import("../follow/flow-views.ts").openFlowViews>>;
const { fake, vault, url, state, inspect } = lab;
// M2 timestamps its archive on the wall clock. This later controlled UTC
// morning keeps the simulated checks after that archive and before 07:00.
state.now = new Date(Date.now() + 86_400_000).setUTCHours(6, 0, 0, 0);
let app: Api | undefined, views: Views | undefined, browser = "", flowFrames = 0;
const file = (path: string) => readFileSync(join(vault, path), "utf8");
const oldPage = "wiki/topics/Cobalt.md", otherPage = "wiki/topics/Bracken.md";
const prior = "# Cobalt\nCobalt 3.6 supports Linux.\nUnrelated notes: 原始项目记录。\n";
const secondary = "Bracken 1.2 supports Windows.";
const previous = "# Bracken\nBracken 1.1 supports Windows.\n";
const question = "Which platform does the Cobalt 3.7 announcement name?";
// Signed M2's independent wire/storage contract: after validation, an
// accepted addition carries the source reference, not just the draft line.
// Compute the witness from the original input, not the generated markdown.
const hash = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const reference = (anchor: { sourceId: string; versionId: string; basis: string }, sentence: string) => {
  assert(anchor.sourceId && anchor.versionId);
  assert.equal(anchor.basis, "archived_body");
  const proof = hash(JSON.stringify([anchor.sourceId, anchor.versionId, "archived_body", hash(sentence)]));
  const ref = "[^src-" + proof.slice(0, 24) + "]";
  return { proof, appendix: sentence + ref + "\n\n" + ref + ": 手动粘贴，未作项目验证。urn:aegispi:source:" + proof + "\n" };
};
const pending = "/wiki/proposals?status=PENDING&origin_kind=ingest";
const physical = async () => (await fake.stats()).totalPhysicalRequests;
const counters = () => inspect(db => {
  const count = (table: string) => Number(db.prepare("SELECT count(*) AS n FROM " + table).get()?.n);
  return { wiki: count("wiki_all_proposals"), memory: count("memory_notes"), watches: count("watches"),
    events: count("watch_events"), todos: count("watch_reminders"),
    delivered: count("audit_events WHERE event_type='todo_reminder_fired'") };
});
async function openViews(origin: string) {
  if (!withViews) return;
  views = await (await import("../follow/flow-views.ts")).openFlowViews(origin);
  if (browser) assert.equal(views.browser, browser);
  browser = views.browser;
}
async function show(stage: Parameters<Views["show"]>[0], proof?: string) {
  if (views) { await views.show(stage, proof); flowFrames++; }
}
async function closeViews() {
  await views?.close(); views = undefined;
}
async function taskAt(api: Api, key: { taskId: string; revision: number }, state: string) {
  return eventually(async () => {
    const { task } = await api.json("/research/detail", key);
    if (task.status === "queued" || task.status === "running") return false;
    assert.equal(task.status, state, "unexpected task state: " + task.status + "/" + task.reason);
    return task;
  });
}
const ref = (task: { taskId: string; revision: number }) => ({ taskId: task.taskId, revision: task.revision });
const claimAt = (api: Api, key: ReturnType<typeof ref>, claimId: string) =>
  api.json("/research/locate", { ...key, claimId, index: 0 });

try {
  let api = app = await lab.start();
  const epoch = api.epoch;
  // All ordinary captures run before creating either old topic. This also
  // ensures there is no pre-existing Wiki link that could choose the target.
  await fake.queue({ scripts: [skim(), skim(secondary), skim(pageA)] });
  const batch = [statement, secondary, url, lab.webOrigin + "/isolation"];
  const { items } = await api.json("/cognitive/capture-batch", { text: batch.join("\n\n"), mode: "batch" });
  assert.equal(items.length, 4);
  assert(items.every((item: { duplicate: boolean }) => !item.duplicate));
  const [primary, other, webpage, isolated] = items.map((item: { id: string }) => item.id);
  const initial = await ready(api, primary);
  const side = await ready(api, other);
  const ordinary = await ready(api, webpage);
  assert(initial.source.includes(statement) && side.source.includes(secondary) && ordinary.source.includes(pageA));
  const blocked = await eventually(async () => {
    const { item } = await api.json("/cognitive/items/" + isolated);
    return item.status === "FAILED" && item;
  });
  assert.equal(blocked.errorCode, "cognitive_injection_quarantined");
  assert.equal(state.blocked, 1);
  assert.equal(await physical(), 3);
  const source = initial.rawPath + "/source.md";
  const webSource = ordinary.rawPath + "/source.md";
  const originals = [file(source), file(webSource)];
  assert.deepEqual(originals, [initial.source, ordinary.source]);
  state.body = pageB;
  const again = (await api.json("/cognitive/capture-batch", { text: url })).items;
  assert.deepEqual([again.length, again[0].duplicate, again[0].id, state.requests], [1, true, webpage, 1]);
  assert.equal(file(webSource), originals[1]);
  assert.deepEqual(counters(), { wiki: 0, memory: 0, watches: 0, events: 0, todos: 0, delivered: 0 });
  await api.close(); app = undefined;
  writeFileSync(join(vault, oldPage), prior, { flag: "wx" });
  writeFileSync(join(vault, otherPage), previous, { flag: "wx" });
  api = app = await lab.start();
  assert.equal(api.epoch, epoch);
  const { hits } = await api.json("/wiki/search", { query: "Cobalt" });
  const hit = hits.find((value: { text: string }) => value.text.includes("Cobalt 3.6"));
  assert.ok(hit);
  assert((await api.json("/wiki/locate", { ref: hit.ref })).text.includes("Cobalt 3.6 supports Linux."));
  await openViews(api.origin);
  await show("reading");

  // A paid result is durably recorded before the host is killed. A paused
  // checkpoint cannot become a fresh delegation or a duplicate model call.
  const before = await physical();
  await fake.queue({ scripts: [{ ...model({ tool: "locate", index: 0 }), kind: "hold_then_text",
    holdBarrierKey: "await-pause" }] });
  const request = { ...research(primary, state.now), question };
  const key = ref((await api.json("/research/create", request)).task);
  try {
    assert.ok((await fake.waitBarrier("await-pause", 30_000)).arrived);
    assert.equal((await api.json("/research/pause", key)).task.pauseRequested, true);
  } finally { await fake.releaseBarrier("await-pause"); }
  const suspended = await taskAt(api, key, "paused");
  assert.deepEqual([suspended.usage.models, suspended.usage.settledMu, suspended.usage.heldMu], [1, 60, 0]);
  await show("paused");
  await closeViews();
  await api.crash(); app = undefined;
  for (let i = 0; i < 2; i++) {
    state.now += 1000;
    api = app = await lab.start();
    assert.equal(api.epoch, epoch);
    const paused = await taskAt(api, key, "paused");
    assert.deepEqual(paused.usage, suspended.usage);
    assert.equal(await physical(), before + 1);
    if (!i) { await api.close(); app = undefined; }
  }
  await fake.queue({ scripts: [model({ tool: "finish" })] });
  await api.json("/research/resume", key);
  const completed = await taskAt(api, key, "completed");
  const { usage } = completed;
  assert.deepEqual([usage.models, usage.tools, usage.settledMu, usage.heldMu, usage.unresolved, usage.remainingMu],
    [2, 1, 120, 0, 0, request.maxCostMu - 120]);
  assert.equal(await physical(), before + 2);
  const bills = inspect(db => db.prepare("SELECT b.request_id,b.state,b.upper_mu,b.actual_mu FROM research_steps s " +
    "JOIN research_tasks t USING(task_id,revision) JOIN budget_reservations b ON b.request_id=s.request_id " +
    "AND b.owner_task_id=t.owner_task_id WHERE t.task_id=? AND t.revision=?").all(key.taskId, key.revision));
  assert.equal(bills.length, 2);
  assert.equal(new Set(bills.map(b => b.request_id)).size, 2);
  for (const bill of bills) assert.deepEqual([bill.state, bill.upper_mu, bill.actual_mu], ["SETTLED", 100, 60]);
  const [claim] = completed.report.claims;
  assert.deepEqual([completed.report.claims.length, claim.text, claim.origin], [1, statement, "external_claim"]);
  assert.equal((await claimAt(api, key, claim.claimId)).quote, statement);
  await openViews(api.origin);
  // An interrogative is not an explicit platform assignment. The actual
  // scoped follow-up must resolve to the very same frozen declaration.
  assert.deepEqual(completed.report.nextChecks.filter((s: string) => s.startsWith("待复验：")),
    ["待复验：Cobalt 3.7", "待复验：Cobalt 3.7 Linux"]);
  const focus = { kind: "research", ...key, gapIndex: completed.report.nextChecks.indexOf("待复验：Cobalt 3.7 Linux") };
  const offered = (await api.json("/watch/preview", { origin: focus })).decision;
  assert.deepEqual([offered.scope, offered.reason, offered.quotes], ["Linux", question, [statement]]);
  await show("report");
  assert.equal((await api.call("/cognitive/items/" + key.taskId + "/compile-wiki", {})).status, 404);
  assert.equal((await api.json(pending)).proposals.length, 0);
  assert.deepEqual([file(oldPage), file(otherPage), file(source)], [prior, previous, originals[0]]);
  assert.deepEqual(counters(), { wiki: 0, memory: 0, watches: 0, events: 0, todos: 0, delivered: 0 });

  // Only an explicit, separate request against the original is eligible.
  const compile = "/cognitive/items/" + primary + "/compile-wiki";
  await fake.queue({ scripts: [draft(prior + "Cobalt 3.7 supports Windows.\n")] });
  await api.json(compile, {});
  await ready(api, primary);
  assert.equal((await api.json(pending)).proposals.length, 0);
  const bad = (await api.json("/wiki/proposals?status=NEEDS_REVIEW&origin_kind=ingest")).proposals;
  assert.equal(bad.length, 1);
  assert.equal(bad[0].originId, primary);
  const badRoute = "/wiki/proposals/" + bad[0].id;
  const denied = await api.json(badRoute + "/review", {});
  assert.deepEqual([denied.proposal.canApply, denied.reviewRef], [false, null]);
  assert.equal((await api.call(badRoute + "/apply", {})).status, 409);
  assert.equal(file(oldPage), prior);
  await show("blocked");
  await fake.queue({ scripts: [draft(prior + statement + "\n")] });
  await api.json(badRoute + "/rebuild", {});
  await ready(api, primary);
  const good = (await api.json(pending)).proposals;
  assert.deepEqual([good.length, good[0].originId, good[0].path], [1, primary, oldPage]);
  assert.notEqual(good[0].id, bad[0].id);
  const route = "/wiki/proposals/" + good[0].id;
  const compiledCalls = await physical();
  assert.equal((await api.json(compile, {})).item.compileRequested, false);
  const publication = reference(claim.anchors[0], statement);
  await show("pending", publication.proof);
  const review = await api.json(route + "/review", {});
  assert(review.reviewRef && review.proposal.canApply);
  const decision = review.proposal.claims.find((row: { text: string }) => row.text === statement);
  assert.ok(decision);
  assert.equal(decision.anchors[0].versionId, claim.anchors[0].versionId);
  assert.equal(decision.anchors[0].sourceId, claim.anchors[0].sourceId);
  assert.deepEqual([decision.anchors[0].startByte, decision.anchors[0].endByte], [0, Buffer.byteLength(statement)]);
  assert.equal(decision.anchors[1].basis, "wiki_file");
  assert.equal(reference(decision.anchors[0], statement).proof, publication.proof);
  const approve = { reviewRef: review.reviewRef };
  assert.equal((await api.json(route + "/apply", approve)).proposal.status, "APPLIED");
  const written = file(oldPage);
  assert.ok(written.startsWith(prior));
  assert.equal(written, prior + publication.appendix);
  assert.equal(written.split(statement).length - 1, 1);
  assert.equal((await api.json(route + "/apply", approve)).proposal.status, "APPLIED");
  assert.equal(file(oldPage), written);
  assert.equal(file("wiki/log.md").split(good[0].id).length - 1, 1);
  assert.equal((await api.json(compile, {})).item.compileRequested, false);
  assert.equal(await physical(), compiledCalls);
  assert.equal(file(oldPage), written);

  await fake.queue({ scripts: [draft(previous + secondary + "\n")] });
  await api.json("/cognitive/items/" + other + "/compile-wiki", {});
  await ready(api, other);
  const conflict = (await api.json(pending)).proposals;
  assert.deepEqual([conflict.length, conflict[0].originId, conflict[0].path], [1, other, otherPage]);
  const otherRoute = "/wiki/proposals/" + conflict[0].id;
  const forReview = await api.json(otherRoute + "/review", {});
  assert(forReview.reviewRef && forReview.proposal.canApply);
  const bracken = forReview.proposal.claims.find((row: { text: string }) => row.text === secondary);
  assert(bracken && bracken.anchors.length === 2);
  assert.deepEqual([bracken.anchors[0].startByte, bracken.anchors[0].endByte, bracken.anchors[1].basis],
    [0, Buffer.byteLength(secondary), "wiki_file"]);
  const extra = reference(bracken.anchors[0], secondary);
  const manual = previous + "Handwritten note: preserve during approval.\n";
  writeFileSync(join(vault, otherPage), manual);
  const clash = (await api.json(otherRoute + "/apply", { reviewRef: forReview.reviewRef })).proposal;
  assert.equal(clash.status, "CONFLICT_SAVED");
  assert.equal(file(otherPage), manual);
  assert.ok(existsSync(join(vault, clash.conflictPath)) && file(clash.conflictPath).includes(secondary));
  const copy = file(clash.conflictPath);
  const cut = copy.indexOf("\n---\n\n");
  assert(cut > 0);
  const header = copy.slice(0, cut).split("\n");
  assert.equal(header.length, 5);
  assert.deepEqual(header.slice(0, 4), ["---", "targetRelPath: " + JSON.stringify(otherPage),
    "expectedBaseSha256: " + JSON.stringify(hash(previous)), "diskSha256: " + JSON.stringify(hash(manual))]);
  assert(header[4]!.startsWith("savedAt: ") && Number.isFinite(Date.parse(JSON.parse(header[4]!.slice(9)))));
  assert.equal(copy.slice(cut + 6), previous + extra.appendix);
  await show("conflict", extra.proof);
  assert.equal(counters().watches, 0);

  const chosen = { kind: "wiki", proposalId: good[0].id, claimId: decision.claimId };
  const preview = (await api.json("/watch/preview", { origin: chosen })).decision;
  assert.deepEqual(preview.quotes, [statement, "Cobalt 3.6 supports Linux."]);
  const models = await physical();
  const subscription = intent(chosen, url);
  const { watchId } = (await api.json("/watch/create", subscription)).watch;
  state.body = pageA;
  assert.equal(state.requests, 1);
  const baseline = (await api.json("/watch/check", check(watchId))).check;
  assert.deepEqual([baseline.outcome, baseline.assessment.value, baseline.notified], ["baseline", 2, false]);
  state.body += "\nOther news.";
  await api.tick(state.now += 60_001);
  assert.equal(counters().todos, 0);
  state.body = pageB;
  await api.tick(state.now += 60_001);
  await eventually(async () => counters().delivered === 1, 65_000);
  const watched = await api.json("/watch/detail", { watchId });
  assert.deepEqual([watched.history.length, watched.watch.latest.assessment.value,
    watched.watch.latest.delivered, watched.watch.origin, watched.watch.decision.quotes], [3, 4, true, chosen, preview.quotes]);
  for (const [entry, quote] of [[baseline, pageA], [watched.watch.latest, pageB]] as const) {
    const point = await api.json("/watch/locate", { watchId, checkId: entry.checkId });
    assert.deepEqual([point.quote, point.startByte, point.endByte], [quote, 0, Buffer.byteLength(quote)]);
  }
  await show("change");
  const stop = { watchId, ruleVersion: 1 };
  assert.equal((await api.json("/watch/cancel", stop)).watch.active, false);
  await show("cancelled");
  await closeViews();
  await api.tick(state.now += 60_001);
  assert.equal(state.requests, 4);
  assert.equal(await physical(), models);
  assert.deepEqual(counters(), { wiki: 3, memory: 0, watches: 1, events: 2, todos: 1, delivered: 1 });
  // Two independent controls. Neither is an answer judged correct at zero cost.
  for (const [extra, reason] of [[{ entry: "chat", itemIds: [] }, "missing_source"],
    [{ maxCostMu: 99, parent: key }, "cost_limit"]] as const) {
    const r = await api.json("/research/create", { ...research(primary, state.now), receipt: randomUUID(), ...extra });
    const partial = await taskAt(api, ref(r.task), "partial");
    if (reason === "cost_limit") assert.deepEqual(ref(partial), { taskId: key.taskId, revision: 2 });
    else assert.notEqual(partial.taskId, key.taskId);
    assert.deepEqual([partial.reason, partial.usage.models, partial.usage.settledMu], [reason, 0, 0]);
  }
  assert.equal(await physical(), models);
  assert.equal((await claimAt(api, key, claim.claimId)).quote, statement);
  assert.deepEqual([file(oldPage), file(otherPage), file(source), file(webSource)], [written, manual, ...originals]);
  assert.deepEqual((await taskAt(api, key, "completed")).report, completed.report);
  const final = counters();
  assert.deepEqual([final.wiki, final.memory, final.events, final.todos, final.delivered], [3, 0, 2, 1, 1]);
  assert.equal(flowFrames, withViews ? 8 : 0);
  console.log(JSON.stringify({ status: "PASS", captures: items.length, duplicates: again.length,
    located: 4, interruptions: 1, reopens: 2, approvedWrites: 1, conflicts: 1,
    historyEvents: final.events, notifications: final.delivered, exhausted: 1, zeroWrites: final.memory, flowFrames, browser }));
} finally {
  try { await closeViews(); }
  finally { try { await app?.close(); } finally { await lab.close(); } }
}
