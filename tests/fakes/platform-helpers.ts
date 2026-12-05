import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import path from "node:path";

const windows = process.platform === "win32";

export function windowsPowerShellExe(): string {
  return path.join(process.env.SystemRoot ?? "C:/Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

export function killProcessForce(pid: number, options?: { tree?: boolean }): { status: number | null; stderr: string } {
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error("Invalid process ID");
  if (windows) {
    const exe = path.join(process.env.SystemRoot ?? "C:/Windows", "System32", "taskkill.exe");
    const run = spawnSync(exe, ["/PID", String(pid), "/F", ...(options?.tree ? ["/T"] : [])], {
      encoding: "utf8", timeout: 10_000, windowsHide: true,
    });
    return { status: run.status, stderr: run.stderr ?? run.error?.message ?? "" };
  }
  try {
    process.kill(pid, "SIGKILL");
    return { status: 0, stderr: "" };
  } catch (error) {
    return { status: 1, stderr: (error as NodeJS.ErrnoException).code ?? "kill_failed" };
  }
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, windows ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findOnPath(names: string[]): string | undefined {
  return (process.env.PATH ?? "").split(path.delimiter)
    .filter(Boolean).flatMap((directory) => names.map((name) => path.join(directory, name)))
    .find(isExecutable);
}

export function findHeadlessBrowser(): string {
  const override = process.env.AEGISPI_BROWSER_EXE;
  if (override) {
    if (!isExecutable(override)) throw new Error("AEGISPI_BROWSER_EXE is not executable");
    return path.resolve(override);
  }
  const candidates = windows ? [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter((root): root is string => Boolean(root))
    .flatMap((root) => [path.join(root, "Microsoft/Edge/Application/msedge.exe"), path.join(root, "Google/Chrome/Application/chrome.exe")]) : [];
  const browser = candidates.find(isExecutable) ?? findOnPath(windows ? ["msedge.exe", "chrome.exe"] :
    ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]);
  if (!browser) throw new Error("No Chromium browser found for browser E2E");
  return browser;
}

export function resolveNpmCli(nodeExe: string): string | undefined {
  const nodeDir = path.dirname(realpathSync(nodeExe));
  const candidates = [
    path.join(nodeDir, "node_modules/npm/bin/npm-cli.js"),
    path.join(nodeDir, "../lib/node_modules/npm/bin/npm-cli.js"),
  ];
  const pathNpm = findOnPath(windows ? ["npm.cmd"] : ["npm"]);
  if (pathNpm) {
    if (windows) candidates.push(path.join(path.dirname(pathNpm), "node_modules/npm/bin/npm-cli.js"));
    else candidates.push(realpathSync(pathNpm));
  }
  return candidates.find((file) => file.endsWith(".js") && existsSync(file));
}
