import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { CommandOutput } from "./output.ts";

export async function execute(argv: string[], cwd: string, environment: Record<string, string>, file?: string) {
  const output = new CommandOutput();
  const env = new NodeExecutionEnv({ cwd });
  // Neither spill nor window. No ToolExecutionApi, diagnostics or raw callbacks upstream.
  const result = await env.exec(argv, {
    inheritEnv: false, env: environment,
    onOutput(text, _, info) { output[info.stream].append(text); },
  }, BACKGROUND_CONTEXT);
  return result.ok ? { code: result.value.exitCode, output: output.finish(file) } : undefined;
}
