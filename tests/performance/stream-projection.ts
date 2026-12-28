import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { installStreamPipeline } from "../../src/runtime/pi-sdk/stream-pipeline.ts";

type Stream = Parameters<typeof installStreamPipeline>[0];
type Delta = Extract<Parameters<Stream["push"]>[0], { type: "text_delta" }>;
const marker = "SYNTHETIC_STREAM_BENCHMARK_CREDENTIAL";
for (const registered of [true,false]) for (const cancel of [true,false]) {
  const frames:string[]=[];
  const observe = (value:unknown)=>{ frames.push(JSON.stringify(value)); };
  const sink = {push:observe,end:observe} as unknown as Stream;
  const stream = installStreamPipeline(sink,registered ? [{slotId:"test",marker}] : [],{onEvent:observe,onResult:observe});
  const argument = registered ? marker : "ordinary";
  const raw = JSON.stringify({command:argument}).replace("S","\\u0053");
  const toolCall = {type:"toolCall" as const,name:"shell",id:"call",arguments:JSON.parse(raw)};
  const partial = {content:[toolCall]} as Delta["partial"];
  for (const delta of [raw.slice(0,17),raw.slice(17)]) stream.push({type:"toolcall_delta",contentIndex:0,partial,delta});
  stream.push({type:"toolcall_end",contentIndex:0,partial,toolCall});
  if (cancel) stream.push({type:"error",reason:"aborted",error:partial});
  else stream.push({type:"done",reason:"toolUse",message:partial});
  stream.end(partial);
  assert(!frames.join("").includes(marker));
  assert(frames.at(-1)?.includes(registered ? "blocked by credential" : "ordinary"));
}

const reasoning = ("Reasoning about the synthetic benchmark. " + marker + "\n").repeat(1000);
const deltaCount = 6000;
function measure() {
  let calls = 0;
  let finalText = "";
  const sink = { push() {}, end() {} } as unknown as Stream;
  const stream = installStreamPipeline(sink, [{ slotId: "fixture", marker }], { onEvent(event) {
    if (event.type === "text_delta") {
      const thinking = event.partial.content[0];
      assert.ok(thinking?.type === "thinking" && thinking.thinking.includes("[credential_redacted]"));
      calls++;
    }
  }, onResult(result) {
    const text = result.content[1];
    if (text?.type === "text") finalText = text.text;
  } });
  const partial = { content: [{ type: "thinking", thinking: reasoning }, { type: "text", text: "" }] } as Delta["partial"];
  const start = performance.now();
  stream.push({ type: "thinking_delta", contentIndex: 0, delta: reasoning, partial });
  stream.push({ type: "thinking_end", contentIndex: 0, content: reasoning, partial });
  const text = partial.content[1];
  assert.ok(text?.type === "text");
  for (let i = 0; i < deltaCount; i++) {
    const delta = i === deltaCount - 2 ? marker.slice(0, 12) : i === deltaCount - 1 ? marker.slice(12) : "a";
    text.text += delta;
    stream.push({ type: "text_delta", contentIndex: 1, delta, partial });
  }
  stream.end(partial);
  assert.equal(calls, deltaCount);
  assert.equal(finalText, "a".repeat(deltaCount - 2) + "[credential_redacted]");
  return performance.now() - start;
}

for (const revoke of [true, false]) {
  let allowed = true;
  let checks = 0;
  let visible = "";
  let ended = "";
  const sink = { push() {}, end() {} } as unknown as Stream;
  const stream = installStreamPipeline(sink, [{ slotId: "fixture", marker }], {
    mayPublish() { checks++; return allowed; },
    onEvent(event) {
      if (event.type === "text_delta") visible += event.delta;
      assert.ok(!JSON.stringify(event).includes(marker));
    },
    onResult(result) { ended = result.stopReason; },
  });
  const block = { type: "text" as const, text: "" };
  const partial = { content: [block], stopReason: "stop" } as Delta["partial"];
  for (const delta of ["first.", marker.slice(0, 12), marker.slice(12), "last."]) {
    block.text += delta;
    stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
  }
  allowed = !revoke;
  if (revoke) {
    await new Promise(resolve => setTimeout(resolve, 350));
    allowed = true;
  }
  stream.end(partial);
  assert.equal(visible, revoke ? "first." : "first.[credential_redacted]last.");
  assert.equal(ended, revoke ? "aborted" : "stop");
  assert.ok(checks >= 2 && checks <= 3);
}

// Simulate slow downstream work between two chunks. The second chunk
// must still queue so more buffered chunks can drain without synchronous I/O.
{
  const sink = { push() {}, end() {} } as unknown as Stream;
  const deltas: string[] = [];
  const stream = installStreamPipeline(sink, [{ slotId: "fixture", marker }], {
    mayPublish: () => true, onResult() {},
    onEvent(event) { if (event.type === "text_delta") deltas.push(event.delta); },
  });
  const block = { type: "text" as const, text: "" };
  const partial = { content: [block], stopReason: "stop" } as Delta["partial"];
  for (const delta of ["one.", "two.", "three."]) {
    block.text += delta;
    stream.push({ type: "text_delta", delta, contentIndex: 0, partial });
    if (delta === "one.") await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.deepEqual(deltas, ["one."]);
  stream.end(partial);
  assert.deepEqual(deltas, ["one.", "two.three."]);
}

measure();
const times = Array.from({ length: 5 }, measure).sort((a, b) => a - b);
console.log(JSON.stringify({ node: process.version, platform: process.platform, deltaCount, reasoningChars: reasoning.length,
  medianMs: +times[2]!.toFixed(2), samplesMs: times.map((value) => +value.toFixed(2)) }));
