import { interpreter, environment, loadUtility, loadManagement } from "./environment.ts";
import { execute } from "./exec.ts";

async function run() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  if (!input) return;
  const { cwd, command, diagnosticFile, capture, argv } = JSON.parse(Buffer.from(input, "base64").toString());
  const result = await execute(argv ?? [interpreter, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command",
    // An unknown executable must report a failure without scanning every installed module.
    loadUtility + loadManagement + "$PSModuleAutoLoadingPreference='ModuleQualified'; " +
    "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " + command + (capture ? "\nif (!$?) { if ($LASTEXITCODE) { exit $LASTEXITCODE }; exit 1 }" : "")], cwd, {...environment(process.env.TEMP!),PATH:process.env.PATH!}, diagnosticFile,capture);
  if (result) console.log(Buffer.from(JSON.stringify(result)).toString("base64"));
}
run().catch(() => process.exit(1));
