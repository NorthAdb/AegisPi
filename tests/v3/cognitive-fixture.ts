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

type RadarFixture = { now: number; imap?: ImapEndpointConfig };
export const fixtureImapSecret = "SYNTHETIC_RADAR_IMAP";

async function serveFixture(dataDir: string, vaultRoot: string, baseUrl: string, webOrigin?: string, radar?: RadarFixture) {
  const vault = new HostCredentialVault();
  const workspace = createVaultWorkspace({ dataDir, owner, legacyRoot: () => undefined,
    preferences: () => ({ trustProfile: "standard", vaultRoot }) });
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [baseUrl],
    allowedModelIds: [router, worker], priceVersion: "fixture" }, "SYNTHETIC_COGNITIVE_MODEL");
  const imap = radar?.imap;
  if (imap) vault.registerConnectorSlot({ slotId: imap.credentialSlotId, kind: "imap",
    target: imap.host + ":" + imap.port + "/" + imap.mailbox, secretValue: fixtureImapSecret,
    imapBinding: { ...imap, allowedMailboxes: [imap.mailbox] } });
  let host: AegisHostRuntime;
  let time = radar?.now;
  const cognitive = createCognitivePipeline({ host: () => host, vault: workspace, ...owner });
  ensureVaultStructure(vaultRoot, dataDir);
  const operatorSettings = openOperatorSettings(dataDir, {
    defaults: { routerModelId: router, workerModelId: worker, routerMaxTokens: 4096, workerMaxTokens: 4096,
      gmailMailbox: null, githubWritesEnabled: false, trustProfile: "standard", vaultRoot },
    modelChoices: [router, worker], outputLimits: { router: 4096, worker: 4096 },
    gmailMailboxes: [], githubWritesAvailable: false,
  });
  host = await AegisHostRuntime.start({
    ...(radar ? { now: () => time!, zone: "UTC", imapEndpoint: imap } : {}),
    dataDir, vault, egressPolicy: { stage: 3 }, durableExtensions: [cognitive.extension], vaultWorkspace: workspace,
    webFetchFixture: webOrigin ? { loopbackOrigins: [webOrigin] } : undefined,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    consoleCredentials: new Map(Object.entries(tokens)),
    modelSlots: ([["router", router], ["worker", worker]] as const).map(([slotName, modelId]) => ({
      slotName, modelId, provider: "fake-local", baseUrl, contextWindow: 32_768, maxTokens: 4096, credentialSlotId: "fixture",
      outboundAuthorized: true, priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    })),
    beforeResume: (ready) => {
      host = ready;
      workspace.attach(ready.govDb);
      if (imap) grantSourceRead(ready.govDb, { ...owner, sourceType: "imap", resourceId: "imap:" + imap.mailbox,
        operations: ["read"], now: time! });
    },
  });
  cognitive.kick();
  const web = await startWebServer({ host, cognitive, operatorSettings, uiMode: "stage2", port: 0, consoleToken: tokens.owner,
    consoleTokens: { observer: tokens.observer } });
  process.on("message", async (message) => {
    if (radar && typeof message === "object" && message !== null && "radarTick" in message) {
      if (typeof message.radarTick === "number") time = message.radarTick;
      await cognitive.pollRadar();
      process.send?.({ radarTickCompleted: true });
      return;
    }
    if (message !== "close") return;
    await cognitive.stop();
    await web.close();
    await host.close();
    process.disconnect?.();
  });
  process.send!({ origin: web.baseUrl, epoch: host.runtimeEpoch });
}

if (process.argv[2] === "--serve-cognitive-fixture") {
  await serveFixture(process.argv[3]!, process.argv[4]!, process.argv[5]!, process.argv[6] || undefined,
    process.argv[7] ? JSON.parse(process.argv[7]) as RadarFixture : undefined);
}

export async function startCognitiveFixture(dataDir: string, root: string, model: string, webOrigin?: string, radar?: RadarFixture) {
  const child = spawn(process.execPath, [path.join("tests", "v3", "cognitive-fixture.ts"), "--serve-cognitive-fixture",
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
