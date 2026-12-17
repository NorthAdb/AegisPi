import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { runMatrix } from "../security/permission-matrix.ts";
import { runW1A } from "../governance/approval-cas.ts";
import { runW1B } from "../governance/external-effect-recovery.ts";

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a && a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith("--")) {
        out[k] = v;
        i++;
      } else {
        out[k] = "true";
      }
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const runId = `week1_${randomUUID().slice(0, 8)}`;
const dataDir = path.resolve(args["data-dir"] ?? `.tmp-week1-all-${Date.now()}`);
const evidenceDir = path.resolve(args["evidence-dir"] ?? path.join(dataDir, "evidence"));
const keepData = args["keep-data"] === "true";

mkdirSync(dataDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });

// 3. Run W1-A (covers W1-A sign-off + B01)
const w1a = await runW1A({
  dataDir: path.join(dataDir, "w1-a"),
  evidenceDir,
});

// 4. Run W1-B (covers W1-B sign-off + E06 with real force kill)
const w1b = await runW1B({
  dataDir: path.join(dataDir, "w1-b"),
  evidenceDir,
});

// 5. Run F01-F03, B02-B07, E01-E05, E07-E10, GUARD-BOUNDARY
const matrix = await runMatrix({
  dataDir: path.join(dataDir, "matrix"),
  evidenceDir,
});

const summary = {
  runId,
  executedAt: new Date().toISOString(),
  environment: {
    nodeExe: path.basename(LOCKED_NODE_EXE),
    nodeVersion: process.version,
    sqliteVersion: process.versions.sqlite,
    platform: process.platform,
    arch: process.arch,
  },
  dataDirLabel: path.basename(dataDir),
  evidenceDirRelative: path.relative(process.cwd(), evidenceDir).replace(/\\/g, "/"),
  results: {
    w1_a_and_b01: { status: w1a.report.status, cases: w1a.report.cases.length },
    w1_b_and_e06: {
      status: w1b.report.status,
      effectId: w1b.report.identifiers.effectId,
      smtpTotalReceived: w1b.report.finalFakeSmtp.totalReceived,
      finalEffectState: w1b.report.finalView1Evidence.effectState,
      view1Label: w1b.report.finalView1Evidence.uiStatusLabel,
    },
    matrix: {
      status: matrix.report.status,
      passed: matrix.report.passed,
      total: matrix.report.total,
      cases: matrix.report.results.map((r) => ({ id: r.id, status: r.status, summary: r.summary })),
    },
  },
};

const summaryPath = path.join(evidenceDir, "week1-summary.json");
writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

if (!keepData && !evidenceDir.startsWith(dataDir)) {
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    // ignore transient Windows handle release
  }
}

console.log(JSON.stringify({ ...summary, summaryPath }, null, 2));

const allPassed = w1a.report.status === "PASS" && w1b.report.status === "PASS" && !matrix.failed;
if (!allPassed) {
  process.exit(1);
}
