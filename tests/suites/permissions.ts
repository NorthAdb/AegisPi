import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { runMatrix } from "../security/permission-matrix.ts";
import { runApprovalCas } from "../governance/approval-cas.ts";
import { runEffectRecovery } from "../governance/external-effect-recovery.ts";
import { withSuiteDirectories } from "../support/cli-helpers.ts";

await withSuiteDirectories("permissions", async (dataDir, evidenceDir, retainEvidence) => {
  const runId = `permissions_${randomUUID().slice(0, 8)}`;
  // Approval arbitration and budget denials.
  const approval = await runApprovalCas({
    dataDir: path.join(dataDir, "approval-cas"),
    evidenceDir,
  });

  // Crash after an external effect.
  const recovery = await runEffectRecovery({
    dataDir: path.join(dataDir, "effect-recovery"),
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
      approvalCas: { status: approval.report.status, cases: approval.report.cases.length },
      effectRecovery: {
        status: recovery.report.status,
        effectId: recovery.report.identifiers.effectId,
        smtpTotalReceived: recovery.report.finalFakeSmtp.totalReceived,
        finalEffectState: recovery.report.finalConsoleEvidence.effectState,
        consoleLabel: recovery.report.finalConsoleEvidence.uiStatusLabel,
      },
      matrix: {
        status: matrix.report.status,
        passed: matrix.report.passed,
        total: matrix.report.total,
        cases: matrix.report.results.map((r) => ({ id: r.id, status: r.status, summary: r.summary })),
      },
    },
  };

  const summaryPath = path.join(evidenceDir, "permissions-summary.json");
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

  console.log(JSON.stringify({ ...summary, summaryPath: retainEvidence ? summaryPath : undefined }, null, 2));

  const allPassed = approval.report.status === "PASS" && recovery.report.status === "PASS" && !matrix.failed;
  if (!allPassed) {
    process.exitCode = 1;
  }
});
