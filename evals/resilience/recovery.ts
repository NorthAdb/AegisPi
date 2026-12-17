import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { startFakeModelServer } from "../../tests/fakes/client.ts";
import { eventually, openCognitiveFixture, owner, router, triage } from "../../tests/fakes/cognitive-fixture.ts";
import { answer, benchEnvironment, report, withScratch } from "../cognition/support.ts";

function evidence(script: string, args: string[] = []) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", timeout: 120_000 });
  if (result.error || result.signal || result.status !== 0) {
    const detail = (result.stderr || "").match(/(?:AssertionError|TypeError|Error)[^\r\n]*/)?.[0]
      ?.replace(/(?:[A-Za-z]:[\\/]|\/(?:tmp|home|mnt|Users|var)\/)[^\s'"]+/g, "<scratch>");
    const reason = (result.error as NodeJS.ErrnoException | undefined)?.code ?? result.signal ?? "exit " + result.status;
    throw new Error(script + " failed (" + reason + ") " + (detail ?? ""));
  }
  return JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1)!);
}

const recovery = evidence("tests/inbox/cognitive-pipeline.ts") as {
  status: string; forceKills: number; killedAt: string[]; captured: number; archives: number;
  stuck: number; overwritten: number; conflictSaved: boolean;
};
const { suite: [loop] } = evidence("tests/performance/watchdog.ts", ["--loop-evidence"]) as {
  suite: { terminated: number; physicalRequests: number; extraModelRequests: number; extraModelCostMu: number }[];
};

const briefing = await withScratch(async (root) => {
  const vault = path.join(root, "Vault");
  mkdirSync(vault);
  const morning = Date.UTC(2026, 11, 6, 7);
  const fake = await startFakeModelServer(path.join(root, "model"));
  try {
    const fixture = await openCognitiveFixture(path.join(root, "data"), vault, fake.baseUrl, undefined, { now: morning - 3_600_000 });
    try {
      const api = fixture.cognitive.console(owner.principalId, owner.scopeId);
      await fake.queue({ scripts: [answer(router, triage("skim"))] });
      const text = "# [Grok-Briefing]\n\n## Concurrent morning fixture\nhttps://benchmark.invalid/morning\n亮点：并发早报校验。";
      const [first] = api.capture(text);
      assert.ok(first);
      const repetitions = 24;
      const repeats = await Promise.all(Array.from({ length: repetitions }, async () => api.capture(text)[0]));
      assert.ok(repeats.every((entry) => entry?.duplicate && entry.id === first.id));
      await eventually(async () => api.item(first.id)?.status === "READY");
      await fake.queue({ scripts: [{
        ...answer(router, { highlights: [{ itemId: first.id, summary: "Morning canary", topics: [] }] }),
        kind: "hold_then_text", holdBarrierKey: "concurrent-briefing",
      }] });
      const initial = fixture.tick(morning);
      let concurrent: Promise<void>[] = [];
      try {
        assert.equal((await fake.waitBarrier("concurrent-briefing")).arrived, true);
        concurrent = Array.from({ length: repetitions }, () => fixture.tick(morning));
      } finally {
        await fake.releaseBarrier("concurrent-briefing");
        await Promise.all([initial, ...concurrent]);
      }
      const files = readdirSync(path.join(vault, "briefings"));
      assert.equal(files.length, 1);
      const brief = path.join(vault, "briefings", files[0]!);
      const published = readFileSync(brief, "utf8");
      assert.match(published, /Morning canary/);
      await fixture.tick(morning + 60_001);
      assert.equal(readFileSync(brief, "utf8"), published);
      const rows = Number(fixture.host.govDb.prepare("SELECT count(*) AS n FROM cognitive_briefings").get()?.n);
      const archives = readdirSync(path.join(vault, "raw"), { recursive: true, encoding: "utf8" })
        .filter((file) => path.basename(file) === "source.md").length;
      const requests = (await fake.stats()).totalPhysicalRequests;
      assert.deepEqual({ rows, archives, requests }, { rows: 1, archives: 1, requests: 2 });
      return { concurrentTriggers: repetitions + 1, laterTriggers: 1, repeatCaptures: repetitions,
        rows, files: files.length, archives, modelRequests: requests };
    } finally { await fixture.close(); }
  } finally { await fake.stop(); }
});

assert.equal(recovery.status, "PASS");
assert.equal(recovery.forceKills, 2);
assert.deepEqual(recovery.killedAt, ["TRIAGING", "WIKI_COMPILE"]);
assert.equal(recovery.stuck, 0);
assert.equal(recovery.archives, recovery.captured);
assert.equal(recovery.overwritten, 0);
assert.ok(recovery.conflictSaved);
assert.ok(loop);
assert.equal(loop.terminated, 1);
assert.equal(loop.extraModelRequests, 0);
assert.equal(loop.extraModelCostMu, 0);
report("axis-c", { axis: "C", status: "PASS", environment: benchEnvironment(), passedScenarios: 5,
  stuckProcessing: recovery.stuck, duplicateBriefings: Math.max(briefing.rows, briefing.files) - 1,
  duplicateArchives: recovery.archives - recovery.captured + briefing.archives - 1, overwrittenHandwrittenNotes: recovery.overwritten,
  conflictSavedRate: Number(recovery.conflictSaved), watchdogNoExtraModelCostRate: loop.terminated,
  recovery, briefing, watchdog: loop });
