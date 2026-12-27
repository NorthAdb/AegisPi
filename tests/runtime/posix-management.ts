import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, readdirSync, existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { unixManagementProof } from "../../src/runtime/local-management.ts";

async function verifyManagement() {
  const directory = mkdtempSync(path.join(tmpdir(), "aegis-uds-"));
  const dataDir = path.join(directory, "data");
  const socketPath = path.join(directory, "host.sock");
  const token = "local-management-test-fixture";
  let child: ChildProcess | undefined;
  function request(proof: string): Promise<string> {
    return new Promise((resolve, reject) => {
      let reply = "";
      const connection = connect(socketPath, () => connection.write(proof));
      connection.setTimeout(10_000, () => connection.destroy(new Error("Management timeout")));
      connection.on("data", (chunk) => { reply += chunk; });
      connection.on("error", reject);
      connection.on("end", () => resolve(reply));
    });
  }
  try {
    // Isolate the manager from the developer checkout and its optional .env.
    const manager = path.join(directory, "scripts", "manage-local.sh");
    mkdirSync(path.dirname(manager));
    copyFileSync("scripts/manage-local.sh", manager);
    const status = (node: string) => spawnSync("bash", [manager, "status"], {
      env: { PATH: "/usr/bin:/bin", AEGISPI_NODE_EXE: node, AEGISPI_DATA_DIR: dataDir, XDG_RUNTIME_DIR: directory },
      encoding: "utf8",
    });
    const wrong = status("/bin/false");
    assert.equal(wrong.status, 2);
    assert.match(wrong.stderr, /22\.23\.5/);
    const absent = status(process.execPath);
    assert.equal(absent.status, 1);
    assert.match(absent.stdout, /not reachable/);
    assert.equal(existsSync(dataDir), false);
    assert.deepEqual(readdirSync(directory), ["scripts"]);
    for (const action of ["stop", "SIGTERM", "SIGINT"] as const) {
      child = spawn(process.execPath, ["src/index.ts", "--port", "0", "--data-dir", dataDir,
        "--unix-management-socket", socketPath], {
        env: { ...process.env, AEGISPI_CONSOLE_TOKEN: token },
        stdio: ["ignore", "ignore", "inherit"],
      });
      const done = once(child, "exit");
      const deadline = Date.now() + 60_000;
      while (!existsSync(socketPath) && child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
        await setTimeout(100);
      }
      assert.ok(existsSync(socketPath), "Host did not create the management socket");
      assert.equal(statSync(socketPath).mode & 0o777, 0o600);
      assert.equal(await request(unixManagementProof("wrong-fixture-token", socketPath, "stop")), "");
      assert.equal(await request(unixManagementProof(token, socketPath, "status")), "running\n");
      if (action === "stop") {
        assert.equal(await request(unixManagementProof(token, socketPath, "stop")), "stopped\n");
      } else {
        assert.equal(child.kill(action), true);
      }
      const exited = await Promise.race([done, setTimeout(30_000, null, { ref: false })]);
      assert.deepEqual(exited, [0, null]);
      assert.equal(existsSync(socketPath), false);
      for (const database of ["pi-durable.sqlite", "aegis-gov.sqlite"]) {
        const wal = statSync(path.join(dataDir, database + "-wal"), { throwIfNoEntry: false });
        assert.equal(wal?.size ?? 0, 0, database + " WAL should be checkpointed");
      }
    }
    console.log("Private authenticated Unix socket, SIGTERM, SIGINT and both WAL checkpoints PASS");
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    rmSync(directory, { force: true, recursive: true });
  }
}

if (process.platform === "win32") console.log("POSIX management probe applies to Linux/POSIX.");
else await verifyManagement();
