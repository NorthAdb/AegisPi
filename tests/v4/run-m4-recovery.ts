// H01 process loss on a real pair. No timer shim and no direct ledger
// writes: observe the actual notification worker across the last two cuts.
import assert from "node:assert/strict";
import { eventually, router } from "../v3/cognitive-fixture.ts";
import { approve, archive, check, intent, pageA, pageB, startLab } from "./m4-http-fixture.ts";

const lab = await startLab();
const { state, fake, url, inspect } = lab;
type Api = Awaited<ReturnType<typeof lab.start>>;
let current: Api | undefined;
let epoch = "";
let kills = 0, reopens = 0, replays = 0;
async function start() {
  current = await lab.start();
  if (epoch) {
    assert.equal(current.epoch, epoch);
    reopens++;
  } else epoch = current.epoch;
  return current;
}
async function kill() {
  assert(current);
  await current.crash();
  current = undefined;
  kills++;
}
async function close() {
  await current?.close();
  current = undefined;
}
function events() {
  return inspect(db => [
    "watch_events", "watch_reminders", "audit_events WHERE event_type='todo_reminder_fired'",
  ].map(table => Number(db.prepare("SELECT count(*) n FROM " + table).get()?.n)));
}
const stats = async () => (await fake.stats()).totalPhysicalRequests;
try {
  let api = await start();
  const source = await archive(api, fake);
  const { origin } = await approve(api, fake, source.itemId);
  const { target } = await api.json("/watch/options", {});
  const paidIntent = { ...intent(origin, url), quoteTarget: target };
  const { watch } = await api.json("/watch/create", paidIntent);
  const command = check(watch.watchId);
  const before = await stats();
  assert.equal(state.requests, 0);
  await fake.queue({ scripts: [{ kind: "hold_then_text", modelId: router, holdBarrierKey: "observing",
    text: JSON.stringify({ evidenceQuote: pageA }) }] });
  const running = api.call("/watch/check", command).then(() => "response", () => "disconnected");
  try {
    assert.equal((await fake.waitBarrier("observing", 30_000)).arrived, true);
    const beforeKill = (await api.json("/watch/detail", { watchId: watch.watchId })).watch.latest;
    assert.deepEqual([beforeKill.status, beforeKill.cost.requests, beforeKill.cost.heldMu], ["running", 1, 100]);
    assert.equal(await stats(), before + 1);
    await kill();
    assert.equal(await running, "disconnected");
  } finally { await fake.releaseBarrier("observing"); }
  for (let attempt = 0; attempt < 2; attempt++) {
    state.now += 1000;
    api = await start();
    const id = (await api.json("/watch/create", paidIntent)).watch.watchId;
    assert.equal(id, command.watchId);
    const { check: saved, history } = await api.json("/watch/check", command);
    replays++;
    assert.deepEqual([history.length, saved.outcome, saved.reason, saved.versionId, saved.notified],
      [1, "interrupted", "host_interrupted", null, false]);
    assert.deepEqual([saved.cost.requests, saved.cost.heldMu + saved.cost.conservativeMu, saved.cost.unresolved],
      [1, 100, 1]);
    assert.deepEqual([await stats(), state.requests], [before + 1, 1]);
    assert.deepEqual(events(), [0, 0, 0]);
    if (!attempt) await close();
  }
  await api.json("/watch/cancel", { watchId: command.watchId, ruleVersion: 1 });

  const local = intent(origin, url);
  const { watchId } = (await api.json("/watch/create", local)).watch;
  const initial = check(watchId);
  assert.equal((await api.json("/watch/check", initial)).check.outcome, "baseline");
  state.body = pageB;
  // The child advances its real injected business clock and runs the radar.
  // The separate 30 s delivery poller has not yet dispatched the new todo.
  await api.tick(state.now += 60_001);
  const changed = (await api.json("/watch/detail", { watchId })).watch.latest;
  assert.deepEqual([changed.trigger, changed.notified, changed.delivered], ["scheduled", true, false]);
  assert.deepEqual(events(), [1, 1, 0]);
  await kill();
  for (let attempt = 0; attempt < 2; attempt++) {
    state.now += 1000;
    api = await start();
    assert.deepEqual(events(), [1, 1, 0]);
    const { watch: fixed, history } = await api.json("/watch/create", local);
    replays++;
    assert.deepEqual([fixed.watchId, history.length, fixed.latest.todoId, fixed.latest.delivered],
      [watchId, 2, changed.todoId, false]);
    if (!attempt) await close();
  }
  // Do not fake delivery by refreshing the page or counting an SSE signal.
  await eventually(async () => events()[2] === 1, 65_000);
  assert.deepEqual(events(), [1, 1, 1]);
  assert.equal((await api.json("/watch/detail", { watchId })).watch.latest.delivered, true);
  await kill();
  for (let attempt = 0; attempt < 2; attempt++) {
    state.now += 1000;
    api = await start();
    const { watch: fixed, history } = await api.json("/watch/receipt", { receipt: local.receipt });
    assert.deepEqual([fixed.watchId, history.length, fixed.latest.todoId, fixed.latest.delivered],
      [watchId, 2, changed.todoId, true]);
    assert.equal((await api.json("/watch/check", initial)).check.outcome, "baseline");
    replays++;
    const cancel = { watchId, ruleVersion: 1 };
    assert.equal((await api.json("/watch/cancel", cancel)).watch.active, false);
    await api.tick(state.now += 60_001);
    assert.deepEqual(events(), [1, 1, 1]);
    assert.deepEqual([await stats(), state.requests], [before + 1, 3]);
    if (!attempt) await close();
  }
  assert.deepEqual([kills, reopens, replays], [3, 6, 6]);
  const [, todos, deliveryEvents] = events();
  console.log(JSON.stringify({ status: "PASS", kills, reopens, physicalRequests: await stats() - before,
    replays, todos, deliveryEvents }));
} finally {
  try { await close(); } finally { await lab.close(); }
}
