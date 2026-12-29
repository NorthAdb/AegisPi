import { createHmac, timingSafeEqual } from "node:crypto";
import { lstatSync } from "node:fs";
import { createServer, type Server } from "node:net";

function listen(server: Server, open: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.once("listening", () => {
      server.off("error", reject);
      resolve();
    });
    open();
  });
}

export async function checkListenPort(host: string, port: number): Promise<void> {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid HTTP port.");
  if (port === 0) return;
  const probe = createServer();
  try {
    await listen(probe, () => probe.listen({ host, port, exclusive: true }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") throw new Error("HTTP port is already listening.");
    throw error;
  }
  await new Promise<void>((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()));
}

type ManagementAction = "status" | "stop" | readonly ["open", string, string];

export function unixManagementProof(token: string, socketPath: string, action: ManagementAction): string {
  return createHmac("sha256", token).update(JSON.stringify([socketPath, action])).digest("hex") + "\n";
}

export async function openUnixManagement(socketPath: string, token: string, shutdown: () => Promise<void>,
  consoleTarget: () => readonly [string, string] | undefined) {
  const statusProof = Buffer.from(unixManagementProof(token, socketPath, "status"));
  const stopProof = Buffer.from(unixManagementProof(token, socketPath, "stop"));
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(2000, () => socket.destroy());
    let received = Buffer.alloc(0);
    const read = (chunk: Buffer) => {
      if (received.length + chunk.length > stopProof.length) return socket.destroy();
      received = Buffer.concat([received, chunk]);
      if (received.length !== stopProof.length) return;
      socket.off("data", read);
      if (timingSafeEqual(received, statusProof)) return socket.end("running\n");
      if (!timingSafeEqual(received, stopProof)) {
        const target = consoleTarget();
        if (target && timingSafeEqual(received, Buffer.from(unixManagementProof(token, socketPath, ["open", ...target])))) {
          return socket.end("ready\n");
        }
        return socket.destroy();
      }
      socket.setTimeout(0);
      void shutdown().then(() => {
        socket.end("stopped\n", () => process.exit(0));
        setTimeout(() => process.exit(0), 1000).unref();
      }, () => {
        process.stderr.write("Could not close the host cleanly.\n");
        process.exit(1);
      });
    };
    socket.on("data", read);
  });
  // Bind synchronously under a restrictive mask so the socket starts out private.
  const started = listen(server, () => {
    const mask = process.umask(0o177);
    try { server.listen(socketPath); } finally { process.umask(mask); }
  });
  await started;
  try {
    const stat = lstatSync(socketPath);
    if (!stat.isSocket() || (stat.mode & 0o777) !== 0o600) throw new Error("Unsafe management socket.");
  } catch (error) {
    server.close();
    throw error;
  }
  server.unref();
  return server;
}
