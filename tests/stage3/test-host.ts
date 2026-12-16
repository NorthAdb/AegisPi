import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { LOCKED_NODE_EXE } from "../fakes/client.ts";
import { killProcessForce } from "../fakes/platform-helpers.ts";

export interface TestHost {
  pid: number;
  baseUrl: string;
  port: number;
  runtimeEpoch: string;
  stop(): Promise<void>;
}

export async function startTestHost(configPath: string, onErrorOutput?: (chunk: string) => void): Promise<TestHost> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AEGISPI_/i.test(key)));
  const child = spawn(LOCKED_NODE_EXE, ["tests/stage3/demo-host-launcher.ts", "--config", configPath], {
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
      timer = setTimeout(() => reject(Error("Test host startup exceeded 30s: " + stderr)), 30_000);
      child.once("error", reject);
      child.once("close", (code, signal) => reject(Error("Test host closed before ready: " + (signal ?? code) + " " + stderr)));
      lines.on("line", line => {
        if (!line.startsWith("{")) return;
        let message;
        try { message = JSON.parse(line); } catch { return; }
        if (message.ready && message.pid === child.pid && message.baseUrl && message.port && message.runtimeEpoch) {
          const { pid, baseUrl, port, runtimeEpoch } = message;
          resolve({ pid, baseUrl, port, runtimeEpoch, stop });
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
