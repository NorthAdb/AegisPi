// Only this synthetic child accepts fault barriers. The application CLI rejects them.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { createSaltedMarkerCommitments, scanBufferInMemory } from "../../src/governance/leak-scanner.ts";
import { main } from "../../src/index.ts";

const options = new Map<string,string>();
for (let i=2; i<process.argv.length;) {
  const key = process.argv[i]!;
  if (!/^--(fault-|pause-outbox$|s6-observe-dir$)/.test(key)) { i++; continue; }
  const value = process.argv[i+1];
  assert(value && !value.startsWith("--"));
  options.set(key.slice(2),value);
  process.argv.splice(i,2);
}
assert(process.argv.includes("--data-dir") && process.argv.includes("--allow-synthetic-fake-model"));
function barrier(name:string, info:object = {}): never {
  const target = options.get("fault-"+name);
  assert(target);
  writeFileSync(target, JSON.stringify({pid:process.pid,window:name.replaceAll("-","_"),...info,at:new Date().toISOString()})+"\n",
    {flag:"wx"});
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,60_000);
  throw Error("test_barrier_timeout");
}
const s6ObserveDir = options.get("s6-observe-dir");
let collect!: () => {slotId:string; marker:string}[];
const scanBufferStrictlyInMemory = (buf:Buffer) => scanBufferInMemory(buf,collect());
await main({
  host: {
    pauseOutboxDelivery: options.get("pause-outbox")==="true",
    onAfterSignalBeforeAck: options.has("fault-after-signal-before-ack") ? info => barrier("after-signal-before-ack",info) : undefined,
    onAfterClaimBeforeTransport: options.has("fault-after-claim-before-smtp") ? effectId => barrier("after-claim-before-smtp",{effectId}) : undefined,
    onAfterChatGovRegister: options.has("fault-after-chat-gov-register") ? cmd =>
      barrier("after-chat-gov-register",{commandId:cmd.command_id,piRequestId:cmd.pi_request_id,chatKey:cmd.chat_key}) : undefined,
    onAfterPiAdmitBeforeGovReceipt: options.has("fault-after-pi-admit-before-gov-receipt") ?
      info => barrier("after-pi-admit-before-gov-receipt",info) : undefined,
    onAfterChatGovReceiptBeforeHttp: options.has("fault-after-chat-gov-receipt-before-http") ?
      info => barrier("after-chat-gov-receipt-before-http",info) : undefined,
    injectChatReconcileReadFailure: () => options.get("fault-chat-reconcile-read-failure") ?? null,
  },
  beforeCommit: options.has("fault-before-t2-commit") ? () => barrier("before-t2-commit") : undefined,
  installed: options.has("fault-after-import-install-before-receipt") ?
    info => barrier("after-import-install-before-receipt",info) : undefined,
  ...(s6ObserveDir ? {
    ready(markers) {
      collect = markers;
      writeFileSync(path.join(s6ObserveDir,"mcp-commitments.json"),JSON.stringify(createSaltedMarkerCommitments(collect())));
    },
    imap(info) {
      // W2-S6: Scan raw env entries strictly IN MEMORY; NEVER write raw env values to disk!
      const entries = info.entries ?? [];
      const scan = scanBufferStrictlyInMemory(Buffer.from(JSON.stringify(entries), "utf8"));
      const outFile = path.join(
        s6ObserveDir,
        `imap-child-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`,
      );
      writeFileSync(
        outFile,
        JSON.stringify(
          {
            observedInMemoryOnly: true,
            rawValuesWrittenToDisk: false,
            envKeys: info.keys,
            envEntriesCount: entries.length,
            valueDigests: info.valueDigests,
            scannedBytes: scan.scannedBytes,
            passwordPresentInEnv: info.passwordPresentInEnv,
            forbiddenHitsBySlot: scan.forbiddenHitsBySlot,
            totalForbiddenHits: scan.totalForbiddenHits,
            at: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      );
    },
    docker(info, latestMountedRelPaths, latestExcludedRelPaths) {
      // W2-S6: Scan raw container env & CLI env strictly IN MEMORY; NEVER write raw values to disk!
      const containerScan = scanBufferStrictlyInMemory(
        Buffer.from(JSON.stringify(info.rawEnvInContainer), "utf8"),
      );
      const cliScan = scanBufferStrictlyInMemory(
        Buffer.from(JSON.stringify(info.cliEnvEntries), "utf8"),
      );
      const containerEnvValueDigests: Record<string, string> = {};
      const envKeysInContainer: string[] = [];
      for (const entry of info.rawEnvInContainer) {
        const eqIdx = entry.indexOf("=");
        const k = eqIdx >= 0 ? entry.slice(0, eqIdx) : entry;
        const v = eqIdx >= 0 ? entry.slice(eqIdx + 1) : "";
        if (k) {
          envKeysInContainer.push(k);
          containerEnvValueDigests[k] = createHash("sha256").update(v, "utf8").digest("hex").slice(0, 16);
        }
      }
      const outFile = path.join(
        s6ObserveDir,
        `docker-sandbox-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`,
      );
      writeFileSync(
        outFile,
        JSON.stringify(
          {
            observedInMemoryOnly: true,
            rawValuesWrittenToDisk: false,
            containerId: info.containerId,
            containerName: info.containerName,
            volumeName: info.volumeName,
            networkMode: info.networkMode,
            mounts: info.mounts.map((m) => ({ destination: m.destination, rw: m.rw })),
            envKeysInContainer,
            rawEnvEntriesCount: info.rawEnvInContainer.length,
            rawEnvScannedBytes: containerScan.scannedBytes,
            containerEnvValueDigests,
            containerEnvForbiddenHitsBySlot: containerScan.forbiddenHitsBySlot,
            cliEnvKeys: info.cliEnvEntries.map(([k]) => k),
            cliEnvEntriesCount: info.cliEnvEntries.length,
            cliEnvScannedBytes: cliScan.scannedBytes,
            cliEnvForbiddenHitsBySlot: cliScan.forbiddenHitsBySlot,
            mountedRelPaths: latestMountedRelPaths,
            excludedRelPaths: latestExcludedRelPaths,
            totalForbiddenHits: containerScan.totalForbiddenHits + cliScan.totalForbiddenHits,
            at: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      );
    },
    exported(expInfo) {
      // W2-S6: Scan pre-install exported volume bytes strictly IN MEMORY; NEVER write raw .bin bytes to disk!
      const rawConcat = Buffer.concat(expInfo.files.map((f) => f.bytes));
      const volScan = scanBufferStrictlyInMemory(rawConcat);
      const stamp = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      writeFileSync(
        path.join(s6ObserveDir, `volume-export-${stamp}.json`),
        JSON.stringify(
          {
            observedInMemoryOnly: true,
            rawBytesWrittenToDisk: false,
            volumeName: expInfo.volumeName,
            exporterImageId: expInfo.exporterImageId,
            readOnlyMountVerified: expInfo.readOnlyMountVerified,
            exportedFilesCount: expInfo.files.length,
            exportedTotalBytes: volScan.scannedBytes,
            files: expInfo.files.map((f) => ({
              relPath: f.relPath,
              sha256: f.sha256,
              sizeBytes: f.sizeBytes,
            })),
            forbiddenHitsBySlot: volScan.forbiddenHitsBySlot,
            totalForbiddenHits: volScan.totalForbiddenHits,
            at: new Date().toISOString(),
          },
          null,
          2,
        ),
        "utf8",
      );
    },
  } : {}),
});
