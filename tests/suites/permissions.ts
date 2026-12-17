import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { runMatrix } from "../security/permission-matrix.ts";
import { runApprovalCas } from "../governance/approval-cas.ts";
import { runEffectRecovery } from "../governance/external-effect-recovery.ts";
import { withSuiteDirectories } from "../support/cli-helpers.ts";

await withSuiteDirectories("permissions", async (dataDir, evidenceDir, retainEvidence) => {
  const runId = `week1_${randomUUID().slice(0, 8)}`;
  // Approval arbitration and budget denials.
  const w1a = await runApprovalCas({
    dataDir: path.join(dataDir, "w1-a"),
    evidenceDir,
  });

  // Crash after an external effect.
  const w1b = await runEffectRecovery({
    dataDir: path.join(dataDir, "w1-b"),
    evidenceDir,
  });

  // Permission matrix.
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

  console.log(JSON.stringify({ ...summary, summaryPath: retainEvidence ? summaryPath : undefined }, null, 2));

  const allPassed = w1a.report.status === "PASS" && w1b.report.status === "PASS" && !matrix.failed;
  if (!allPassed) {
    process.exitCode = 1;
  }
});
