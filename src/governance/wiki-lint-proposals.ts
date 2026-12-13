import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "./canonical.ts";
import { createCognitiveStore, type CognitiveOwner, type WikiProposal } from "./cognitive-store.ts";
import { withImmediateTx } from "./db.ts";

type Input = Parameters<ReturnType<typeof createCognitiveStore>["putProposal"]>[1];

// v19's physical origin key is unique even for a SUPERSEDED row. Keep
// that row and all historical IDs intact. An explicit supersession has one
// deterministic successor; ordinary rescans and decided rows do not.
export function putLintFinding(db: DatabaseSync, owner: CognitiveOwner, input: Input,
  current: (row: WikiProposal) => boolean, bind: (row: WikiProposal) => void) {
  if (input.origin_kind !== "lint") throw new Error("wiki_review_required");
  return withImmediateTx(db, () => {
    const store = createCognitiveStore(db);
    const lookup = db.prepare(`SELECT * FROM wiki_proposals WHERE principal_id=? AND scope_id=? AND vault_binding=?
      AND origin_kind='lint' AND origin_id=? AND target_rel_path=?`);
    let key = input.origin_id;
    while (true) {
      const prior = lookup.get(owner.principalId, owner.scopeId, owner.vaultBinding, key,
        input.target_rel_path) as WikiProposal | undefined;
      if (!prior) break;
      if (prior.status === "PENDING") {
        if (current(prior)) return null;
        if (!store.decideProposal(owner, prior.proposal_id, "SUPERSEDED")) throw new Error("wiki_revision_stale");
      } else if (prior.status !== "SUPERSEDED") return null;
      key = sha256Hex(canonicalJson(["wiki-lint:successor", input.origin_id, prior.proposal_id]));
    }
    const created = store.putProposal(owner, { ...input, origin_id: key });
    if (!created) throw new Error("wiki_revision_stale");
    bind(created);
    if (!current(created)) throw new Error("wiki_revision_stale");
    return created;
  });
}
