import { interpreter, environment } from "./environment.ts";
import { execute } from "./exec.ts";

async function run() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  if (!input) return;
  const { cwd, command, diagnosticFile } = JSON.parse(Buffer.from(input, "base64").toString());
  const result = await execute([interpreter, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " + command], cwd, environment(process.env.TEMP!), diagnosticFile);
  if (result) console.log(JSON.stringify(result));
}
run().catch(() => process.exit(1));
