// Count UTF-8 bytes of decoded SDK callbacks (including replacement characters).
// No raw text crosses this boundary. Until M6 knows the source and disclosure
// grant, accept only complete, self-contained synthetic test records.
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

  finish(file?: string) {
    const end = this.total % capacity;
    const data = this.total <= capacity ? this.bytes.subarray(0, this.total)
      : Buffer.concat([this.bytes.subarray(end), this.bytes.subarray(0, end)]);
    const lines = data.toString().split("\n");
    lines.pop(); // unterminated
    if (this.total > capacity) lines.shift(); // unknown prefix
    const safe = records(lines, file);
    const omitted = this.total - safe.reduce((n, line) => n + line.length + 1, 0);
    return { total: this.total, omitted, lines: safe };
  }
}

export class CommandOutput {
  stdout = new Tail();
  stderr = new Tail();
  finish(file?: string) {
    return { stdout: this.stdout.finish(file), stderr: this.stderr.finish(file) };
  }
}
