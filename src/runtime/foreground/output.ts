import { checkOrdinaryText } from "../../capabilities/workspace/managed-files.ts";
// Explicit restricted path components. Ordinary identifiers such as rawValue
// and wikiPage are not paths. Inspect both possible stream boundaries.
export const restrictedPath = /(?:^|[\\/\s'"(:=])(?:\.env|\.ssh|\.npmrc|\.git|raw|wiki|briefings|AegisWiki|_conflicts|AppData(?![\\/]+Local[\\/]+Temp[\\/])|profiles?|user data|pi-durable|aegis-gov)(?=[\\/]|\.sqlite\b)|(?:^|[\\/\s'"(:=])(?:\.env|\.ssh|\.npmrc|pi-durable|aegis-gov|_conflicts|AegisWiki)\b/i;

// Ignore the word Token only in source identifiers, never in arbitrary
// filenames, credentials, environment values or compound extensions.
export function sourceIdentifiers(value:string) {
  return value.replace(/(^|[\\/\s'"])([A-Z][A-Za-z0-9]*\.(?:java|kt|cs|ts|tsx|cpp|hpp|go|rs))(?=$|[\s'"])/g,
    (_,prefix:string,file:string)=>prefix+file.replace(/Token(?=izer|[A-Z]|\.)/g,"Term"));
}

const capacity = 32768;

// Only project numeric facts from a complete Node TAP stream. These are child
// claims, never proof of test identity or success. No names, paths or messages.
function tapReport(lines:string[], file?:string) {
  if (!file || lines[0]!=="TAP version 13") return;
  const tail = lines.slice(-9);
  const fields = ["tests","suites","pass","fail","cancelled","skipped","todo"];
  if (!/^1\.\.\d{1,6}$/.test(tail[0]!) || !/^# duration_ms \d{1,9}(?:\.\d+)?$/.test(tail[8]!)) return;
  const counts = fields.map((key,i)=>{
    const prefix = "# "+key+" ";
    const value = tail[i+1]?.slice(prefix.length);
    return tail[i+1]?.startsWith(prefix) && value && /^\d{1,6}$/.test(value) ? Number(value) : NaN;
  });
  if (!counts.every(Number.isFinite) || counts[0]!==Number(tail[0]!.slice(3)) ||
      counts[0]!==counts.slice(2).reduce((a,b)=>a+b,0) || counts[1]!==0) return;
  const [tests,,passed,failed,cancelled,skipped,todo] = counts;
  const summary = {tests,passed,failed,cancelled,skipped,todo};
  if (failed!==1) return summary;
  const index = lines.indexOf("  code: 'ERR_ASSERTION'");
  if (index<0 || lines[index+1]!=="  name: 'AssertionError'" ||
      lines[index+4]!=="  operator: 'strictEqual'") return summary;
  const expected = /^  expected: (-?\d{1,9})$/.exec(lines[index+2]!);
  const actual = /^  actual: (-?\d{1,9})$/.exec(lines[index+3]!);
  const frame = /[\\/]([\w.-]{1,64}):(\d{1,6}):(\d{1,5})\)$/.exec(lines[index+6]!);
  if (!expected || !actual || frame?.[1]!==file) return summary;
  return {...summary, assertion:{line:Number(frame[2]),column:Number(frame[3]),
    expected:Number(expected[1]),actual:Number(actual[1])}};
}

// Measure decoded UTF-8, never infer source bytes from Pi's string callbacks.
class OutputStream {
  total = 0;
  private text = "";
  append(text:string) {
    this.total += Buffer.byteLength(text);
    this.text = this.total<=capacity ? this.text+text : "";
  }
  finish(file?:string,capture=false) {
    const lines = this.text.replaceAll("\r\n","\n");
    const tap = lines.endsWith("\n") ? tapReport(lines.slice(0,-1).split("\n"),file) : undefined;
    return {total:this.total,omitted:this.total,...(tap ? {tap} : {}),
      ...(capture && this.total<=capacity ? {window:this.text} : {})};
  }
}

export class CommandOutput {
  stdout = new OutputStream();
  stderr = new OutputStream();
  finish(file?:string,capture=false) {
    return {stdout:this.stdout.finish(file,capture),stderr:this.stderr.finish(undefined,capture)};
  }
}

type Capture = ReturnType<CommandOutput["finish"]>;
export function diagnostics({stdout,stderr}:Capture,secrets:readonly string[]) {
  // Never splice unchecked prefixes, incomplete multibyte data or control sequences.
  const clean = (s:string)=>s.replace(/\x1b\[[0-9;]*m/g,"").replaceAll("\r\n","\n");
  const omitted = {stdout:stdout.total,stderr:stderr.total};
  if (stdout.window===undefined || stderr.window===undefined) return {omitted,reason:"capture_limit"};
  if ((stdout.window+stderr.window).includes("\ufffd")) return {omitted,reason:"invalid_encoding_use_utf8"};
  const a = clean(stdout.window), b = clean(stderr.window);
  try {
    if (/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\ufffd\u202a-\u202e\u2066-\u2069]/u.test(a+b)) throw Error();
    const streams = [a,b].map(s=>s.replace(/\s/g,""));
    for (const value of secrets) {
      const marker=value.replace(/\s/g,"");
      if (!marker) continue;
      if (marker.length>4096 || streams.some(s=>s.includes(marker))) throw Error();
      // Independent stream buffering can place unrelated bytes on either side
      // of a split marker. Do not assume a particular callback order.
      for (let i=1;i<marker.length;i++) {
        if (streams.some(s=>s.includes(marker.slice(0,i))) &&
            streams.some(s=>s.includes(marker.slice(i)))) throw Error();
      }
    }
    for (const text of [a+b,b+a]) {
      checkOrdinaryText(text,secrets);
      if (restrictedPath.test(text) || /(?:bearer\s+\S+|(?:token|cookie|credential)\s*[:=])/i.test(text)) throw Error();
    }
  } catch { return {omitted,reason:"restricted_or_unsafe"}; }
  // TAP has an independent numeric projection. Never forward test-authored logs.
  if (stdout.tap) return {omitted,tap:stdout.tap};
  function excerpt(text:string,limit:number) {
    if (Buffer.byteLength(text)<=limit) return text;
    const lines = text.split(/(?<=\n)/);
    let head="",tail="";
    while (lines.length && Buffer.byteLength(head+lines[0])<=limit/2) head+=lines.shift();
    while (lines.length && Buffer.byteLength(head+lines.at(-1)+tail)<=limit) tail=lines.pop()+tail;
    return head+"\n[…]\n"+tail;
  }
  const budget = a && b ? 3400 : 6800;
  const out = excerpt(a,budget), err = excerpt(b,budget);
  const result = {untrusted:true,stdout:out,stderr:err,decodedBytes:omitted,truncated:out!==a || err!==b,
    ...(out!==a || err!==b ? {hint:"Narrow the command output to complete lines."} : {})};
  return Buffer.byteLength(JSON.stringify(result))<=8000 ? result : {omitted,reason:"encoded_limit"};
}
