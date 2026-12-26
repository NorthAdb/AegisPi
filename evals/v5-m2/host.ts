import { foreground } from "../../src/runtime/foreground/command.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const [cwd, scratch, mode] = process.argv.slice(2) as [string, string, string];
if (!/^(tools|out\d+|tree|orphan|silent|writer|timeout|crash|lost|revoked|closed|deadline|secret|badcwd|badshell|cancelled)$/.test(mode)) throw Error();
const controller = new AbortController();
process.on("message", reason => controller.abort(reason));
if (mode === "cancelled") controller.abort();
const command = mode === "secret" ? "node fixture.cjs tools -token=synthetic" :
  "node fixture.cjs " + mode + (process.platform === "win32" ? "; exit $LASTEXITCODE" : "");
const result = await foreground({
  cwd: mode === "badcwd" ? cwd + ".missing" : cwd, scratch, command, diagnosticFile: "sum.test.ts",
  signal: controller.signal, shell: mode === "badshell" ? "missing" : undefined,
  timeoutMs: mode === "deadline" ? 1 : ["writer", "timeout"].includes(mode) ? 5500 : 15000,
});
writeFileSync(join(cwd, "rss"), String(process.resourceUsage().maxRSS));
process.send!(result);
process.disconnect();
