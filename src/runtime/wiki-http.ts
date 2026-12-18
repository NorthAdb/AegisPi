import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { createWikiIndex } from "../capabilities/cognitive/wiki-index.ts";
import { vaultPolicyRevision, type VaultOwner } from "../governance/vault-ledger.ts";

type Index = ReturnType<typeof createWikiIndex>;
type Locator = Parameters<Index["locate"]>[0];
type Window = Exclude<ReturnType<Index["locate"]>, string>;
type ManualWiki = {
  owner: VaultOwner;
  searchManual: Index["searchManual"];
  locate: Index["locate"];
};
type Entry = { session: string; policy: string; expires: number; locator: Locator };

const maxRefs = 1024;
const ttlMs = 15 * 60 * 1000;

function windowFields({ basis, span, coverage, text, headingPath }: Window) {
  return { basis, span, coverage, text, headingPath };
}

// One map per web server. vaultPolicyRevision includes principal, scope, Vault
// and the host's revision nonce. Keep only the fields needed for re-reading.
export function createWikiHttp(db: DatabaseSync, now: () => number) {
  const refs = new Map<string, Entry>();
  return {
    clear() { refs.clear(); },
    logout(session: string) {
      for (const [ref, entry] of refs) if (entry.session === session) refs.delete(ref);
    },
    async search(service: ManualWiki, session: string, query: string, limit: number, validate: () => void) {
      const policy = vaultPolicyRevision(db, service.owner);
      function check() {
        validate();
        if (policy !== vaultPolicyRevision(db, service.owner)) throw new Error("wiki_access_changed");
      }
      const { hits, indexVersion, coverage } = await service.searchManual(query, limit, check);
      check();
      const expires = now() + ttlMs;
      return { ok: true, indexVersion, coverage, hits: hits.map(hit => {
        const { path, sourceId, versionId, digest, basis, span, anchorByte, coverage } = hit;
        const ref = randomBytes(32).toString("base64url");
        if (refs.size >= maxRefs) refs.delete(refs.keys().next().value!);
        refs.set(ref, { session, policy, expires, locator: {
          path, sourceId, versionId, digest, basis, span, anchorByte, coverage,
        } });
        return { ref, path, startLine: hit.startLine, title: hit.title, ...windowFields(hit) };
      }) };
    },
    locate(service: ManualWiki, session: string, ref: string) {
      const entry = refs.get(ref);
      if (!entry || entry.session !== session) return "not_found";
      const valid = () => entry.expires > now() && entry.policy === vaultPolicyRevision(db, service.owner);
      const result = valid() ? service.locate(entry.locator) : "not_found";
      if (typeof result === "string" || !valid()) {
        refs.delete(ref);
        return result === "version_changed" && valid() ? result : "not_found";
      }
      return { ok: true, ...windowFields(result) };
    },
  };
}
