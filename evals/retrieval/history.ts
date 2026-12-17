import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { live } from "./fixture.ts";

export const history = {
  v3: "c8c26684e178a10e90abd453521ff57b58657f19",
  k01: "654e27e55a350e429e72f2e07c79e98ad4268d46",
  k02: "61854d093adb51da09ca7b8365389bf32c01f258",
  k03: "9515e68890c89491929a61d00d353baf8d0ae0b6",
  k04: "d75775a77feec4c1c76dc724fe46a1e464c4da53",
} as const;

export function verifyInputs() {
  for (const [name, current] of [["b02-bilingual-fixtures.ts", "bilingual-fixtures.ts"], ["b02-v3-baseline.json", "frozen-results.json"]] as const) {
    const file = "evals/v4-m0/" + name;
    const pinned = execFileSync("git", ["show", history.v3 + ":" + file], { encoding: "utf8", windowsHide: true });
    assert.equal(readFileSync("evals/retrieval/" + current, "utf8").replaceAll("\r\n", "\n"), pinned.replaceAll("\r\n", "\n"), file);
  }
}

// Export only pinned source trees to scratch. No checkout, copied DB or live Vault.
export async function replayEngine(directory: string, revision: typeof history[keyof typeof history]): Promise<typeof live> {
  mkdirSync(directory, { recursive: true });
  const input = execFileSync("git", ["archive", "--format=tar", revision, "src/governance", "src/capabilities", "package.json"],
    { windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-", "-C", directory], { input, windowsHide: true });
  const load = (file: string) => import(pathToFileURL(path.join(directory, "src", file)).href);
  const { createVaultWriter, ensureVaultStructure } = await load("capabilities/cognitive/vault-writer.ts");
  const { openGovernanceDb } = await load("governance/db.ts");
  const { createWikiStore } = await load("capabilities/cognitive/wiki-store.ts");
  return { createVaultWriter, ensureVaultStructure, openGovernanceDb, createWikiStore };
}
