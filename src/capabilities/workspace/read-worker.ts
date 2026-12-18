import { parentPort, workerData } from "node:worker_threads";
import { readWorkspaceFile, workspaceFileIdentity } from "./reader.ts";

parentPort?.on("message", (paths: string[]) => {
  parentPort!.postMessage(paths.map(path => {
    try {
      const file = readWorkspaceFile(workerData, path);
      return { file, identity: workspaceFileIdentity(file) };
    } catch { return null; }
  }));
});
