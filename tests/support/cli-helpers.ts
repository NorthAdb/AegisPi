import { findHeadlessBrowser, killProcessForce } from "../fakes/platform-helpers.ts";
import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export interface TestOptions {
  dataDir?: string;
  evidenceDir?: string;
  keepData: boolean;
}

export function parseTestArgs(argv: string[]): TestOptions {
  const map: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a && a.startsWith("--")) {
      const k = a.slice(2);
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith("--")) {
        map[k] = v;
        i++;
      } else {
        map[k] = "true";
      }
    }
  }
  return {
    dataDir: map["data-dir"] ? path.resolve(map["data-dir"]) : undefined,
    evidenceDir: map["evidence-dir"] ? path.resolve(map["evidence-dir"]) : undefined,
    keepData: map["keep-data"] === "true",
  };
}

// Only the scratch directory allocated here belongs to the suite.
// The caller owns explicit data/evidence paths, including the regression parent.
export async function withSuiteDirectories(
  name: "permissions" | "workspace",
  run: (dataDir: string, evidenceDir: string, retainEvidence: boolean) => Promise<void>,
  cli = parseTestArgs(process.argv.slice(2)),
) {
  const dataDir = cli.dataDir ?? mkdtempSync(path.join(os.tmpdir(), "aegis-" + name + "-"));
  const evidenceDir = cli.evidenceDir ?? path.join(dataDir, "evidence");
  try {
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(evidenceDir, { recursive: true });
    await run(dataDir, evidenceDir, Boolean(cli.evidenceDir || cli.dataDir || cli.keepData));
  } finally {
    if (!cli.dataDir && !cli.keepData) await rmDirWithRetry(dataDir);
  }
}

export async function rmDirWithRetry(dirPath: string, retries = 15, delayMs = 150): Promise<void> {
  if (!dirPath || !existsSync(dirPath)) return;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code ?? "";
      if (
        (code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY" || code === "EACCES") &&
        attempt + 1 < retries
      ) {
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      // Best-effort final cleanup without crashing passing test after teardown
      return;
    }
  }
}

export async function findFreeLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate free loopback port")));
        return;
      }
      const p = addr.port;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(p);
      });
    });
  });
}

export { findHeadlessBrowser as findLocalBrowserExe } from "../fakes/platform-helpers.ts";

export class MinimalCdpClient {
  readonly #ws: WebSocket;
  #nextId = 1;
  readonly #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (typeof msg.id === "number") {
        const p = this.#pending.get(msg.id);
        if (p) {
          this.#pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg.result);
        }
      }
    });
  }

  static async connect(wsUrl: string): Promise<MinimalCdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("CDP WebSocket connect timeout")), 10_000);
      ws.addEventListener("open", () => {
        clearTimeout(t);
        resolve();
      });
      ws.addEventListener("error", () => {
        clearTimeout(t);
        reject(new Error("CDP WebSocket connect error"));
      });
    });
    return new MinimalCdpClient(ws);
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP call timeout: ${method}`));
      }, 20_000);
      this.#pending.set(id, {
        resolve: (v) => {
          clearTimeout(t);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJs<T = unknown>(expression: string): Promise<T> {
    const res = await this.send<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Browser JS exception: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "unknown"}`,
      );
    }
    return res.result?.value as T;
  }

  async waitFor<T>(fnExpr: string, timeoutMs = 20_000, diagnostic = fnExpr): Promise<T> {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      const val = await this.evalJs<T>(fnExpr);
      if (val) return val;
      await new Promise((r) => setTimeout(r, 80));
    }
    throw new Error(`Browser waitFor timed out (${timeoutMs}ms): ${diagnostic.slice(0, 120)}`);
  }

  close(): void {
    try {
      this.#ws.close();
    } catch {
      // ignore
    }
  }
}

export interface HeadlessBrowserHandle {
  exe: string;
  profileDir: string;
  debugPort: number;
  child: ChildProcessWithoutNullStreams;
  cdp: MinimalCdpClient;
  restart: (pin:string) => Promise<HeadlessBrowserHandle>;
  close: () => Promise<void>;
}

export async function waitForDevToolsTargets(
  profileDir: string,
  child: ChildProcessWithoutNullStreams,
  getStderr: () => string,
): Promise<{ pageWsUrl: string; debugPort: number }> {
  const started = performance.now();
  const timeoutMs = 30_000;
  const activePortFile = path.join(profileDir, "DevToolsActivePort");
  let exitObservedAt: number | undefined;
  let stage = "waiting for DevToolsActivePort";
  while (performance.now() - started < timeoutMs) {
    if (child.exitCode !== null || child.signalCode !== null) {
      exitObservedAt ??= performance.now();
      if (performance.now() - exitObservedAt > 1500) {
        throw new Error(`Browser exited early (${child.exitCode ?? child.signalCode}), ${stage}. stderr=${getStderr().slice(0, 400)}`);
      }
    }
    try {
      const [port, endpoint] = readFileSync(activePortFile, "utf8").split(/\r?\n/);
      const debugPort = Number(port);
      if (endpoint?.startsWith("/devtools/browser/") && Number.isInteger(debugPort) && debugPort > 0 && debugPort <= 65535) {
        stage = "waiting for CDP HTTP";
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, {
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) {
          stage = "waiting for page target";
          const targets = await response.json() as Array<{ type: string; webSocketDebuggerUrl?: string }>;
          const pageWsUrl = targets.find(t => t.type === "page" && t.webSocketDebuggerUrl)?.webSocketDebuggerUrl;
          if (pageWsUrl) return { pageWsUrl, debugPort };
        }
      }
    } catch {
      // The port file and the HTTP listener can become ready at different times.
    }
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  throw new Error(`Browser CDP start timeout (${timeoutMs}ms, ${stage}). stderr=${getStderr().slice(0, 400)}`);
}

/**
 * Reliable Windows Edge/Chrome headless launcher:
 * - Always uses a fresh short ASCII temp user-data-dir under os.tmpdir() (avoids long paths / junctions).
 * - Chromium binds its own loopback port atomically and publishes it in the fresh profile.
 * - Retries across headless modes ("--headless=new", "--headless") if Edge exits early.
 * - Gracefully closes via CDP Browser.close, then taskkill /T /F, then retryable rmSync to avoid Windows EBUSY!
 */
export async function launchReliableHeadlessBrowser(desktopPin?:string): Promise<HeadlessBrowserHandle> {
  return startBrowser(desktopPin);
}

export function launchWindowBrowser() {
  return startBrowser(undefined,undefined,true);
}

// A caller cannot supply a profile path. Only the creating handle can
// transfer its synthetic profile to the next test process.
async function startBrowser(desktopPin?:string, retained?:string, windowed=false): Promise<HeadlessBrowserHandle> {
  const exe = findHeadlessBrowser();
  const modes = windowed ? ["--window-size=1280,900"] : retained ? ["--headless=new"] : ["--headless=new", "--headless"];
  let lastErr: Error | null = null;

  for (const headlessFlag of modes) {
    const profileDir = retained ?? mkdtempSync(path.join(os.tmpdir(), "agp-edge-"));
    const child = spawn(
      exe,
      [
        headlessFlag,
        "--disable-gpu",
        ...(desktopPin ? ["--ignore-certificate-errors-spki-list="+desktopPin,"--no-proxy-server"] : []),
        ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-networking",
        "--disable-extensions",
        "--disable-sync",
        "--disable-component-update",
        "--disable-features=msEdgeStartupBoost",
        ...(windowed ? [] : ["--remote-allow-origins=*"]),
        "--remote-debugging-port=0",
        `--user-data-dir=${profileDir}`,
        "--enable-logging=stderr",
        "--v=0",
        "about:blank",
      ],
      // Edge can report a focused page even when SW_HIDE hides the native window.
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: !windowed },
    );

    let stderr = "";
    child.stderr.on("data", (buf: Buffer) => {
      if (stderr.length < 4096) stderr += buf.toString("utf8");
    });

    try {
      const { pageWsUrl, debugPort } = await waitForDevToolsTargets(profileDir, child, () => stderr);
      const cdp = await MinimalCdpClient.connect(pageWsUrl);
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      assert.ok(cdp, "CDP connected");

      let closed=false;
      const shutdown=async () => {
        try {
          await Promise.race([
            cdp.send("Browser.close").catch(() => {}),
            new Promise((r) => setTimeout(r, 1500).unref()),
          ]);
        } catch {
          // ignore
        }
        cdp.close();
        if (child.exitCode === null && child.signalCode === null && child.pid) {
          await Promise.race([
            new Promise<void>((r) => child.once("exit", () => r())),
            new Promise<void>((r) => setTimeout(r, 1500).unref()),
          ]);
          if (child.exitCode === null && child.signalCode === null) {
            killProcessForce(child.pid, { tree: true });
            await Promise.race([
              new Promise<void>((r) => child.once("exit", () => r())),
              new Promise<void>((r) => setTimeout(r, 2000).unref()),
            ]);
          }
        }
      };
      return {
        exe, profileDir, debugPort, child, cdp,
        restart: async pin => {
          assert(!closed && desktopPin && pin);
          closed=true;
          try {
            await shutdown();
            assert(child.exitCode!==null || child.signalCode!==null);
            rmSync(path.join(profileDir,"DevToolsActivePort"),{force:true});
            return await startBrowser(pin,profileDir);
          } catch(error) {
            await rmDirWithRetry(profileDir);
            throw error;
          }
        },
        close: async () => {
          if (closed) return;
          closed=true;
          await shutdown();
          await rmDirWithRetry(profileDir);
        },
      };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        killProcessForce(child.pid, { tree: true });
      }
      await rmDirWithRetry(profileDir);
    }
  }

  throw lastErr ?? new Error("Failed to launch local headless browser");
}
