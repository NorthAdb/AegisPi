import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createVaultWriter, ensureVaultStructure } from "../../src/capabilities/cognitive/vault-writer.ts";
import { createWikiStore } from "../../src/capabilities/cognitive/wiki-store.ts";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { classifyVaultPrivacy } from "../../src/governance/vault-privacy.ts";
import { B02_CORPUS_PAGES } from "./bilingual-fixtures.ts";

export function openFixture(directory: string) {
  const root = path.join(directory, "Vault");
  const dataDir = path.join(directory, "data");
  mkdirSync(root, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  ensureVaultStructure(root, dataDir);
  for (const page of B02_CORPUS_PAGES) writeFileSync(path.join(root, page.relPath), page.content);
  const owner = { principalId: "owner", scopeId: "scope:default", vaultBinding: "b02-v3-baseline" };
  const dbPath = path.join(dataDir, "aegis-gov.sqlite");
  const { db } = openGovernanceDb(dbPath);
  const writer = createVaultWriter({ dataDir, activeRoot: () => root, auditDenial() {} });
  const wiki = createWikiStore({ db, owner, root, writer, guard() {},
    mayDisclose: text => classifyVaultPrivacy(text) === "normal" });
  return { db, wiki, root, owner, dbPath };
}

export function fixture(directory: string) {
  const setup = openFixture(directory);
  setup.wiki.reconcile();
  return setup;
}
