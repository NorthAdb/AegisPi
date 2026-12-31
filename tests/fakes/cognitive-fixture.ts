import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ImapEndpointConfig } from "../../src/capabilities/mail/imap-client.ts";
import { grantSourceRead } from "../../src/governance/policy.ts";
import { ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { openOperatorSettings } from "../../src/governance/operator-settings.ts";
import { createCognitivePipeline } from "../../src/runtime/cognitive-pipeline.ts";
import { AegisHostRuntime } from "../../src/runtime/harness.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { startWebServer } from "../../src/web/server.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";

export const owner = { principalId: "owner", scopeId: "scope:default" };
export const tokens = { owner: "SYNTHETIC_COGNITIVE_CONSOLE", observer: "SYNTHETIC_COGNITIVE_OBSERVER" };
export const router = "cognitive-fixture-router";
export const worker = "cognitive-fixture-worker";
export const triage = (verdict = "worth_reading") => ({ verdict, readMinutes: 4, densityScore: 8, originalityScore: 7,
  takeaways: ["Stable Quartz concepts"], critique: { assumptions: ["Independent review"], biases: [], verifyPoints: ["Check the benchmark"] } });

export async function eventually<T>(read: () => Promise<T | undefined | false>, timeoutMs = 30_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  do {
    const result = await read();
    if (result) return result;
    await delay(100);
  } while (Date.now() < until);
  throw new Error("fixture condition timed out");
}

type RadarFixture = { realClock?:boolean; continueText?:boolean; temporaryDns?:()=>boolean; handoff?:boolean; onReservationRecorded?: (info: { purpose: string }) => void; now: number; unbound?: boolean; imap?: ImapEndpointConfig };
export const fixtureImapSecret = "SYNTHETIC_RADAR_IMAP";

export async function openCognitiveFixture(dataDir: string, vaultRoot: string, baseUrl: string, webOrigin?: string,
  radar?: RadarFixture, live?: { key: string; slot: Pick<import("../../src/runtime/models.ts").ModelSlotConfig,
    "provider" | "modelId" | "priceSchedule"> }) {
  const vault = new HostCredentialVault();
  const provider = live?.slot.provider ?? "fake-local";
  const roles = [["router", live?.slot.modelId ?? router], ["worker", live?.slot.modelId ?? worker],
    ...(!live && radar?.handoff ? [["summary","fixture-summary"] as const] : [])] as const;
  const priceSchedule = live?.slot.priceSchedule ?? { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
    syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 };
  const egressPolicy = { allowedRemoteModelHosts: live ? [new URL(baseUrl).hostname] : [] };
  const workspace = createVaultWorkspace({ dataDir, owner, legacyRoot: () => undefined,
    preferences: () => ({ vaultRoot: radar?.unbound ? null : operatorSettings.get().active.vaultRoot }) });
  vault.registerSlot({ slotId: "fixture", provider, allowedBaseUrls: [baseUrl],
    allowedModelIds: [...new Set(roles.map(([, id]) => id))], priceVersion: priceSchedule.priceVersion },
    live?.key ?? "SYNTHETIC_COGNITIVE_MODEL", egressPolicy);
  const imap = radar?.imap;
  if (imap) vault.registerConnectorSlot({ slotId: imap.credentialSlotId, kind: "imap",
    target: imap.host + ":" + imap.port + "/" + imap.mailbox, secretValue: fixtureImapSecret,
    imapBinding: { ...imap, allowedMailboxes: [imap.mailbox] } });
  let host: AegisHostRuntime;
  let time = radar?.now;
  const cognitive = createCognitivePipeline({ host: () => host, vault: workspace, ...owner });
  ensureVaultStructure(vaultRoot, dataDir);
  const operatorSettings = openOperatorSettings(dataDir, {
    defaults: {continueText:!live && !!radar?.continueText, retryUnsent:!!radar?.temporaryDns, routerModelId: roles[0][1], workerModelId: roles[1][1], routerMaxTokens: 4096, workerMaxTokens: 4096,
      gmailMailbox: null, githubWritesEnabled: false, vaultRoot },
    modelChoices: roles.map(([, id]) => id), outputLimits: { router: 4096, worker: 4096 },
    gmailMailboxes: [], githubWritesAvailable: false,
    validateVaultRoot: value => {
      if (value === null) return null;
      if (value !== vaultRoot) throw Error("invalid_vault_root");
      return vaultRoot;
    },
  });
  host = await AegisHostRuntime.start({
    ...(radar ? { now: radar.realClock ? Date.now : () => time!, zone: "UTC", imapEndpoint: imap } : {}),
    continueAfter:operatorSettings.continueAfter,
    retryAfter:operatorSettings.retryAfter,
    shouldFailBeforeTransport: !live && radar?.temporaryDns ? ()=>radar.temporaryDns!()?"fixture_temporary_dns":null : undefined,
    dataDir, vault, egressPolicy, onReservationRecorded: radar?.onReservationRecorded,
    durableExtensions: [cognitive.extension], vaultWorkspace: workspace,
    webFetchFixture: webOrigin ? { loopbackOrigins: [webOrigin] } : undefined,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    consoleCredentials: new Map(Object.entries(tokens)),
    modelSlots: roles.map(([slotName, modelId]) => ({
      slotName, modelId, provider, baseUrl, ...(slotName==="summary"?{pool:"summary" as const}:{}), contextWindow: live ? 1_000_000 : 32_768, maxTokens: 4096, credentialSlotId: "fixture",
      outboundAuthorized: true, priceSchedule,
    })),
    beforeResume: (ready) => {
      host = ready;
      workspace.attach(ready.govDb);
      if (imap) grantSourceRead(ready.govDb, { ...owner, sourceType: "imap", resourceId: "imap:" + imap.mailbox,
        operations: ["read"], now: time! });
    },
  });
  cognitive.kick();
  const web = await startWebServer({ host, cognitive, operatorSettings, port: 0, consoleToken: tokens.owner,
    consoleTokens: { observer: tokens.observer } });
  return { host, cognitive, operatorSettings, closeWeb: web.close, origin: web.baseUrl, server: web.server,
    async tick(now: number) { time = now; await cognitive.pollRadar(); },
    async close(disconnectBrowser = false) {
      await cognitive.stop();
      try {
        const stopped = web.close();
        // A reused Chromium profile may retain a socket to the previous origin.
        // Only disconnect after the fixture has stopped accepting connections.
        if (disconnectBrowser && "closeAllConnections" in web.server) web.server.closeAllConnections();
        await stopped;
      } finally { await host.close(); }
    },
  };
}

async function serveFixture(dataDir: string, vaultRoot: string, baseUrl: string, webOrigin?: string, radar?: RadarFixture) {
  const fixture = await openCognitiveFixture(dataDir, vaultRoot, baseUrl, webOrigin, radar);
  process.on("message", async (message) => {
    if (radar && typeof message === "object" && message !== null && "radarTick" in message) {
      if (typeof message.radarTick === "number") await fixture.tick(message.radarTick);
      process.send?.({ radarTickCompleted: true });
      return;
    }
    if (message !== "close") return;
    await fixture.close();
    process.disconnect?.();
  });
  process.send!({ origin: fixture.origin, epoch: fixture.host.runtimeEpoch });
}

if (process.argv[2] === "--serve-cognitive-fixture") {
  await serveFixture(process.argv[3]!, process.argv[4]!, process.argv[5]!, process.argv[6] || undefined,
    process.argv[7] ? JSON.parse(process.argv[7]) as RadarFixture : undefined);
}

export async function startCognitiveFixture(dataDir: string, root: string, model: string, webOrigin?: string, radar?: RadarFixture) {
  const child = spawn(process.execPath, [import.meta.filename, "--serve-cognitive-fixture",
    dataDir, root, model, webOrigin ?? "", ...(radar ? [JSON.stringify(radar)] : [])], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  const closed = once(child, "close");
  let stderr = "";
  child.stderr?.on("data", (chunk) => { stderr += chunk.toString(); });
  try {
    const ready = await Promise.race([
      once(child, "message").then(([value]) => value as { origin: string; epoch: string }),
      closed.then(() => { throw new Error("fixture exited before startup: " + stderr.replaceAll(path.dirname(dataDir), "<fixture>")); }),
    ]);
    const { origin, epoch } = ready;
    async function login(token: string) {
      const response = await fetch(origin + "/api/auth/login", { method: "POST", headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ token }) });
      assert.equal(response.status, 200);
      return response.headers.get("set-cookie")!.split(";")[0]!;
    }
    const cookie = await login(tokens.owner);
    function call(route: string, body?: object, auth: string | null = cookie, requestOrigin = origin) {
      const headers = { origin: requestOrigin, ...(auth ? { cookie: auth } : {}) };
      return fetch(origin + "/api/v3" + route, body ? { method: "POST", headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body) } : { headers });
    }
    async function json(route: string, body?: object) {
      const response = await call(route, body);
      const data = await response.json();
      assert.ok(response.ok, route + " " + JSON.stringify(data.error));
      return data;
    }
    return { origin, epoch, cookie, call, json, login,
      async tick(now: number) {
        const reply = once(child, "message");
        child.send({ radarTick: now });
        assert.deepEqual((await reply)[0], { radarTickCompleted: true });
      },
      async crash() { assert.equal(killProcessForce(child.pid!).status, 0); await closed; },
      async close() {
        if (child.connected) child.send("close");
        await closed;
      },
    };
  } catch (error) {
    if (child.exitCode === null && child.pid) killProcessForce(child.pid);
    await closed;
    throw error;
  }
}
