import type { DatabaseSync } from "node:sqlite";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";
import type { SandboxJobService } from "../../capabilities/sandbox/index.ts";
import type { CustomMcpRegistry } from "../custom-mcp-registry.ts";
import type { createReadOnlyCodeMode } from "../code-mode.ts";
import { checkpointPairedBackupTrace } from "./trace-boundary.ts";

export async function closeExecutionServices(services: {
  sandboxJobs: SandboxJobService | undefined;
  customMcp: CustomMcpRegistry | undefined;
  harness: Harness | null;
  codeMode: ReturnType<typeof createReadOnlyCodeMode> | undefined;
}, paired?: { govDb: DatabaseSync; tracePath: string }): Promise<void> {
  // Keep dependency order even if one service fails. Report the first failure after all attempts.
  const failures: unknown[] = [];
  for (const close of [
    () => services.sandboxJobs?.close(),
    () => services.customMcp?.close(),
    () => services.harness?.close(BACKGROUND_CONTEXT),
    () => services.codeMode?.close(),
  ]) {
    try { await close(); } catch (error) { failures.push(error); }
  }
  if (failures.length) throw failures[0];

  // Startup failure must not checkpoint an unverified pair.
  if (!paired) return;
  if (process.platform !== "win32") {
    await checkpointPairedBackupTrace(paired.tracePath);
    if (paired.govDb.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy !== 0) {
      throw new Error("Governance WAL checkpoint did not complete.");
    }
  }
  if (services.sandboxJobs) {
    const reconciled = await services.sandboxJobs.reconcile();
    if (reconciled.conflicts) throw new Error("Stage three Docker resources require reconciliation.");
  }
}
