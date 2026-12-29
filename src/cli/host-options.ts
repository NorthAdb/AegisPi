import path from "node:path";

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
  if (argv.some(arg => arg === "--import-v25-sha256" || arg.startsWith("--import-v25-sha256="))) {
    throw new Error("Legacy imports are unsupported. Choose a new empty directory.");
  }
  if (argv.some(arg => /^--(?:fault-|(?:pause-outbox|s6-observe-dir)(?:=|$))/.test(arg))) {
    throw new Error("Test instrumentation is unavailable in the application.");
  }
  const args = parseArgs(argv);
  if (env["AEGISPI_STAGE"] !== undefined || argv.some(arg => arg === "--stage" || arg.startsWith("--stage="))) {
    throw new Error("Remove --stage and AEGISPI_STAGE. Capabilities depend on configuration and grants.");
  }
  if (argv.some(arg => arg === "--ui-mode" || arg.startsWith("--ui-mode="))) {
    throw new Error("Remove --ui-mode. AegisPi now serves a single console.");
  }
  const webDistDir = args["web-dist"] ?? env["AEGISPI_WEB_DIST"] ?? path.resolve("web/dist");
  const mobileHttpsOrigin = args["mobile-https-origin"] ?? env["AEGISPI_MOBILE_HTTPS_ORIGIN"];
  const dataDir = path.resolve(args["data-dir"] ?? env["AEGISPI_DATA_DIR"] ?? (process.platform === "win32" && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "AegisPi") : "data"));
  const backupOperations = ["paired-backup", "verify-paired-backup", "restore-paired-backup"].filter((key) => args[key] !== undefined);
  const installation = ["initialize-only", "check-installation"].filter(key => args[key] !== undefined);
  if (installation.length && (!args["data-dir"] || args["data-dir"] === "true" ||
      installation.some(key => args[key] !== "true"))) throw new Error("Installation checks require an explicit directory.");
  if (backupOperations.length + installation.length > 1) {
    throw new Error("Choose a single paired backup operation.");
  }
  if (backupOperations.some((key) => !args[key] || args[key] === "true")) {
    throw new Error("A paired backup directory is required.");
  }
  return { args, webDistDir, mobileHttpsOrigin, dataDir };
}
