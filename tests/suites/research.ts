// Hosted evidence index, not a grader. A zero command exit never substitutes for an R01–R06 audit.
import { publishCommandSummary } from "../support/ci-summary.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { capturePng, cjk, fontRows, selectBrowserEngine, type Font } from "../support/visual-evidence.ts";

const signed = "fe8f8232d09785f55d68a9df51518ed5129d9c50";
const candidate = process.cwd();
const [, , baseFlag, baseDir, outFlag, outDir] = process.argv;
assert(baseFlag === "--baseline" && baseDir && outFlag === "--out" && outDir && process.argv.length === 6,
  "Usage: node tests/suites/research.ts --baseline <clean built signed M2> --out <new directory>");
const baseline = resolve(baseDir);
const out = resolve(outDir);
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true }).trim();
const sha = git(candidate, "rev-parse", "HEAD");
const head = process.env.M3_HEAD_SHA ?? sha;
assert.match(head, /^[0-9a-f]{40}$/);
assert.equal(sha, process.env.GITHUB_SHA ?? sha);
assert.equal(git(baseline, "rev-parse", "HEAD"), signed);
for (const dir of [baseline, candidate]) {
  assert.equal(git(dir, "rev-parse", "--is-shallow-repository"), "false");
  git(dir, "diff", "--quiet", "HEAD");
  assert(existsSync(join(dir, "web/dist/index.html")), "Build each checkout's production web assets first");
}
git(candidate, "merge-base", "--is-ancestor", signed, head);
git(candidate, "merge-base", "--is-ancestor", head, sha);
assert.equal(process.version, "v22.23.5");
assert.equal(process.versions.sqlite, "3.54.1");
if (process.env.GITHUB_ACTIONS === "true") assert.equal(process.env.M3_NPM_VERSION, "10.9.9");
const contract = "evals/research/acceptance-contract.json";
const groups = JSON.parse(readFileSync(contract, "utf8")).gates as { id: string; denominator: number; checks: unknown[] }[];
assert.deepEqual(groups.map(g => [g.id, g.denominator, g.checks.length]), [
  ["R01", 3, 3], ["R02", 6, 6], ["R03", 8, 8], ["R04", 5, 5], ["R05", 7, 7], ["R06", 3, 3],
]);

type Label = "before" | "after" | "research";
type Run = {
  checkout: "candidate" | "signed-m2"; command: string; status: "PASS" | "FAIL" | "NOT_RUN";
  exitCode: number | null; signal: string | null; durationMs: number; notRunReason?: string;
  receipt?: ReturnType<typeof receipts>;
  browser?: "edge" | "chrome" | "default";
  comparisonIssue?: "signed_close_focus" | "signed_settings_write" | "unexpected";
};
const commands: Run[] = [];
const signedDiagnostics: Run[] = [];
const images: { name: string; sha256: string }[] = [];

// G05 samples "发布说明" twice via CSS.getPlatformFontsForNode. A .notdef box
// also counts as a glyph: the first Linux image rendered four DejaVu Sans
// boxes. Require a known CJK face for each glyph, not just a matching count.
function checkCjk(samples: Font[][], indices = [0, 4]) {
  for (const index of indices) {
    const probe = samples[index]!;
    assert(probe.length && probe.every(font => !font.isCustomFont && cjk.test(font.familyName) &&
      Number.isSafeInteger(font.glyphCount) && font.glyphCount > 0), "Missing CJK face for G05 probe " + index);
    assert.equal(probe.reduce((n, font) => n + font.glyphCount, 0), 4, "Incomplete G05 CJK probe " + index);
  }
}

type Glyphs = { expectedGlyphs: number; platformGlyphs: number; inkGlyphs: number; distinctGlyphs: number };
type FontView = { viewportWidth: number; fontSamples: Font[][]; researchGlyphs: Glyphs[] };

function verifyLiveFonts(output: string, checkoutSha: string) {
  const { verified, observations } = parseReports(output);
  const report = observations.at(-1);
  assert(verified && report?.id === "m3-fonts" && report.checkoutSha === checkoutSha,
    "Missing or mismatched live font report");
  const views = report.samples as FontView[];
  assert(Array.isArray(views));
  assert.deepEqual(views.map(v => v.viewportWidth).sort((a, b) => a - b), [390, 1280]);
  const samples = views.map(view => {
    const fontSamples = fontRows(view.fontSamples);
    assert.deepEqual(fontSamples.map(group => group.reduce((n, font) => n + font.glyphCount, 0)),
      [4, 5, 7, 14, 4, 5, 7, 14], "Empty or incomplete live CDP font sample");
    checkCjk(fontSamples);
    assert(Array.isArray(view.researchGlyphs) && view.researchGlyphs.length === 2);
    const researchGlyphs = view.researchGlyphs.map(({ expectedGlyphs, platformGlyphs, inkGlyphs, distinctGlyphs }) => {
      assert.deepEqual([expectedGlyphs, platformGlyphs, inkGlyphs, distinctGlyphs], [4, 4, 4, 4],
        "Missing or repeated live CJK outlines");
      return { expectedGlyphs, platformGlyphs, inkGlyphs, distinctGlyphs };
    });
    return { viewportWidth: view.viewportWidth, fontSamples, researchGlyphs };
  });
  return { checkoutSha, samples };
}

const visual: {
  label: Label; verified: boolean; count: number; browser?: string; fontSamples?: Font[][];
  captureProbe?: "VALID" | "INVALID_EMPTY_CDP" | "INVALID"; emptyFontSlots?: number[];
  liveFonts?: ReturnType<typeof verifyLiveFonts>;
}[] = [];
const docker = spawnSync("docker", ["version", "--format", "{{.Server.Os}}"], {
  timeout: 10000, windowsHide: true, encoding: "utf8",
});
const daemon = docker.status === 0 && /^(linux|windows)$/.test(docker.stdout.trim()) ? docker.stdout.trim() : "unavailable";
mkdirSync(out); // Do not overwrite an earlier attempt.
const scratch = mkdtempSync(join(tmpdir(), "m3-ci-"));
const results = {
  signedM2: signed, branchHead: head, testedCommit: sha, contractBlob: git(candidate, "rev-parse", "HEAD:" + contract),
  platform: process.platform, arch: process.arch, node: process.version, npm: process.env.M3_NPM_VERSION,
  sqlite: process.versions.sqlite,
  dockerServer: daemon, startedAt: new Date().toISOString(), commands, signedDiagnostics, visual, images,
  scope: "Hosted synthetic fixtures. Exit status is not stage acceptance; no paid models or human review.",
};
function save() {
  writeFileSync(join(out, "results.json"), JSON.stringify(results, null, 2) + "\n");
}

// Only public counters, categorical outcomes and R03 transitions enter the artifact.
// A pretty-printed receipt may span lines; supporting log messages are not receipts.
const publicFields = new Set((
  "status schema interrupted unchangedTables paired oldRefsReadable staleQueuedResumable laterRevocation " +
  "reservations worstMu cap200 cap199 chargedAfterCorrection chargedAfterCancel limits tools models races oneStep oneDay " +
  "storageInterruptions at observations deadline reason physical exactPrice physicalByCost raced watchdog noProgress " +
  "afterDeadline wrongDestination unknownAttribution unknownPrice group receipts overdrafts compute events actions " +
  "subjectIndex existing subjectChecks auditA01 auditA02 auditA03 auditA05 auditA06 auditA07 visibleHistory adjacentScopeAndQualifierCases publicationEvents " +
  "samples sidebarChecks sidebarExpiryChecks drawerEvents drawerFrames drawerState tapXY researchGlyphs viewportWidth expectedGlyphs platformGlyphs inkGlyphs distinctGlyphs auditNamedScope auditRecordTime auditA13 auditA16 auditA16Adjacent auditA16Fields auditA16Ambiguous auditA16Names auditA16Suffix " +
  "focusStates focusGuards engineParts reducedMotion systemProbes profileNo phaseReached durationMs childExit timedOut echoed temporaryMatch atomicWrite canonicalRoot " +
  "calendar mode cancelOrders unresolved precise uncertain incorrect " +
  "staleReadReferences materialMatrix passed total R05 missing repeat correction conflict classification incomplete verified " +
  "reloadedAnchors approvedFixtureRequests unapprovedRequests disclosureRevocation scopeRevocation modelCalls " +
  "cut control calls before after restarts restart reports results settledMu heldMu conservativeMu remainingMu " +
  "strongKills restartsPerCut controlCases groups report boundary e06 refused researchWikiWrites researchProposals " +
  "memoryChanges chargedResearchMu physicalRequests approved duplicateWrites records entry order matrix " +
  "physicalIncludingCaptures hostTasks screenshotsRequested checkedFrames lostReceiptCreates pausedResume " +
  "closedBrowser readRevoked noWriteback realModel humanReview"
).split(" "));
const labels = new Set((
  "PASS FAIL NOT_RUN queued running paused completed partial blocked cancelled failed " +
  "reserved unknown result before-terminal after-terminal resume binding version revoked expired mismatch cancel " +
  "migration first-account step-inside step-after terminal-inside terminal-after snapshot-inside snapshot-after " +
  "fingerprint exclusive deadline step_unknown scope_complete user_cancelled user_paused unauthorized input_changed " +
  "tool_limit model_limit cost_limit missing_source model_unavailable execution_failed watchdog no_progress " +
  "exact short held cancel-first usage-first day-exact day-short cancel-before-day cancel-after-day " +
  "selection chat normal reversed restored retained sufficient lookup gap decide search locate web duplicate finish"
).split(" "));
function publicValue(value: unknown): unknown {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string" && (labels.has(value) || /^\d+\/\d+$/.test(value))) return value;
  if (Array.isArray(value)) return value.map(publicValue).filter(v => v !== undefined);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([k]) => publicFields.has(k)).map(([k, v]) => [k, publicValue(v)]));
  }
  return undefined;
}
function parseReports(output: string) {
  const observations: Record<string, unknown>[] = [];
  let part = "";
  for (const line of output.split(/\r?\n/)) {
    if (!part && !line.trimStart().startsWith("{")) continue;
    part += line + "\n";
    if (!line.trimEnd().endsWith("}")) continue;
    try {
      observations.push(JSON.parse(part));
      part = "";
    } catch { /* There may be more lines of this object. */ }
  }
  const verified = !part && observations.at(-1)?.status === "PASS" &&
    !observations.some(item => item.status === "FAIL" || item.status === "NOT_RUN");
  return { verified, observations };
}
function receipts(output: string) {
  const { verified, observations } = parseReports(output);
  return { verified, observations: observations.map(publicValue) };
}

function verifySignedComparisons() {
  assert.equal(signedDiagnostics.length, 7);
  assert(signedDiagnostics.every(c => c.checkout === "signed-m2" && c.exitCode !== null && !c.signal &&
    (c.status === "PASS" || c.comparisonIssue === "signed_close_focus" || c.comparisonIssue === "signed_settings_write")),
    "Signed comparisons must run and must not have unrelated failures");
  // A signed build cannot be repaired by changing the candidate. Its known
  // focus failure is diagnosable only with the same measured media setting,
  // a real open drawer, a healthy application, and positive controls for
  // BOTH checkouts on this engine. Missing telemetry is not a comparison.
  for (const engine of ["edge", "chrome"] as const) {
    const observations = signedDiagnostics.filter(c => c.browser === engine);
    assert.equal(observations.length, 3);
    const positive = commands.filter(c => c.browser === engine && c.command.endsWith("touch.ts --motion"));
    assert.deepEqual(positive.map(c => c.checkout), ["signed-m2", "candidate"]);
    for (const row of positive) {
      assert.equal(row.status, "PASS");
      const result = row.receipt?.observations.at(-1) as Record<string, unknown> | undefined;
      assert.equal(result?.reducedMotion, false);
    }
    if (!observations.some(c => c.comparisonIssue === "signed_close_focus")) continue;
    const actual = commands.find(c => c.browser === engine && c.checkout === "candidate" &&
      c.command.endsWith("touch.ts"));
    assert.equal(actual?.status, "PASS");
    const active = actual?.receipt?.observations.at(-1) as Record<string, unknown> | undefined;
    assert(active && active.reducedMotion === true && Array.isArray(active.engineParts) && active.engineParts.length === 4);
    const signedTouches = observations.filter(c => c.command.includes("touch.ts"));
    assert.equal(signedTouches.length, 2);
    for (const row of signedTouches) {
      const result = row.receipt?.observations.at(-1) as Record<string, unknown> | undefined;
      assert(result && result.reducedMotion === true);
      assert.deepEqual(result.engineParts, active.engineParts);
      if (row.status === "PASS") continue;
      assert.equal(result.status, "FAIL");
      assert.deepEqual(result.drawerState, [true, true, true, true, true, true, true, false, true]);
      assert(Array.isArray(result.drawerEvents) &&
        result.drawerEvents.some(event => event[0] === 5 && event[2] === true) &&
        result.drawerEvents.some(event => event[0] === 8 && event[4] === true));
    }
  }
}

// Continue independent checks after a failure, but never convert failure or omission to success.
let browserUnavailable = false;
let browser: Run["browser"];
function selectBrowser(engine: NonNullable<Run["browser"]>) {
  browser = engine;
  browserUnavailable = !selectBrowserEngine(engine);
  if (browserUnavailable) console.error("Hosted browser absent: " + engine + ". Required checks NOT_RUN; gate cannot pass.");
}

function run(command: string, cwd = candidate, extra: string[] = [], requireReport = false, scriptRoot?: string,
  compareSigned = false) {
  // A comparison never exempts a candidate. The signed host/configuration
  // and its unmodified close-focus behavior are independently reproducible
  // observations; preserve failures as failures, not as successful commands.
  if (compareSigned) {
    assert(process.platform === "win32" && cwd === baseline);
    assert(command === "tests/runtime/web-settings.ts" ||
      ((browser === "edge" || browser === "chrome") && ["tests/browser/search-interactions.ts", "tests/browser/touch.ts",
        "tests/browser/touch.ts --trace"].includes(command)));
  }
  const [entry, ...args] = command.split(" ");
  assert(entry);
  const started = performance.now();
  console.log("::group::node " + command);
  const program = scriptRoot ? join(scriptRoot, entry) : cwd !== baseline ? entry :
    entry === "tests/runtime/web-settings.ts" ? "tests/stage3/run-r08c-web.ts" :
    entry === "tests/browser/search-interactions.ts" ? "tests/v4/run-g05-browser-e2e.ts" : entry;
  const notRunReason = browserUnavailable ? "Chromium or Edge unavailable" :
    !existsSync(resolve(cwd, program)) ? "Required entry is missing" : undefined;
  const child = notRunReason ? undefined : spawnSync(process.execPath, [program, ...args, ...extra], {
    cwd, windowsHide: true, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
    stdio: ["ignore", requireReport ? "pipe" : "inherit", compareSigned ? "pipe" : "inherit"],
  });
  const receipt = requireReport && child ? receipts(child.stdout ?? "") : undefined;
  if (child?.stdout) process.stdout.write(child.stdout);
  const row: Run = {
    checkout: cwd === candidate ? "candidate" : "signed-m2",
    command: "node " + (scriptRoot && scriptRoot !== cwd ? "<candidate>/" : "") +
      [command, ...extra.map(a => a.replace(scratch, "<scratch>"))].join(" "),
    status: !child ? "NOT_RUN" : child.status === 0 && !child.error && receipt?.verified !== false ? "PASS" : "FAIL",
    receipt, browser,
    exitCode: child?.status ?? null, signal: child?.signal ?? null, durationMs: Math.round(performance.now() - started), notRunReason,
  };
  if (compareSigned && row.status !== "PASS") {
    // Preserve only the failure classification. Other failures, setup
    // omissions and signals must still fail the hosted job.
    const diagnostic = child?.stderr ?? "";
    const expectedFocus = diagnostic.includes("Browser waitFor timed out (20000ms): " +
      "document.activeElement.matches('[data-close-drawer=threads]')");
    if (row.exitCode === 1 && (browser === "edge" || browser === "chrome") && expectedFocus && (
      command === "tests/browser/search-interactions.ts" && diagnostic.includes("run-g05-browser-e2e.ts:362:") ||
      command.startsWith("tests/browser/touch.ts") && diagnostic.includes("touch.ts:")
    )) row.comparisonIssue = "signed_close_focus";
    else if (row.exitCode === 1 && command === "tests/runtime/web-settings.ts" &&
      diagnostic.includes("run-r08c-web.ts:137:") && diagnostic.includes("search_settings_write_failed")) {
      row.comparisonIssue = "signed_settings_write";
    } else row.comparisonIssue = "unexpected";
  }
  console.log("::endgroup::");
  console.log(JSON.stringify(row));
  if (compareSigned) {
    signedDiagnostics.push(row);
    if (row.status !== "PASS") console.log("::warning::Signed M2 diagnostic " + row.status + ": " + row.command);
  } else commands.push(row);
  save();
  return row.status === "PASS" ? child?.stdout ?? "" : "";
}

function verifyScreens(label: Label, fontOutput = "") {
  const source = join(scratch, label);
  const summary: typeof visual[number] = { label, verified: false, count: 0 };
  visual.push(summary);
  try {
    mkdirSync(join(out, label));
    const names = new Set<string>();
    for (const file of readdirSync(source, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith(".png")) continue;
      const match = /^[a-z0-9-]+-(\d+)x(\d+)-(dark|light)\.png$/.exec(file.name);
      assert(match, "Unexpected PNG name");
      images.push(capturePng(source, out, label, file.name, match[1] + "x" + match[2]));
      names.add(file.name);
      summary.count++;
    }
    if (label === "research") {
      for (const stage of ["running", "partial", "recovery", "report"])
        for (const size of ["1280x800", "390x844"])
          for (const theme of ["dark", "light"])
            assert(names.has([stage, size, theme].join("-") + ".png"), "Missing " + [stage, size, theme].join("-"));
    } else {
      const meta = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"));
      assert.equal(meta.commit, label === "before" ? signed : sha);
      assert.equal(meta.label, label);
      assert.equal(meta.shotCount, names.size);
      assert(names.size >= 58, "Missing signed G05 visual controls");
      assert.match(meta.environment.browser, /^[a-zA-Z]+\/[0-9.]+$/);
      summary.browser = meta.environment.browser;
      summary.captureProbe = "INVALID";
      const { fonts } = JSON.parse(readFileSync(join(source, "fonts.json"), "utf8"));
      // CJK, Latin, version and money, then the same four with fallback; an empty probe is not coverage.
      assert.equal(fonts.length, 8);
      const samples = fontRows(fonts.map((sample: { fonts: Font[] }) => sample.fonts));
      summary.fontSamples = samples;
      // Keep the original empty samples as invalid evidence. Never forgive a
      // real fallback mismatch. Both checkouts must independently pass the
      // full live matrix on a visible page even when the legacy probe worked.
      summary.emptyFontSlots = samples.flatMap((group, i) => group.length ? [] : [i]);
      checkCjk(samples, [0, 4].filter(i => samples[i]!.length));
      summary.captureProbe = summary.emptyFontSlots.length ? "INVALID_EMPTY_CDP" : "VALID";
      summary.liveFonts = verifyLiveFonts(fontOutput, meta.commit);
      if (label === "after") {
        const controls = images.filter(i => i.name.startsWith("before/")).map(i => i.name.slice(7));
        assert.deepEqual([...names].sort(), controls.sort());
      }
    }
    summary.verified = true;
  } catch (error) {
    console.error("Incomplete " + label + " screenshots:", error instanceof Error ? error.message : "unknown");
  }
  save();
}

const m3 = (command: string) => run(command, candidate, [], true);

try {
  save();
  m3("tests/research/storage.ts");
  m3("tests/research/storage.ts --paired");
  m3("tests/research/evidence.ts");
  m3("tests/architecture/research-scope.ts");
  m3("tests/research/adapter.ts");
  m3("tests/research/runtime.ts");
  m3("tests/research/recovery.ts");
  m3("tests/research/isolation.ts");
  m3("tests/research/isolation.ts --existing");
  run("tests/runtime/web-settings.ts");
  if (process.platform === "win32") {
    // Keep the candidate before any extra setup probe. Check an inert
    // system subprocess, then compare the unmodified signed implementation.
    m3("tests/browser/windows-process-diagnostic.ts");
    run("tests/runtime/web-settings.ts", baseline, [], false, undefined, true);
    // The original Linux gates remain separate and unchanged.
    for (const entry of [
      "tests/architecture/cli-boundary.ts", "tests/runtime/sdk-compat.ts",
      "tests/migration/governance-v19.ts", "tests/vault/ledger.ts", "tests/migration/wiki-index.ts",
      "tests/wiki/revisions.ts", "tests/wiki/revisions.ts --paired", "tests/vault/cognitive-disclosure.ts",
      "tests/inbox/capture-batch.ts", "tests/follow/radar-grok-sentinel.ts", "tests/suites/permissions.ts", "evals/retrieval/full.ts --full",
      "evals/wiki/proposal-review.ts", "tests/wiki/evidence.ts", "tests/wiki/proposal-http.ts",
      "tests/wiki/approval.ts", "tests/wiki/publish-recovery.ts", "tests/wiki/compile-recovery.ts",
      "tests/wiki/provenance.ts", "tests/wiki/lint-pagination.ts",
    ]) run(entry);
  }
  selectBrowser(process.platform === "win32" ? "edge" : "default");
  if (process.platform === "win32") {
    // On Edge, record the pre-existing signed focus result separately.
    // Both browser engines must pass the untouched candidate G05.
    run("tests/browser/search-interactions.ts", baseline, [], false, undefined, true);
    run("tests/browser/search-interactions.ts");
    run("tests/wiki/review-browser.ts");
  }
  process.env.M3_SCREENSHOTS = join(scratch, "research");
  m3("tests/research/browser.ts");
  verifyScreens("research");
  delete process.env.M3_SCREENSHOTS;
  // Isolated UI clock and synthetic transport, not a host ledger test.
  m3("tests/browser/sidebar.ts");
  process.env.AEGIS_VISUAL_REVIEW = "1";
  for (const label of ["before", "after"] as const) {
    const cwd = label === "before" ? baseline : candidate;
    run("tests/browser/capture-search.ts", cwd,
      ["--out", join(scratch, label), "--label", label, "--strict"]);
    run("tests/browser/touch.ts", cwd, [], true, candidate, cwd === baseline && browser === "edge");
    const fonts = run("tests/browser/fonts.ts", cwd, [], true, candidate);
    verifyScreens(label, fonts);
  }
  run("tests/browser/touch.ts --guards", candidate, [], true);
  run("tests/browser/touch.ts --reduced", candidate, [], true);
  if (process.platform === "win32") {
    run("tests/browser/touch.ts --trace", baseline, [], true, candidate, true);
    for (const dir of [baseline, candidate]) run("tests/browser/touch.ts --motion", dir, [], true, candidate);
    selectBrowser("chrome");
    for (const dir of [baseline, candidate]) {
      run("tests/browser/search-interactions.ts", dir, [], false, undefined, dir === baseline);
      run("tests/browser/touch.ts", dir, [], true, candidate, dir === baseline);
      run("tests/browser/touch.ts --motion", dir, [], true, candidate);
    }
    run("tests/browser/touch.ts --trace", baseline, [], true, candidate, true);
    run("tests/browser/touch.ts --guards", candidate, [], true);
    run("tests/browser/touch.ts --reduced", candidate, [], true);
    verifySignedComparisons();
  }
  const failed = commands.filter(c => c.status !== "PASS").length;
  console.log(JSON.stringify({ testedCommit: sha, commands: commands.length, failed,
    signedDiagnostics: signedDiagnostics.map(({ command, browser, status, exitCode }) =>
      ({ command, browser, status, exitCode })), visual }));
  if (failed || visual.some(v => !v.verified)) process.exitCode = 1;
} finally {
  try {
    save();
    publishCommandSummary(commands);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
