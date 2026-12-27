const capacity = 32768;

// Never splice fragments across streams or accept detached values. A complete
// failure record must refer to the file already known to the caller.
function records(lines: string[], file?: string) {
  const safe: string[] = [];
  for (let i = lines.length - 1; i >= 0 && safe.length < 8; i--) {
    const line = lines[i]!;
    if (/^Tests passed: \d{1,6}$/.test(line)) safe.unshift(line);
    else if (file && i >= 2 && safe.length <= 5 &&
        /^Actual: -?\d{1,9}$/.test(line) && /^Expected: -?\d{1,9}$/.test(lines[i - 1]!) &&
        /^Test failed at ([\w.-]{1,64}):\d{1,6}:\d{1,5}$/.exec(lines[i - 2]!)?.[1] === file) {
      safe.unshift(lines[i - 2]!, lines[i - 1]!, line);
      i -= 2;
    }
  }
  return safe;
}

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

class Tail {
  private bytes = Buffer.alloc(capacity);
  private total = 0;

  append(text: string) {
    const chunk = Buffer.from(text);
    const end = this.total % capacity;
    this.total += chunk.length;
    if (chunk.length >= capacity) {
      const offset = this.total % capacity;
      chunk.copy(this.bytes, offset, chunk.length - capacity, chunk.length - offset);
      chunk.copy(this.bytes, 0, chunk.length - offset);
    } else {
      chunk.copy(this.bytes, end);
      if (end + chunk.length > capacity) chunk.copy(this.bytes, 0, capacity - end);
    }
  }

  finish(file?: string, parseTap=false) {
    const end = this.total % capacity;
    const data = this.total <= capacity ? this.bytes.subarray(0, this.total)
      : Buffer.concat([this.bytes.subarray(end), this.bytes.subarray(0, end)]);
    const lines = data.toString().split("\n");
    const complete = lines.pop()==="" && this.total<=capacity;
    const tap = parseTap && complete ? tapReport(lines,file) : undefined;
    if (this.total > capacity) lines.shift(); // unknown prefix
    const safe = records(lines, file);
    const omitted = this.total - safe.reduce((n, line) => n + line.length + 1, 0);
    return { total: this.total, omitted, lines: safe, ...(tap ? {tap} : {}) };
  }
}

export class CommandOutput {
  stdout = new Tail();
  stderr = new Tail();
  finish(file?: string) {
    return { stdout: this.stdout.finish(file,true), stderr: this.stderr.finish(file) };
  }
}
