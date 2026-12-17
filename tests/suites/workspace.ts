import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { beginWeek2DockerRun } from "../sandbox/resources.ts";
import { runCredentialLeakChecks } from "../security/credential-leaks.ts";
import { runWorkspaceRecovery } from "../browser/workspace-recovery.ts";
import { runConnectorRedaction } from "../security/connector-redaction.ts";
import { runWorkspaceImport } from "../sandbox/workspace-import.ts";
import { runQueueAndBudget } from "../governance/queue-and-budget.ts";
import { withSuiteDirectories } from "../support/cli-helpers.ts";

await withSuiteDirectories("workspace", async (dataDir, evidenceDir, retainEvidence) => {
  const runId = `workspace_${randomUUID().slice(0, 8)}`;
  const headSha = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  type SuiteResultEntry = {
    status: "PASS" | "FAIL" | "NOT_RUN";
    runId?: string;
    error?: string;
    [k: string]: unknown;
  };

  const results: Record<string, SuiteResultEntry> = {
    queueAndBudget: { status: "NOT_RUN" },
    connectorRedaction: { status: "NOT_RUN" },
    workspaceImport: { status: "NOT_RUN" },
    credentialLeaks: { status: "NOT_RUN" },
    workspaceRecovery: { status: "NOT_RUN" },
  };

  async function execSuite(name: string, fn: () => Promise<SuiteResultEntry>): Promise<void> {
    try {
      results[name] = await fn();
    } catch (err) {
      results[name] = {
        status: "FAIL",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const finishDockerRun = beginWeek2DockerRun();
  try {
    await execSuite("queueAndBudget", async () => {
      const r = await runQueueAndBudget({ dataDir: path.join(dataDir, "queue-and-budget"), evidenceDir });
      return { status: r.report.status as "PASS" | "FAIL", runId: r.report.runId };
    });
    await execSuite("connectorRedaction", async () => {
      const r = await runConnectorRedaction({ dataDir: path.join(dataDir, "connectorRedaction"), evidenceDir });
      return {
        status: r.report.status as "PASS" | "FAIL",
        runId: r.report.runId,
        environmentMode: r.report.environmentMode,
        realConnectorsStatus: r.report.realConnectorsStatus,
      };
    });
    await execSuite("workspaceImport", async () => {
      const r = await runWorkspaceImport({ dataDir: path.join(dataDir, "workspaceImport"), evidenceDir });
      return { status: r.report.status as "PASS" | "FAIL", runId: r.report.runId };
    });
    await execSuite("credentialLeaks", async () => {
      const r = await runCredentialLeakChecks({ dataDir: path.join(dataDir, "credentialLeaks"), evidenceDir });
      return {
        status: r.report.status as "PASS" | "FAIL",
        runId: r.report.runId,
        totalForbiddenHits: r.report.totalForbiddenHits,
      };
    });
    await execSuite("workspaceRecovery", async () => {
      const r = await runWorkspaceRecovery({ dataDir: path.join(dataDir, "workspace-recovery"), evidenceDir });
      return { status: r.report.status as "PASS" | "FAIL", runId: r.report.runId };
    });
  } finally {
    const dockerCleanup = await finishDockerRun();
    const allPassed = dockerCleanup.status === "PASS" && Object.values(results).every((r) => r.status === "PASS");
    const summary = {
      runId,
      commitSha: headSha,
      status: allPassed ? "PASS" : "FAIL",
      executedAt: new Date().toISOString(),
      environment: {
        nodeExe: path.basename(LOCKED_NODE_EXE),
        nodeVersion: process.version,
        sqliteVersion: process.versions.sqlite,
        platform: process.platform,
        arch: process.arch,
      },
      results,
      dockerCleanup,
    };
    const summaryPath = path.join(evidenceDir, "workspace-summary.json");
    writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

    console.log(JSON.stringify({ ...summary, summaryPath: retainEvidence ? summaryPath : undefined }));
    if (!allPassed) {
      process.exitCode = 1;
    }
  }
});
