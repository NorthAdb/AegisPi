import { commandText, direct } from "./invocation.ts";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer, type Socket } from "node:net";
import { createInterface } from "node:readline";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { win, interpreter, environment, compileJob } from "./environment.ts";
import { sourceIdentifiers } from "./output.ts";
import { execute } from "./exec.ts";
import { groupEmpty, identity } from "./group.ts";

type Status = "denied" | "exited" | "timeout" | "cancelled" | "revoked" | "closed" | "unknown";
type Result = NonNullable<Awaited<ReturnType<typeof execute>>>;
type Request = {
  cwd: string; scratch: string; command: string; program?:string; argv?:string[]; timeoutMs: number;
  authorizeRelease?: () => boolean;
  signal: AbortSignal; shell?: string; diagnosticFile?: string; capture?: boolean;
};
type Receipt = {
  status: Status; cleanup: "verified" | "unknown" | "not_started";
  effects: "possible" | "none"; code?: number; output?: Result["output"];
};
type Control = {
  env: Record<string, string>; deadline: number; signal: AbortSignal;
  release(): boolean;
};

let cleanupUnverified = false;

// Internal only. No caller-supplied env, interpreter search, stdin or progress stream.
export async function foreground(request: Request): Promise<Receipt> {
  const { cwd, scratch, command, timeoutMs, signal } = request;
  const denied: Receipt = { status: "denied", cleanup: "not_started", effects: "none" };
  if (cleanupUnverified) return denied;
  const deadline = Date.now() + timeoutMs;
  try {
    if ((!win && process.platform !== "linux") || !Number.isInteger(timeoutMs) || timeoutMs < 1 ||
      timeoutMs > 120000 || !command.trim() || Buffer.byteLength(command) > 2048 ||
      (request.diagnosticFile !== undefined && !/^[\w.-]{1,64}$/.test(request.diagnosticFile)) ||
      /[\x00-\x1f\x7f]|password|secret|token|api[_-]?key|authorization|bearer|sk-/i.test(sourceIdentifiers(command)) ||
      (request.shell !== undefined && request.shell !== interpreter)) return denied;
    if (request.argv) {
      const name=request.program;
      if (!name || !request.argv.length) return denied;
      const input={command:name,args:request.argv.slice(1)};
      if (commandText(input)!==command || direct(input)?.argv[0]!==request.argv[0]) return denied;
    }
    for (const path of [cwd, scratch]) {
      if (realpathSync.native(path) !== path || !statSync(path).isDirectory()) return denied;
    }
    accessSync(interpreter, constants.X_OK);
  } catch { return denied; }

  const stop = new AbortController();
  const abort = () => stop.abort(signal.reason === "revoked" ? "revoked" :
    signal.reason === "closed" ? "closed" : "cancelled");
  if (signal.aborted) abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => stop.abort("timeout"), Math.max(0, deadline - Date.now()));
  let released = false;
  const control: Control = {
    env: environment(scratch), deadline, signal: stop.signal,
    release() {
      if (Date.now() >= deadline) stop.abort("timeout");
      if (cleanupUnverified || released || stop.signal.aborted) return false;
      try {
        if (request.authorizeRelease && !request.authorizeRelease()) return false;
      } catch { return false; }
      if (stop.signal.aborted || Date.now() >= deadline) return false;
      return released = true;
    },
  };
  let result: Result | undefined;
  let clean = false;
  try {
    if (stop.signal.aborted) return { ...denied, status: stop.signal.reason };
    ({ result, clean } = await (win ? windows : linux)({ cwd, command, argv:request.argv, diagnosticFile: request.diagnosticFile,capture:request.capture }, control));
  } catch {
    // Never return child error messages, raw diagnostics or paths.
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
  if (released && !clean) cleanupUnverified = true;
  const status = stop.signal.reason ?? (Date.now() >= deadline ? "timeout" :
    result && clean ? "exited" : released ? "unknown" : "denied");
  return { status, cleanup: clean ? "verified" : "unknown", effects: released ? "possible" : "none",
    ...(result && released ? { code: result.code } : {}),
    ...(status === "exited" ? { output: result?.output } : {}) };
}

type Payload = { cwd: string; command: string; argv?:string[]; diagnosticFile?: string; capture?: boolean };
type Outcome = { result?: Result; clean: boolean };

function windows(payload: Payload, control: Control): Promise<Outcome> {
  return new Promise(resolve => {
    const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'";
    const script = compileJob(join(import.meta.dirname, "Job.cs")) + "[ForegroundJob]::Run(" +
      [quote(process.execPath), quote(join(import.meta.dirname, "windows-worker.ts")),
        process.pid, control.deadline].join(",") + ")";
    const guard = spawn(interpreter, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      cwd: import.meta.dirname, env: control.env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
    });
    let result: Result | undefined;
    let clean = false;
    let fallback: NodeJS.Timeout | undefined;
    const stop = () => {
      guard.stdin.end();
      fallback ??= setTimeout(() => { guard.kill(); resolve({ clean: false }); }, 2500);
    };
    control.signal.addEventListener("abort", stop, { once: true });
    guard.stdin.on("error", stop);
    createInterface({ input: guard.stdout }).on("line", line => {
      if (/^ready \d+$/.test(line)) {
        if (control.release()) guard.stdin.write(Buffer.from(JSON.stringify(payload)).toString("base64") + "\n");
        else stop();
      } else if (line === "clean") clean = true;
      else {
        try { result = JSON.parse(Buffer.from(line,'base64').toString()); } catch { stop(); }
      }
    });
    guard.once("error", stop).once("close", code => {
      clearTimeout(fallback);
      control.signal.removeEventListener("abort", stop);
      resolve({ result, clean: clean && code === 0 });
    });
  });
}

async function linux(payload: Payload, control: Control): Promise<Outcome> {
  const name = "aegis-" + randomUUID();
  // Abstract socket names are visible in /proc. Bind both messages to this
  // invocation without placing the handshake values in argv or Bash's env.
  const hello = randomUUID();
  const grant = randomUUID();
  let socket: Socket | undefined;
  let leader: { pid: number; start: string } | undefined;
  let code: number | undefined;
  let stop!: () => void;
  const done = new Promise<void>(resolve => { stop = resolve; });
  const server = createServer(peer => {
    if (socket || control.signal.aborted) return peer.destroy();
    socket = peer;
    peer.on("error", stop).on("close", stop);
    peer.on("data", () => { if (peer.bytesRead > 512) peer.destroy(); });
    createInterface({ input: peer }).on("line", line => {
      try {
        const msg = JSON.parse(line);
        if (leader) {
          if (Number.isInteger(msg.code)) code = msg.code;
          return stop();
        }
        if (msg.hello !== hello || !Number.isSafeInteger(msg.pid) || msg.pid <= 1) return stop();
        const id = identity(msg.pid);
        if (!id || id.parent !== process.pid || id.session !== msg.pid || id.group !== msg.pid ||
          !id.start || id.start !== msg.start) return stop();
        leader = { pid: msg.pid, start: id.start };
        if (!control.release()) return stop();
        peer.write(JSON.stringify({ grant, shell: interpreter, command: payload.command, argv:payload.argv, deadline: control.deadline }) + "\n");
      } catch { stop(); }
    });
  });
  control.signal.addEventListener("abort", stop, { once: true });
  try {
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen("\0" + name, resolve));
    if (control.signal.aborted) return { clean: true };
    const execution = execute([process.execPath, join(import.meta.dirname, "linux-gate.ts"), name],
      payload.cwd, { ...control.env, AEGIS_HELLO: hello, AEGIS_GRANT: grant }, payload.diagnosticFile,payload.capture)
      .catch(() => undefined);
    void execution.then(stop);
    await done;
    server.close();
    socket?.destroy();
    if (!leader) return { clean: false };
    const { pid, start } = leader;
    const current = identity(pid);
    if (current && current.start !== start) return { clean: false };
    // A dead leader can leave its original session alive. Never signal a replacement.
    try { process.kill(-pid, "SIGKILL"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
    }
    const result = await Promise.race([execution, delay(1500, undefined, { ref: false })]);
    for (let i = 0; i < 50; i++) {
      if (groupEmpty(pid)) return { result: result && code !== undefined ? { ...result, code } : undefined, clean: true };
      await delay(20);
    }
    return { clean: false };
  } finally {
    if (server.listening) server.close();
    socket?.destroy();
    control.signal.removeEventListener("abort", stop);
  }
}
