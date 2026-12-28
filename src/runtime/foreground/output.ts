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

// Only complete, bounded stdout can carry TAP. Stderr and excess bytes
// contribute to byte counts but never to a diagnostic.
class OutputStream {
  total = 0;
  private text = "";
  private readonly capture: boolean;

  constructor(capture: boolean) { this.capture = capture; }

  append(text: string) {
    this.total += Buffer.byteLength(text);
    if (this.capture) this.text = this.total <= capacity ? this.text + text : "";
  }

  finish(file?: string) {
    const tap = this.text.endsWith("\n") ? tapReport(this.text.slice(0, -1).split("\n"), file) : undefined;
    return { total: this.total, omitted: this.total, ...(tap ? {tap} : {}) };
  }
}

export class CommandOutput {
  stdout = new OutputStream(true);
  stderr = new OutputStream(false);
  finish(file?: string) {
    return { stdout: this.stdout.finish(file), stderr: this.stderr.finish() };
  }
}
