// M4 hosted receipts. Mandatory commands fail closed; record every independent
// outcome, never replace a failed command with its comparison or an old score.
import { publishCommandSummary } from "../support/ci-summary.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { signedScript, capturePng, cjk, fontRows, selectBrowserEngine, type Font, type Engine } from "../support/visual-evidence.ts";
import { verifyM4Lineage } from "../follow/provenance.ts";

const reviewed = "1c6623cbf703653dd3463a0ac1ad6aed0aef475f";
const preregistered = "306cb090655067f0a2d001e51372bafe8516beca";
const contract = "evals/follow/acceptance-contract.json";
const [, , baseFlag, baseDir, outFlag, outDir] = process.argv;
assert(baseFlag === "--baseline" && baseDir && outFlag === "--out" && outDir && process.argv.length === 6,
  "Usage: node tests/suites/follow.ts --baseline <built research baseline> --out <new directory>");
const candidate = process.cwd();
const baseline = resolve(baseDir);
const out = resolve(outDir);
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
const sha = git(candidate, "rev-parse", "HEAD");
const head = process.env.FOLLOW_HEAD_SHA ?? sha;
assert.match(head, /^[a-f0-9]{40}$/);
assert.equal(sha, process.env.GITHUB_SHA ?? sha);
assert.equal(git(baseline, "rev-parse", "HEAD"), reviewed);
assert.equal(git(candidate, "rev-parse", "HEAD:" + contract), preregistered);
const pullRequest = process.env.GITHUB_EVENT_NAME === "pull_request";
if (pullRequest) assert(process.env.FOLLOW_HEAD_SHA && process.env.GITHUB_SHA && process.env.GITHUB_REF);
const lineage = verifyM4Lineage(candidate, head, sha, pullRequest ? process.env.GITHUB_REF! : undefined);
assert.equal(lineage.reviewed, reviewed);
console.log("Follow lineage " + JSON.stringify(lineage));
git(candidate, "merge-base", "--is-ancestor", head, sha);
for (const cwd of [candidate, baseline]) {
  assert.equal(git(cwd, "rev-parse", "--is-shallow-repository"), "false");
  git(cwd, "diff", "--quiet", "HEAD");
  assert(existsSync(join(cwd, "web/dist/index.html")));
}
assert.equal(process.version, "v22.23.5");
assert.equal(process.versions.sqlite, "3.54.1");
if (process.env.GITHUB_ACTIONS === "true") assert.equal(process.env.FOLLOW_NPM_VERSION, "10.9.9");

type Group = { denominator: number; cases: unknown[]; commands: string[] };
const spec = JSON.parse(readFileSync(contract, "utf8")) as {
  reviewedM3: string; version: string; groups: Record<string, Group>; crossGate: { commands: string[] };
};
assert.equal(spec.reviewedM3, reviewed);
assert.equal(spec.version, "m4.v1");
assert.deepEqual(Object.entries(spec.groups).map(([id, g]) => [id, g.denominator, g.cases.length]),
  [["H01", 7, 7], ["H02", 7, 7], ["H03", 6, 6], ["H04", 5, 5], ["H05", 6, 6]]);
const core = [
  "tests/follow/migration.ts", "tests/follow/migration.ts --paired", "tests/follow/store.ts",
  "tests/follow/evidence.ts", "tests/follow/projection.ts", "tests/follow/runtime.ts",
  "tests/follow/recovery.ts", "tests/follow/assets.ts", "evals/follow/value.ts",
  "tests/suites/knowledge-workflows.ts",
];
const views = ["tests/follow/materials.ts", "tests/follow/browser.ts"];
// Translate only the registered command strings. Execution uses the fixed list below.
const registered: Record<string, string> = {
  "tests/v4/run-v4-integration.ts": "tests/suites/knowledge-workflows.ts",
  "tests/v4/run-m4-assets.ts": "tests/follow/assets.ts",
  "tests/v4/run-m4-browser.ts": "tests/follow/browser.ts",
  "tests/v4/run-m4-evidence.ts": "tests/follow/evidence.ts",
  "tests/v4/run-m4-materials.ts": "tests/follow/materials.ts",
  "tests/v4/run-m4-migration.ts": "tests/follow/migration.ts",
  "tests/v4/run-m4-recovery.ts": "tests/follow/recovery.ts",
  "tests/v4/run-m4-runtime.ts": "tests/follow/runtime.ts",
  "tests/v4/run-m4-store.ts": "tests/follow/store.ts",
  "evals/v4-m4/run-value.ts": "evals/follow/value.ts"
};
function currentCommand(command: string) {
  const [node, file, ...args] = command.split(" ");
  assert(node === "node" && file && Object.hasOwn(registered, file));
  return [node, registered[file], ...args].join(" ");
}
// The fixture is not an executable command source. Cross-check our fixed list.
assert.deepEqual(new Set([...core, ...views].map(c => "node " + c)), new Set([
  ...Object.values(spec.groups).flatMap(g => g.commands.map(currentCommand)), ...spec.crossGate.commands.map(currentCommand), "node tests/follow/projection.ts",
]));

type Report = Record<string, unknown>;
type Command = {
  checkout: "candidate" | "research-baseline"; command: string; browser?: Engine; product?: string;
  status: "PASS" | "FAIL" | "NOT_RUN"; exitCode: number | null; signal: string | null; durationMs: number;
  receipt?: unknown; issue?: string; location?: string; testLocation?: string; lastStage?: string;
};
type Visual = {
  label: string; checkoutSha: string; browser: Engine; verified: boolean; count: number; product?: string;
  captureProbe?: "INVALID_EMPTY_CDP" | "INVALID" | "VALID"; emptyFontSlots?: number[]; fontSamples?: Font[][];
};
const commands: Command[] = [], visual: Visual[] = [];
const images: { name: string; sha256: string }[] = [];
const results = {
  lineage, reviewedM3: reviewed, branchHead: head, testedCommit: sha, testedTree: git(candidate, "rev-parse", "HEAD^{tree}"),
  contractBlob: preregistered, node: process.version, npm: process.env.FOLLOW_NPM_VERSION, sqlite: process.versions.sqlite,
  arch: process.arch, platform: process.platform, startedAt: new Date().toISOString(), commands, visual, images,
  scope: "Synthetic fixtures only. No natural repeat samples or human acceptance. Research and historical jobs are separate.",
};
mkdirSync(out);
const scratch = mkdtempSync(join(tmpdir(), "follow-ci-"));
const save = () => writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2) + "\n");

// No raw log, local path, model reply, item ID or arbitrary application string
// goes to the receipt. Failure locations are restricted to source coordinates.
const fields = new Set((
  "status schema direct blank interrupted collision reopenedAfterKill preservedTables retained heldMu settledMu oldReminders " +
  "published running completed paired oldRefsReadable laterRevocation watchChecks watchReminders vaultEdit restoredMu " +
  "afterBackupMuOnlyInRollbackCopy automaticReconciliation legacyAcceptedMismatch h02 h03 cases met unmet unknown " +
  "invalidRules anchors additive scopes wikiClaims history edited expired missing revoked research unrelated modelCalls notifications " +
  "groups categories preflight offline switched rebuilt restored incomplete missingItem affected inFlight inFlightReason " +
  "pairedRefusal resumed rebuiltCounts activeGrants modelRequests observations versions events reminders researchSettledMu " +
  "synthetic reason minutes overall saved added net historyOnly prepare review correct upkeep corrections preparationErrors " +
  "falseAlerts validCitations citations reuses decisionsChanged covered coverageTotal threeAnswers mismatches regressions historyRegressions costs branch actualMu attempts cacheHits " +
  "sameToolWrongAnswer controls officialSideEffects memory permission wiki external storage physicalRequests naturalRepeats " +
  "naturalEvidence conclusion assertions reads modelAttempts delivered hostChecks scheduled localObservations modelObservations " +
  "independence watchTurns feedTurns enqueues nightNotices focusInView focusBounds watchRetired " +
  "factIdentity delayed replayed watchHints sameInstant projected afterRegrant ordinary stored " +
  "approvedModelRequests rejectedTargets todos deliveryEvents ordinaryDuplicates cancelled late kills reopens replays captures " +
  "duplicates located interruptions approvedWrites conflicts historyEvents exhausted zeroWrites " +
  "delayedConfirmation returnTrip retrigger races killPoints reopensPerPoint watchDelivered flowFrames " +
  "wikiWatches researchWatches watchScreens watchReceipts watchCancels materialChecks " +
  "shotCount samples viewportWidth researchGlyphs expectedGlyphs platformGlyphs inkGlyphs distinctGlyphs " +
  "records subjectIndex entry order group calls matrix physicalIncludingCaptures hostTasks screenshotsRequested checkedFrames " +
  "sidebarChecks lostReceiptCreates pausedResume closedBrowser restart readRevoked noWriteback realModel humanReview"
).split(" "));
const labels = new Set((
  "PASS FAIL COMPLETED REFUSED FAILED BLOCKED UNEVALUATED NOT_RUN MATCHED in_memory 尚无证据 " +
  "restored retained untouched ordinary noHistory original accepted decision provenance report history capture/source.md engine_unavailable " +
  "selection chat normal reversed sufficient lookup gap completed partial"
).split(" "));
function safe(value: unknown): unknown {
  if (typeof value === "boolean" || typeof value === "number" && Number.isFinite(value) || value === null) return value;
  if (typeof value === "string" && labels.has(value)) return value;
  if (Array.isArray(value)) return value.map(safe).filter(v => v !== undefined);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([k]) => fields.has(k)).map(([k, v]) => [k, safe(v)]));
  }
  return undefined;
}
function terminal(output: string): Report {
  // Every entry ends with exactly one result. Accept a pretty-printed
  // object, but not an earlier failure hidden behind a final PASS.
  const lines = output.trim().split(/\r?\n/);
  const start = lines.findIndex(line => line.trimStart().startsWith("{"));
  assert(start >= 0);
  const report = JSON.parse(lines.slice(start).join("\n"));
  assert(report?.status === "PASS");
  return report;
}
const counts = (row: Report, keys: string[], minimum = 0) => {
  for (const k of keys) assert(Number.isSafeInteger(row[k]) && Number(row[k]) >= minimum, "Incomplete count: " + k);
};

// Independent candidate expectation. The historical inputs and interrupted
// transaction must still report their original versions.
const expectedSchema = 26;
function check(entry: string, report: Report) {
  switch (entry) {
    case "tests/follow/migration.ts":
      assert.deepEqual([report.schema, report.direct, report.blank, report.interrupted, report.collision, report.reopenedAfterKill],
        [[22, 23, expectedSchema, expectedSchema], [22, expectedSchema], [expectedSchema, expectedSchema], 23, 23, 2]);
      assert.deepEqual(report.retained,
        { heldMu: 100, settledMu: 37, oldReminders: 1, published: 1, running: 1, completed: 1 });
      break;
    case "tests/follow/migration.ts --paired":
      assert.deepEqual([report.schema, report.paired, report.oldRefsReadable, report.laterRevocation, report.vaultEdit,
        report.restoredMu, report.afterBackupMuOnlyInRollbackCopy, report.automaticReconciliation],
        [expectedSchema, "restored", false, "retained", "untouched", 37, 41, false]);
      assert.deepEqual([report.watchChecks, report.watchReminders], [2, 1]);
      break;
    case "tests/follow/store.ts":
      assert.deepEqual([report.schema, report.returnTrip, report.retrigger, report.killPoints, report.reopensPerPoint],
        [expectedSchema, [3, 2, 1], 2, 4, 2]);
      counts(report, ["delayedConfirmation", "observations", "versions", "races"], 1);
      assert.deepEqual(report.factIdentity, { cases: 16, events: 19, reminders: 11, delayed: 4, replayed: 16, duplicates: 0 });
      assert.deepEqual(report.watchHints, { sameInstant: 2, projected: 2, delivered: 2, afterRegrant: 0, ordinary: 1, stored: 0 });
      break;
    case "tests/follow/evidence.ts": {
      assert.equal(report.legacyAcceptedMismatch, true);
      assert.equal(report.notifications, 0);
      assert.equal(report.modelCalls, 0);
      const h = report.h02 as Report;
      counts(h, ["cases", "met", "unmet", "unknown", "invalidRules", "anchors"], 1);
      assert.equal(h.cases, Number(h.met) + Number(h.unmet) + Number(h.unknown));
      assert(Number(h.cases) >= 131 && Number(h.invalidRules) >= 14);
      assert.deepEqual(h.controls, { cases: 6, todos: 2, deliveryEvents: 2, replays: 6, falseAlerts: 0 });
      counts(report.h03 as Report, ["wikiClaims", "additive", "scopes", "history", "edited", "expired", "missing", "revoked", "research", "unrelated"], 1);
      assert.deepEqual((report.h03 as Report).controls, { cases: 40 });
      break;
    }
    case "tests/follow/projection.ts":
      counts(report, ["assertions", "reads", "modelAttempts", "delivered"], 1);
      assert.deepEqual([report.independence, report.watchTurns, report.feedTurns, report.enqueues], [[true, true], 2, 2, 2]);
      break;
    case "tests/follow/runtime.ts":
      counts(report, ["hostChecks", "scheduled", "localObservations", "modelObservations", "approvedModelRequests",
        "rejectedTargets", "todos", "deliveryEvents", "ordinaryDuplicates", "cancelled", "late", "revoked"], 1);
      assert.equal(report.ordinaryDuplicates, 1);
      assert.deepEqual([report.scheduled, report.localObservations, report.modelObservations,
        report.approvedModelRequests, report.rejectedTargets, report.todos, report.deliveryEvents, report.late, report.revoked],
        [7, 7, 3, 3, 4, 3, 3, 2, 1]);
      break;
    case "tests/follow/recovery.ts":
      counts(report, ["kills", "reopens", "physicalRequests", "replays", "todos", "deliveryEvents"]);
      assert.deepEqual([report.kills, report.reopens, report.physicalRequests, report.replays, report.todos, report.deliveryEvents],
        [3, 6, 1, 6, 1, 1]);
      break;
    case "tests/suites/knowledge-workflows.ts":
      counts(report, ["captures", "duplicates", "located", "interruptions", "reopens", "approvedWrites", "conflicts",
        "historyEvents", "notifications", "exhausted", "zeroWrites"]);
      assert.deepEqual([report.captures, report.duplicates, report.located, report.interruptions, report.reopens,
        report.approvedWrites, report.conflicts, report.historyEvents, report.notifications, report.exhausted,
        report.zeroWrites, report.flowFrames], [4, 1, 4, 1, 2, 1, 1, 2, 1, 1, 0, 8]);
      break;
    case "tests/follow/assets.ts":
      assert.deepEqual([report.groups, report.preflight, report.offline, report.switched, report.rebuilt, report.restored,
        report.incomplete, report.missing, report.inFlight, report.inFlightReason, report.pairedRefusal, report.resumed],
        [5, 6, 6, 6, 6, 6, 5, ["original"], 1, "engine_unavailable", true, 0]);
      break;
    case "evals/follow/value.ts": {
      const synthetic = report.synthetic as Report;
      assert.deepEqual([report.groups, synthetic.minutes, synthetic.overall, synthetic.historyOnly,
        synthetic.threeAnswers, synthetic.regressions, synthetic.historyRegressions, report.naturalRepeats, report.naturalEvidence, report.conclusion],
        [6, [12, 8, 9], { saved: 6, added: 3, net: 3 }, { saved: 2, added: 3, net: -1 },
          ["PASS", "PASS", "PASS"], 1, 1, 0, "NOT_RUN", "尚无证据"]);
      break;
    }
    case "tests/follow/materials.ts":
      assert.equal(report.materialChecks, 6);
      break;
    case "tests/follow/browser.ts": {
      assert.deepEqual([report.wikiWatches, report.researchWatches, report.watchScreens], [1, 1, 32]);
      assert.deepEqual([report.watchChecks, report.watchReminders, report.watchDelivered, report.watchReceipts, report.watchCancels],
        [8, 1, 1, 1, 2]);
      assert.deepEqual([report.nightNotices, report.focusInView, report.watchHints, report.watchRetired], [5, 6, 2, 3]);
      const bounds = report.focusBounds;
      const layouts = [[640, 400], [320, 480], [640, 320]];
      assert(Array.isArray(bounds) && bounds.length === 6);
      for (const [i, row] of bounds.entries()) {
        assert(Array.isArray(row) && row.length === 7 && row.every(Number.isFinite));
        assert.deepEqual(row.slice(0, 3), [...layouts[Math.floor(i / 2)]!, i % 2]);
        const [, height, , start, top, bottom, end] = row;
        assert(0 <= start && start <= top && top < bottom && bottom <= end && end <= height);
      }
      break;
    }
    case "tests/research/browser.ts": {
      const records = report.records as Report[];
      assert.deepEqual([report.matrix, records.length, report.checkedFrames, report.screenshotsRequested, report.noWriteback,
        report.readRevoked, report.restart, report.realModel, report.humanReview], [24, 24, 40, true, true, true, true, "NOT_RUN", "NOT_RUN"]);
      for (const subject of [0, 1]) for (const entry of ["selection", "chat"]) for (const order of ["normal", "reversed"]) {
        for (const group of ["sufficient", "lookup", "gap"]) {
          const hits = records.filter(r => r.subjectIndex === subject && r.entry === entry && r.order === order && r.group === group);
          assert.equal(hits.length, 1);
          assert.deepEqual([hits[0]!.status, hits[0]!.calls], [group === "gap" ? "partial" : "completed", group === "lookup" ? 2 : 1]);
        }
      }
      break;
    }
  }
}

const product = (value: unknown) => {
  assert(typeof value === "string" && /^[A-Za-z]+\/[0-9]+(?:\.[0-9]+){1,4}$/u.test(value));
  return value;
};
function checkedFonts(groups: Font[][], live: boolean): Font[][] {
  return fontRows(groups).map((set, i) => {
    // Preserve an empty legacy sample as invalid; never allow missing live
    // evidence or a bad observed CJK result to be replaced by a good one.
    if (!live && !set.length) return [];
    assert.equal(set.reduce((n, f) => n + f.glyphCount, 0), [4, 5, 7, 14][i % 4]);
    if (i % 4 === 0) assert(set.every(f => !f.isCustomFont && cjk.test(f.familyName)));
    return set;
  });
}
function liveFonts(row: Report, checkoutSha: string) {
  assert.equal(row.checkoutSha, checkoutSha);
  const samples = row.samples as Report[];
  assert.deepEqual(samples.map(v => v.viewportWidth), [1280, 390]);
  return { status: "PASS", checkoutSha, samples: samples.map(({ viewportWidth, fontSamples, researchGlyphs }) => {
    assert(Array.isArray(researchGlyphs) && researchGlyphs.length === 2);
    for (const g of researchGlyphs) {
      assert.deepEqual([g.expectedGlyphs, g.platformGlyphs, g.inkGlyphs, g.distinctGlyphs], [4, 4, 4, 4]);
    }
    return { viewportWidth, fontSamples: checkedFonts(fontSamples as Font[][], true), researchGlyphs: safe(researchGlyphs) };
  }) };
}

function run(command: string, cwd = candidate, browser?: Engine, enabled = true, args: string[] = []) {
  const [file, ...rest] = command.split(" ");
  assert(file);
  const entry = cwd === baseline ? signedScript(file) : file;
  const row: Command = {
    command: "node " + [command, ...args.map(a => a.replace(scratch, "<scratch>"))].join(" "),
    checkout: cwd === candidate ? "candidate" : "research-baseline",
    browser, status: "NOT_RUN", exitCode: null, signal: null, durationMs: 0,
  };
  console.log("Starting " + row.checkout + " " + (browser ?? "") + " " + row.command);
  const start = performance.now();
  if (!enabled) row.issue = "HOSTED_BROWSER_MISSING";
  else if (!existsSync(join(cwd, entry))) row.issue = "REQUIRED_ENTRY_MISSING";
  else {
    const child = spawnSync(process.execPath, [entry, ...rest, ...args], {
      cwd, encoding: "utf8", windowsHide: true, maxBuffer: 8 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
    });
    row.durationMs = Math.round(performance.now() - start);
    row.exitCode = child.status;
    row.signal = child.signal;
    row.status = "FAIL";
    if (child.status !== 0 || child.error || child.signal) {
      row.issue = child.error ? "EXECUTION_ERROR" : "COMMAND_FAILED";
      const frames = (child.stderr ?? "").replaceAll("\\", "/").match(/(?:tests|src|evals)\/[A-Za-z0-9/_.-]+\.ts:\d+(?::\d+)?/gu) ?? [];
      row.location = frames[0];
      row.testLocation = frames.find(frame => frame.startsWith(entry + ":"));
      const progress = (child.stdout ?? "").trim().split(/\r?\n/);
      const allowed = [
        ...flow.map(s => "Integrated browser: " + s),
        ...[...watch, "opt-in", "pending research premise"].map(s => "Follow browser: " + s),
        ...["item", "page", "extra"].flatMap(s => [0, 1].map(i => "Follow same-title " + s + "/" + i)),
      ];
      row.lastStage = progress.findLast(s => allowed.includes(s));
    } else {
      try {
        const report = terminal(child.stdout);
        row.receipt = safe(report);
        check(command, report);
        if (file === "tests/browser/fonts.ts") row.receipt = liveFonts(report, cwd === candidate ? sha : reviewed);
        if (file?.endsWith("/browser.ts") || file === "tests/suites/knowledge-workflows.ts") row.product = product(report.browser);
        row.status = "PASS";
      } catch (e) {
        row.issue = "INVALID_RECEIPT";
        row.location = e instanceof Error ? e.stack?.match(/tests[\\/]suites[\\/]follow\.ts:\d+(?::\d+)?/u)?.[0] : undefined;
      }
    }
  }
  commands.push(row);
  save();
  console.log(JSON.stringify(row));
  return row;
}

const paired = ["1280x800", "390x844"];
const g05: Record<string, string[]> = {
  "01-offline": paired, "02-login": paired, "03-chat-empty": paired.slice(0, 1),
  "04-chat": paired, "05-approvals": paired, "06-workspace": paired, "07-memory": paired,
  "08-command-palette": paired.slice(0, 1), "09-settings": paired, "10-audit-drawer": paired.slice(0, 1),
  "11-reading": ["1024x800", "1536x960", "640x400"], "12-mobile": paired.slice(1),
  "13-warning": paired.slice(0, 1), "14-review": paired.slice(0, 1), "15-source": paired,
  "16-analysis": paired.slice(0, 1), "17-title": paired.slice(0, 1), "18-budget": paired,
};
const research = ["blank", "empty", "no-sources", "selection", "running", "recovery", "report", "evidence", "partial", "unavailable"];
const flow = ["reading", "paused", "report", "blocked", "pending", "conflict", "change", "cancelled"];
const watch = ["empty", "confirm", "baseline", "change", "history", "gap", "cancelled", "unavailable"];
function screenshots(label: string, command: Command, controls?: Command) {
  const expected = label === "flow" ? Object.fromEntries(flow.map(k => [k, ["1280x800"]])) : label.startsWith("g05-") ? g05 :
    Object.fromEntries((label.startsWith("research-") ? research : watch).map(k => [k, paired]));
  const folder = join(scratch, label);
  const state: Visual = { label, verified: false, count: 0, checkoutSha: command.checkout === "candidate" ? sha : reviewed,
    browser: command.browser!, product: command.product };
  visual.push(state);
  try {
    const names = new Map<string, string>();
    for (const [stage, sizes] of Object.entries(expected)) for (const size of sizes) for (const theme of label === "flow" ? ["light"] : ["dark", "light"]) {
      names.set([stage, size, theme].join("-") + ".png", size);
    }
    mkdirSync(join(out, label));
    for (const file of readdirSync(folder, { withFileTypes: true })) {
      if (!file.name.endsWith(".png")) continue;
      assert(file.isFile() && names.has(file.name));
      images.push(capturePng(folder, out, label, file.name, names.get(file.name)!));
      state.count++;
    }
    assert.equal(state.count, names.size);
    assert.equal(command.status, "PASS");
    if (label.startsWith("g05-")) {
      const manifest = JSON.parse(readFileSync(join(folder, "manifest.json"), "utf8"));
      assert.equal(manifest.commit, state.checkoutSha);
      assert.equal(manifest.label, label.slice(4));
      assert.equal(manifest.shotCount, names.size);
      assert.deepEqual(manifest.shots.map((s: { name: string }) => s.name).sort(), [...names.keys()].sort());
      state.product = product(manifest.environment.browser);
      state.captureProbe = "INVALID";
      const rows = JSON.parse(readFileSync(join(folder, "fonts.json"), "utf8"));
      state.fontSamples = checkedFonts(rows.fonts.map((s: { fonts: Font[] }) => s.fonts), false);
      state.emptyFontSlots = state.fontSamples.flatMap((sample, i) => sample.length ? [] : [i]);
      state.captureProbe = state.emptyFontSlots.length ? "INVALID_EMPTY_CDP" : "VALID";
      assert.equal(controls?.status, "PASS");
    }
    state.verified = true;
  } catch (e) {
    const line = e instanceof Error ? e.stack?.match(/follow\.ts:\d+(?::\d+)?/u)?.[0] : undefined;
    console.error("Missing or invalid visual evidence: " + label + " " + (line ?? ""));
  }
  console.log(JSON.stringify(state));
  save();
}

try {
  save();
  for (const command of core) {
    if (command !== "tests/suites/knowledge-workflows.ts") {
      run(command);
      continue;
    }
    // Keep the complete original cross-stage command. Capture the eight
    // views on the very same account, host, materials and sequence.
    const browser = process.platform === "win32" ? "edge" : "default";
    process.env.V4_FLOW_SCREENSHOTS = join(scratch, "flow");
    const result = run(command, candidate, browser, selectBrowserEngine(browser), ["--views"]);
    delete process.env.V4_FLOW_SCREENSHOTS;
    screenshots("flow", result);
  }
  const engines: Engine[] = process.platform === "win32" ? ["edge", "chrome"] : ["default"];
  for (const engine of engines) {
    const available = selectBrowserEngine(engine);
    if (engine !== "chrome") {
      for (const [label, dir] of [["before", baseline], ["after", candidate]] as const) {
        const name = "research-" + label;
        process.env.M3_SCREENSHOTS = join(scratch, name);
        const result = run("tests/research/browser.ts", dir, engine, available);
        delete process.env.M3_SCREENSHOTS;
        screenshots(name, result);
        const g = "g05-" + label;
        process.env.AEGIS_VISUAL_REVIEW = "1";
        const capture = run("tests/browser/capture-search.ts", dir, engine, available,
          ["--out", join(scratch, g), "--label", label, "--strict"]);
        const fonts = run("tests/browser/fonts.ts", dir, engine, available);
        delete process.env.AEGIS_VISUAL_REVIEW;
        screenshots(g, capture, fonts);
      }
    }
    run("tests/follow/materials.ts", candidate, engine, available);
    const name = "watch-" + engine;
    process.env.FOLLOW_SCREENSHOTS = join(scratch, name);
    const result = run("tests/follow/browser.ts", candidate, engine, available);
    delete process.env.FOLLOW_SCREENSHOTS;
    screenshots(name, result);
  }
  const failures = commands.filter(row => row.status !== "PASS").length;
  console.log(JSON.stringify({ testedCommit: sha, branchHead: head, commands: commands.length, failures,
    screens: images.length, complete: visual.filter(v => v.verified).length }));
  assert.equal(commands.length, core.length + 6 + engines.length * views.length);
  assert.equal(failures, 0);
  assert.equal(visual.length, 5 + engines.length);
  assert(visual.every(v => v.verified));
  assert.equal(images.length, 204 + engines.length * 32);
  for (const engine of engines) {
    const products = visual.filter(v => v.browser === engine).map(v => v.product);
    assert.equal(new Set(products).size, 1, "Engine changed during the comparison");
    if (engine !== "default") assert(products[0]?.startsWith(engine === "edge" ? "Edg/" : "Chrome/"));
  }
} finally {
  try {
    save();
    publishCommandSummary(commands);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
