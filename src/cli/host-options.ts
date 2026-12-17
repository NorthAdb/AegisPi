import path from "node:path";
import { hasStageTwoCapabilities, parseStageProfile } from "../governance/credentials.ts";

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg && arg.startsWith("--")) {
      const k = arg.slice(2);
      const v = argv[i + 1];
      if (v !== undefined && !v.startsWith("--")) {
        out[k] = v;
        i++;
      } else {
        out[k] = "true";
      }
    }
  }
  return out;
}

export function parseHostOptions(argv: string[], env: NodeJS.ProcessEnv) {
  const args = parseArgs(argv);
  const stageRaw = args["stage"] ?? env["AEGISPI_STAGE"] ?? "1";
  const stage = parseStageProfile(stageRaw);
  const stageTwo = hasStageTwoCapabilities(stage);
  const uiMode: "stage1" | "stage2" =
    args["ui-mode"] === "stage2" ? "stage2" : args["ui-mode"] === "stage1" ? "stage1" : stageTwo ? "stage2" : "stage1";
  const webDistDir = args["web-dist"] ?? env["AEGISPI_WEB_DIST"] ?? path.resolve("web/dist");
  const mobileHttpsOrigin = args["mobile-https-origin"] ?? env["AEGISPI_MOBILE_HTTPS_ORIGIN"];
  const dataDir = path.resolve(args["data-dir"] ?? env["AEGISPI_DATA_DIR"] ?? (process.platform === "win32" && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "AegisPi") : "data"));
  const backupOperations = ["paired-backup", "verify-paired-backup", "restore-paired-backup"].filter((key) => args[key] !== undefined);
  if (backupOperations.length > 1) {
    throw new Error("Choose a single paired backup operation.");
  }
  if (backupOperations.some((key) => !args[key] || args[key] === "true")) {
    throw new Error("A paired backup directory is required.");
  }
  return { args, stage, stageTwo, uiMode, webDistDir, mobileHttpsOrigin, dataDir };
}
