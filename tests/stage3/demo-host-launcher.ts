#!/usr/bin/env node
// S3-PR7 demo host launcher (TASKBOOK-3-STAGE3 §九, line 215).
// Spawns as a child process so the ten-minute demo can Stop-Process -Force a real host
// PID and restart on the same port + epoch. Wires the real AegisHostRuntime, the real
// web server (web/dist + the official API surface), the real Docker sandbox templates,
// and the test-only stageThreeSandboxFixture network seam that every accepted stage-three
// suite uses: the formal CLI acquisition path is fail-closed against synthetic origins by
// design (PR2 removed gateway exceptions; ADR-0004), so the fixture network is the
// sanctioned seam for local acceptance runs.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ManagedWorkspaceImporter } from "../../src/capabilities/workspace/importer.ts";
import {
  cleanupTaskVolumeAsync,
  runTaskInDockerSandboxAsync,
  stopAndRemoveContainerAsync,
} from "../../src/capabilities/workspace/docker-sandbox.ts";
import type { SandboxTemplate } from "../../src/capabilities/sandbox/index.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";

interface LauncherConfig {
  dataDir: string;
  port: number;
  model: { baseUrl: string; routerModelId: string; workerModelId: string; secret: string; priceVersion: string };
  smtp: { host: string; port: number; fromAddress: string };
  imap?: { host: string; port: number; servername: string; username: string; mailbox: string; caPemPath: string; secret: string };
  workspaceDir?: string;
  approvedImageId?: string;
  sandbox?: { managedAcquisition: boolean; templates: SandboxTemplate[]; fixtureNetwork: string };
  dreamingQuietHours?: { zone: string; start: string; end: string };
  consoleTokens: Record<string, string>;
}

const configPath = process.argv[process.argv.indexOf("--config") + 1];
assert.ok(configPath && !configPath.startsWith("--"), "demo-host-launcher requires --config <json>");
const config = JSON.parse(readFileSync(configPath, "utf8")) as LauncherConfig;
assert.ok(!configPath.includes(","), "sandbox_snapshot_mount_path_invalid");

const vault = new HostCredentialVault();
vault.registerSlot({
  slotId: "slot:demo-model",
  provider: "fake-local",
  allowedBaseUrls: [config.model.baseUrl],
  allowedModelIds: [config.model.routerModelId, config.model.workerModelId],
  priceVersion: config.model.priceVersion,
}, config.model.secret);
if (config.imap) {
  vault.registerConnectorSlot({
    slotId: "slot:demo-imap",
    kind: "imap",
    target: `${config.imap.host}:${config.imap.port}/INBOX`,
    secretValue: config.imap.secret,
    imapBinding: {
      host: config.imap.host,
      port: config.imap.port,
      servername: config.imap.servername,
      username: config.imap.username,
      allowedMailboxes: [config.imap.mailbox],
    },
  });
}

const importer = config.workspaceDir ? new ManagedWorkspaceImporter(config.workspaceDir) : undefined;
mkdirSync(path.join(config.dataDir, "demo-empty-mount"), { recursive: true });
const hostConfig: AegisHostConfig = {
  dataDir: config.dataDir,
  vault,
  egressPolicy: { stage: 3 },
  ...(importer && config.workspaceDir ? {
    workspaceReadRoot: config.workspaceDir,
    managedWorkspaceImporter: importer,
    workspaceWriteHandler: async (request) => {
      const target = importer.captureHostBaseline(request.relPath);
      assert.ok(target.ok);
      const job = await runTaskInDockerSandboxAsync({
        approvedImageId: config.approvedImageId!,
        inputSnapshotDir: path.join(config.dataDir, "demo-empty-mount"),
        nodeScript: 'require("node:fs").writeFileSync(' +
          JSON.stringify("/out/" + target.normalizedRelPath) + "," + JSON.stringify(request.content) + ");",
      });
      try {
        assert.ok(job.ok, job.error || job.stderr);
        const result = await importer.importFileFromTaskVolume({
          ...request,
          govDb: host!.govDb,
          requireProductionAuthority: true,
          targetRelPath: target.normalizedRelPath,
          baseSha256: target.baseSha256,
          approvedImageId: config.approvedImageId!,
          volumeName: job.volumeName,
          containerId: job.containerId,
        });
        return { ...result, artifactSha256: result.artifactSha256 ?? undefined };
      } finally {
        if (job.containerName) await stopAndRemoveContainerAsync(job.containerName);
        if (job.volumeName) await cleanupTaskVolumeAsync(job.volumeName);
      }
    },
  } : {}),
  smtpConfig: { host: config.smtp.host, port: config.smtp.port, fromAddress: config.smtp.fromAddress },
  ...(config.imap ? {
    imapEndpoint: {
      mode: "direct",
      host: config.imap.host,
      port: config.imap.port,
      servername: config.imap.servername,
      username: config.imap.username,
      mailbox: config.imap.mailbox,
      credentialSlotId: "slot:demo-imap",
      caPem: readFileSync(config.imap.caPemPath, "utf8"),
    },
  } : {}),
  skillsEnabled: true,
  ...(config.dreamingQuietHours ? { dreamingQuietHours: config.dreamingQuietHours } : {}),
  ...(config.sandbox ? {
    stageThreeSandbox: {
      managedAcquisition: config.sandbox.managedAcquisition,
      templates: config.sandbox.templates,
    },
    stageThreeSandboxFixture: { network: config.sandbox.fixtureNetwork },
  } : {}),
  modelSlots: [
    {
      pool: "prod",
      slotName: "router",
      provider: "fake-local",
      modelId: config.model.routerModelId,
      baseUrl: config.model.baseUrl,
      credentialSlotId: "slot:demo-model",
      contextWindow: 128_000,
      maxTokens: 1024,
      outboundAuthorized: true,
      priceSchedule: {
        priceVersion: config.model.priceVersion,
        inputPerMTokMu: 0,
        outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100,
        syntheticFixedActualMu: 60,
      },
    },
    {
      pool: "prod",
      slotName: "worker",
      provider: "fake-local",
      modelId: config.model.workerModelId,
      baseUrl: config.model.baseUrl,
      credentialSlotId: "slot:demo-model",
      contextWindow: 128_000,
      maxTokens: 1024,
      outboundAuthorized: true,
      priceSchedule: {
        priceVersion: config.model.priceVersion,
        inputPerMTokMu: 0,
        outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100,
        syntheticFixedActualMu: 60,
      },
    },
    {
      pool: "shadow",
      slotName: "router",
      provider: "fake-local",
      modelId: config.model.routerModelId,
      baseUrl: config.model.baseUrl,
      credentialSlotId: "slot:demo-model",
      contextWindow: 128_000,
      maxTokens: 1024,
      outboundAuthorized: true,
      priceSchedule: {
        priceVersion: config.model.priceVersion,
        inputPerMTokMu: 0,
        outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100,
        syntheticFixedActualMu: 60,
      },
    },
  ],
};

let host: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
const shutdown = async (): Promise<void> => {
  try {
    await web?.close();
  } finally {
    try {
      await host?.close();
    } catch {
      // ignore late shutdown races during forced exit
    }
  }
};
process.on("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});
process.on("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});

try {
  host = await AegisHostRuntime.start(hostConfig);
  web = await startWebServer({
    host,
    uiMode: "stage2",
    port: config.port,
    consoleTokens: config.consoleTokens,
  });
  console.log(JSON.stringify({
    ready: true,
    service: "aegispi-v2-demo-host",
    pid: process.pid,
    dataDir: config.dataDir,
    port: web.port,
    baseUrl: web.baseUrl,
    runtimeEpoch: host.runtimeEpoch,
  }));
} catch (err) {
  process.stderr.write(`Demo host launcher failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
}
