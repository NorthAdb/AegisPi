import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import type { ChatCommandReconcileReport } from "../../src/runtime/harness.ts";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";

export interface TestHost {
  pid: number;
  baseUrl: string;
  port: number;
  runtimeEpoch: string;
  reconciledChatCommands?: ChatCommandReconcileReport[];
  stop(): Promise<void>;
}

export function startTestHost(configPath: string, onErrorOutput?: (chunk: string) => void): Promise<TestHost> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AEGISPI_/i.test(key)));
  return launchTestHost(["tests/support/host-launcher.ts", "--config", configPath], env, 30_000, onErrorOutput);
}

export async function launchTestHost(
  args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, onErrorOutput?: (chunk: string) => void,
): Promise<TestHost> {
  const child = spawn(LOCKED_NODE_EXE, args, {
    env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000);
    onErrorOutput?.(chunk);
  });
  const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
  const running = () => child.pid && child.exitCode === null && child.signalCode === null;
  async function stop(): Promise<void> {
    if (running()) child.kill("SIGTERM");
    await Promise.race([closed, delay(4000, undefined, { ref: false })]);
    if (running()) killProcessForce(child.pid!, { tree: true });
    await Promise.race([closed, delay(3000, undefined, { ref: false }).then(() => {
      throw Error("Test host failed to close");
    })]);
  }

  const lines = createInterface({ input: child.stdout });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<TestHost>((resolve, reject) => {
      timer = setTimeout(() => reject(Error(`Test host startup exceeded ${timeoutMs / 1000}s: ${stderr}`)), timeoutMs);
      child.once("error", reject);
      child.once("close", (code, signal) => reject(Error("Test host closed before ready: " + (signal ?? code) + " " + stderr)));
      lines.on("line", line => {
        if (!line.startsWith("{")) return;
        let message;
        try { message = JSON.parse(line); } catch { return; }
        if (message.ready && message.pid === child.pid && message.baseUrl && message.port && message.runtimeEpoch) {
          const { pid, baseUrl, port, runtimeEpoch, reconciledChatCommands } = message;
          resolve({ pid, baseUrl, port, runtimeEpoch, reconciledChatCommands, stop });
        }
      });
    });
  } catch (error) {
    await stop();
    throw error;
  } finally {
    clearTimeout(timer);
    lines.close();
    child.stdout.resume();
  }
}
