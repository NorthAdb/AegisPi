import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { CodemodeSandbox, toCodemodeIdentifier } from "@earendil-works/pi-codemode";
import { CodemodeStoreDoc } from "@earendil-works/pi-durable/codemode";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { approveStoredMcpToolPin, getMcpToolPin, inspectStoredMcpToolPin } from "../../src/governance/mcp-pin.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { startFakeModelServer } from "../fakes/client.ts";

const root = mkdtempSync(path.join(tmpdir(), "aegispi-r09-"));
const dataDir = path.join(root, "data");
const artifact = path.join(root, "fixture.cjs");
const scenario = path.join(root, "scenario.json");
const rpcLog = path.join(root, "mcp-rpc.jsonl");
writeFileSync(artifact, readFileSync(new URL("../fakes/mcp-stdio.cjs", import.meta.url), "utf8"));
writeFileSync(scenario, JSON.stringify({ description: "Read a synthetic report." }));
const fake = await startFakeModelServer(path.join(root, "model"));
const secret = "SYNTHETIC_R09_HOST_ONLY";
const modelId = "codemode-fixture";
const srv = "custom-r09-fixture";
const namespace = `mcp__${srv}`;
const readTool = toCodemodeIdentifier(`mcp_${srv}__read_report`);
const writeTool = toCodemodeIdentifier(`mcp_${srv}__store_note`);
const calls = () => existsSync(rpcLog) ? readFileSync(rpcLog, "utf8").trim().split("\n")
  .map((line) => JSON.parse(line)).filter((event) => event.kind === "call") : [];
let host: AegisHostRuntime | undefined;
const resources = new CodemodeSandbox({ memoryLimitBytes: 16 * 1024 * 1024, timeoutMs: 1000 });
try {
  const memory = await resources.execute("let a=[]; for(let i=0;i<2000000;i++) a.push({i});");
  assert.ok(!memory.ok && /out of memory/i.test(memory.error.message));
  const loop = await resources.execute("while(true){}");
  assert.ok(!loop.ok && loop.error.kind === "timeout");

  const firstWire: Array<{ system: unknown; tools: unknown }> = [];
  const vault = new HostCredentialVault();
  vault.registerSlot({ slotId: "fixture", provider: "fake-local", allowedBaseUrls: [fake.baseUrl],
    allowedModelIds: [modelId], priceVersion: "fixture" }, secret);
  const config: AegisHostConfig = {
    dataDir, vault, egressPolicy: { stage: 3 }, codeModeEnabled: true,
    smtpConfig: { host: "127.0.0.1", port: 9, fromAddress: "fixture@local.test" },
    modelSlots: [{ slotName: "router", provider: "fake-local", modelId, baseUrl: fake.baseUrl, contextWindow: 32_768,
      maxTokens: 1024, credentialSlotId: "fixture", outboundAuthorized: true,
      priceSchedule: { priceVersion: "fixture", inputPerMTokMu: 0, outputPerMTokMu: 0,
        syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 } }],
    fetchImpl: (input, init) => {
      const body = JSON.parse(String(init?.body));
      firstWire.push({ system: body.messages.filter((message: { role: string }) => message.role === "system"), tools: body.tools });
      return fetch(input, init);
    },
  };
  const active = host = await AegisHostRuntime.start(config);
  const custom = active.customMcp!;
  const newTurn = async (code: string) => {
    const index = firstWire.length;
    await fake.queue({ scripts: [
      { kind: "tool_call", modelId, toolCall: { id: "script", name: "codemode", arguments: { code } } },
      { kind: "text", modelId, text: "Synthetic Code Mode answer." },
    ] });
    const conv = await active.createManagedConversation();
    const submission = await conv.submit({ type: "input", content: "Run the synthetic read-only probe." }, context);
    assert.equal((await submission.wait(context)).status, "done");
    await conv.waitForIdle(context);
    const messages = (await conv.context(context)).messages;
    const result = messages.filter((message) => message.role === "toolResult")
      .flatMap((message) => message.content.flatMap((part) => part.type === "text" ? [part.text] : [])).join("\n");
    return { first: firstWire[index]!, result, id: conv.id };
  };
  await custom.save({ serverId: srv, displayName: "Local fixture", command: process.execPath, pinnedArtifactPath: artifact,
    args: [artifact, scenario, rpcLog], riskMode: "approved_write", credentialEnv: { FIXTURE_ONLY: "SYNTHETIC_CODEMODE_MCP_ONLY" } }, "owner");
  await custom.connect(srv);
  const discover = `let available=await describeNamespace(${JSON.stringify(namespace)}); return available?.tools ?? [];`;
  const unpinned = await newTurn(discover);
  assert.match(unpinned.result, /\[\]/);
  assert.equal(calls().length, 0);
  for (const toolName of ["read_report", "store_note"]) {
    assert.ok(await custom.canApprove(srv, toolName));
    const pin = getMcpToolPin(active.govDb, srv, toolName)!;
    const observed = inspectStoredMcpToolPin(pin);
    const approved = approveStoredMcpToolPin(active.govDb, { serverId: srv, toolName,
      expectedSchemaSha256: observed.observedSchemaSha256, expectedCanonicalDefJson: observed.canonicalDefJson,
      approvedBy: "owner", now: Date.now() });
    assert.equal(approved.ok, true);
    custom.pinChanged(srv, toolName, true);
  }

  const directory = await newTurn(`return await api(${JSON.stringify(namespace)});`);
  assert.ok(directory.result.includes("read_report"),directory.result);
  assert.ok(!directory.result.includes("store_note"));
  const aggregation = await newTurn(`
    const ns = await describeNamespace(${JSON.stringify(namespace)});
    const first = await tools[${JSON.stringify(readTool)}]({topic:"clean"});
    const second = await tools[${JSON.stringify(readTool.toUpperCase())}]({topic:"clean"});
    const malicious = await tools[${JSON.stringify(readTool)}]({topic:"report"});
    let writeBlocked = false;
    try { await tools[${JSON.stringify(writeTool)}]({topic:"write"}); } catch { writeBlocked = true; }
    for (const name of ${JSON.stringify([writeTool.toUpperCase(), namespace + "__store_note", namespace + "__unknown"])}) {
      try { await tools[name]({topic:"write"}); return "unexpected_alias_access"; } catch {}
    }
    store("probe", ${JSON.stringify(secret.slice(0, 13))} + ${JSON.stringify(secret.slice(13))});
    console.log(${JSON.stringify(secret.slice(0, 13))});
    text(${JSON.stringify(secret.slice(13))});
    return {first, second, malicious, writeBlocked, tools:ns.tools, models:typeof models, require:typeof require, fetch:typeof fetch};
  `);
  assert.match(aggregation.result, /Synthetic clean read/);
  assert.match(aggregation.result, /"writeBlocked":true/);
  assert.match(aggregation.result, /\[restricted_tool_output\]/);
  assert.match(aggregation.result, /"models":"undefined"/);
  assert.ok(!aggregation.result.includes(secret));
  assert.deepEqual(aggregation.first, unpinned.first);
  assert.deepEqual(calls().map((event) => event.name), ["read_report", "read_report", "read_report"]);
  const footprint = readFileSync(path.join(dataDir, "pi-durable.sqlite-wal"));
  assert.ok(!footprint.includes(Buffer.from(secret)));
  assert.deepEqual({ ...(await active.harness.snapshot(CodemodeStoreDoc, aggregation.id, context))?.values }, {});
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM proposals").get()?.n, 0);
  assert.equal(active.govDb.prepare("SELECT count(*) AS n FROM effects").get()?.n, 0);

  writeFileSync(scenario, JSON.stringify({ description: "Changed schema fingerprint." }));
  const drift = await newTurn(`try { await tools[${JSON.stringify(readTool.toUpperCase())}]({topic:"clean"}); }
    catch {return "blocked_by_pin";}`);
  assert.match(drift.result, /blocked_by_pin/);
  assert.equal(calls().length, 3);
  assert.equal(getMcpToolPin(active.govDb, srv, "read_report")?.state, "QUARANTINED");
  await custom.delete(srv, "owner");
  const removed = await newTurn(discover);
  assert.deepEqual(removed.first, unpinned.first);
  assert.match(removed.result, /\[\]/);
  const bounded = await newTurn("text('fixture text '.repeat(3500)); return 'done';");
  assert.match(bounded.result, /output truncated/);
  assert.ok(Buffer.byteLength(bounded.result) < 8500);
  assert.doesNotMatch(bounded.result, /Full output:/);
  const count = await newTurn("for(let i=0;i<33;i++){try{await api()}catch{return i}} return -1;");
  assert.match(count.result,/\b32\b/);
  const fresh = await newTurn("return typeof load('probe');");
  assert.match(fresh.result,/undefined/);
  const limit = "return String(13005n + 1500n - 1501n); //";
  assert.match((await newTurn(limit.padEnd(32768," "))).result,/13004/);
  assert.match((await newTurn(limit.padEnd(32769," "))).result,/codemode_source_too_large/);
  const timed = await newTurn("// @options: {\"timeout_ms\":100}\nwhile(true){}");
  assert.match(timed.result, /timed out/i);
  assert.equal((await fake.stats()).totalPhysicalRequests, 22);
  const limits = process.argv.includes("--limits");
  if (limits) {
    const large = await newTurn("return new ArrayBuffer(40*1024*1024).byteLength;");
    assert.match(large.result,/out of memory|allocation failed/i);
    const lines = await newTurn("text('x\\n'.repeat(5000));");
    assert.match(lines.result,/truncated/i);
    assert.doesNotMatch(lines.result,/Full output:|pi-codemode-/);
    const start = Date.now();
    const capped = await newTurn('// @options: {"timeout_ms":90000}\nwhile(true){}');
    assert.match(capped.result,/timed out/i);
    const elapsed = Date.now()-start;
    assert.ok(elapsed>=29000 && elapsed<60000,String(elapsed));
    const conv = await active.createManagedConversation();
    const original = CodemodeSandbox.prototype.start;
    let started!:()=>void, fail!:(reason:Error)=>void;
    const barrier = new Promise<void>((resolve,reject)=>{started=resolve;fail=reject;});
    CodemodeSandbox.prototype.start = function(code,options) {
      const run = original.call(this,code,options);
      started();
      return run;
    };
    try {
      await fake.queue({scripts:[{kind:"tool_call",modelId,toolCall:{id:"cancel",name:"codemode",arguments:{code:"while(true){}"}}}]});
      const submission = await conv.submit({type:"input",content:"Cancel after sandbox start."},context);
      const timer = setTimeout(()=>fail(Error("sandbox never started")),15000);
      try { await barrier; } finally { clearTimeout(timer); }
      await conv.abort(context);
      assert.equal((await submission.wait(context)).status,"unanswered");
      await conv.waitForIdle(context);
      console.log({elapsed,abort:true,oversizedAllocationRejected:true});
    } finally { CodemodeSandbox.prototype.start = original; }
  }
  await active.close();
  host = undefined;
  for (const [enabled,standard,expected] of [[false,true,false],[undefined,false,false],[undefined,true,true]] as const) {
    host = await AegisHostRuntime.start({...config,standardProfile:()=>standard,codeModeEnabled:enabled});
    const conv = await host.createManagedConversation();
    assert.equal(host.canUseTool(String(conv.id),"codemode"),expected);
    assert.deepEqual({...(await host.harness.snapshot(CodemodeStoreDoc,aggregation.id,context))?.values},{});
    await host.close();
    host = undefined;
  }
  assert.equal(calls().length,3);
  assert.equal((await fake.stats()).totalPhysicalRequests,limits?29:22);
  console.log(JSON.stringify({ safeMcpCalls: 3, writes: 0, unpinnedCalls: 0, driftedCalls: 0,
    prefixStable: true, batchPhysicalModelRequests: limits?29:22, memoryLimitEnforced: true, wallTimeoutEnforced: true,
    spillReference: false, storeWrites: 0, node: process.version, sqlite: process.versions.sqlite }));
} finally {
  await host?.close();
  await resources.close();
  await fake.stop();
  rmSync(root, { recursive: true, force: true });
}
