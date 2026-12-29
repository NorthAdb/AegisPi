import { connect } from "node:net";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { identity } from "./group.ts";

// exec creates a new session. Remain its leader even after Bash exits.
// Socket EOF also fires on abrupt host death. Never kill an inherited group.
const id = identity(process.pid);
const { AEGIS_HELLO: hello, AEGIS_GRANT: grant } = process.env;
delete process.env.AEGIS_HELLO;
delete process.env.AEGIS_GRANT;
if (!hello || !grant) process.exit(1);
if (!id || id.group !== process.pid || id.session !== process.pid) process.exit(1);
const stop = () => process.kill(-process.pid, "SIGKILL");
const socket = connect("\0" + process.argv[2]);
socket.on("error", stop).on("close", stop).on("end", stop);
const admission = setTimeout(stop, 5000);
socket.write(JSON.stringify({ pid: process.pid, hello, start: id.start }) + "\n");
createInterface({ input: socket }).once("line", line => {
  const { shell, command, argv, deadline, grant: received } = JSON.parse(line);
  if (received !== grant) return stop();
  const remaining = deadline - Date.now();
  if (remaining <= 0 || socket.destroyed) return stop();
  clearTimeout(admission);
  setTimeout(stop, remaining + 500);
  const shellProcess = spawn(argv ? argv[0] : shell, argv ? argv.slice(1) : ["--noprofile", "--norc", "-c", command], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  shellProcess.on("error", stop).once("exit", code => {
    socket.write(JSON.stringify({ code }) + "\n");
  });
});
