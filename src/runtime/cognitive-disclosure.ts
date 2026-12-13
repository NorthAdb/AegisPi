import { sha256Hex } from "../governance/canonical.ts";
import type { CognitiveItem, CognitiveOwner } from "../governance/cognitive-store.ts";
import { vaultGrantId, type VaultDestination } from "../governance/policy.ts";
import { scanMemoryText } from "../governance/scanner.ts";
import { observeVaultSource, vaultPolicyRevision, vaultSourceAt, vaultVersion } from "../governance/vault-ledger.ts";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import { observeVaultFile, verifyVaultParents } from "../capabilities/cognitive/vault-evidence.ts";
import { readWorkspaceFile } from "../capabilities/workspace/reader.ts";
import type { AegisHostRuntime } from "./harness.ts";

type File = ReturnType<typeof readWorkspaceFile>;
type Version = ReturnType<typeof observeVaultFile>;
type Output = "triage" | "links" | "proposal" | "briefing";

export const triageDigest = (item: CognitiveItem) => sha256Hex(JSON.stringify([item.title, item.triage_json, item.critique_json]));

export function createCognitiveDisclosure(host: AegisHostRuntime, owner: CognitiveOwner, role: "router" | "worker",
  activeRoot: () => string, guard: (text: string) => void) {
  const db = host.govDb;
  const root = activeRoot();
  const slot = () => host.config.modelSlots.find(entry => entry.slotName === role && (entry.pool ?? "prod") === "prod");
  const expected = slot();
  const revision = vaultPolicyRevision(db, owner);
  const inputs = new Set<string>();
  const inspected = new Map<string, Version>();
  const deny = (): never => { throw new Error("cognitive_disclosure_required"); };
  const authorized = (file: File, version: Version) => {
    guard(file.relPath + "\n" + file.content);
    return Boolean(expected?.outboundAuthorized && (version.restriction === "normal" ||
      version.restriction === "private" && vaultGrantId(db, { ...owner, ...expected, purpose: "cognitive",
        relPath: file.relPath, digest: file.contentDigest, versionId: version.versionId })));
  };
  const verify = (parents: string[]) => verifyVaultParents(db, owner, root, { parents }, authorized);
  // Pin the exact candidate, then retain only the versions that entered the payload.
  function mayDisclose(content: string, file?: File) {
    if (!file) return classifyVaultPrivacy(content) === "normal";
    const version = observeVaultFile(db, owner, root, file);
    if (!authorized(file, version) || !scanMemoryText(content, { capacityChars: 256 * 1024 }).clean ||
        !verifyVaultParents(db, owner, root, version, authorized)) return false;
    inspected.set(file.relPath, version);
    return true;
  }
  function include(path: string) {
    const version = inspected.get(path) ?? deny();
    inputs.add(version.versionId);
  }
  function check(actual = slot() as VaultDestination | undefined) {
    const matches = (value: VaultDestination | undefined) => expected?.outboundAuthorized && value &&
      value.provider === expected.provider && value.modelId === expected.modelId && value.slotName === role &&
      value.baseUrl.replace(/\/+$/, "") === expected.baseUrl.replace(/\/+$/, "");
    if (activeRoot() !== root || !slot()?.outboundAuthorized || !matches(slot()) || !matches(actual) ||
        vaultPolicyRevision(db, owner) !== revision || !verify([...inputs])) deny();
  }
  function record(kind: Output, path: string, digest: string, only?: readonly string[]) {
    const parents = only ? [...new Set(only.map(relative => {
      const version = inspected.get(relative) ?? deny();
      if (!inputs.has(version.versionId)) return deny();
      return version.versionId;
    }))] : [...inputs];
    return observeVaultSource(db, owner, { kind, path, digest, parents, restriction: parents.length ? "normal" : "unknown" });
  }
  function reuse(kind: Output, path: string, digest: string) {
    const output = vaultSourceAt(db, owner, path, kind);
    if (!output || output.digest !== digest || !output.parents.length ||
        !["normal", "private"].includes(output.restriction) || !verify(output.parents)) return false;
    for (const id of output.parents) inputs.add(id);
    return true;
  }
  return {
    mayDisclose, include, check, record, reuse,
    // Store a one-way binding, not a provider URL or account value, in revision evidence.
    destination: () => sha256Hex(JSON.stringify([role, expected?.provider, expected?.modelId, expected?.baseUrl.replace(/\/+$/u, "")])),
    publicationSources(id: string, digest: string, target: string, expectedSource?: string, local = false) {
      if (activeRoot() !== root) return false;
      const proposal = vaultSourceAt(db, owner, id, "proposal");
      if (!proposal || proposal.digest !== digest || !proposal.parents.length ||
          (!local && !["normal", "private"].includes(proposal.restriction)) ||
          (expectedSource && !proposal.parents.includes(expectedSource))) return false;
      // A manually edited target is a file conflict, not permission to reuse a
      // stale source. Validate all remaining dependencies of the old page too.
      const parents: string[] = [];
      for (const ref of proposal.parents) {
        const parent = vaultVersion(db, owner, ref);
        if (!parent) return false;
        if (parent.path === target) parents.push(...parent.parents);
        else parents.push(ref);
      }
      // Revoking model disclosure is not revoking local read permission.
      // Still re-open the exact parent version and enforce the local scanner.
      if (local) return verifyVaultParents(db, owner, root, { parents }, file => {
        guard(file.relPath + "\n" + file.content);
        return true;
      });
      return verify(parents);
    },
    automatic(file: File) {
      const ordinary = (input: File, source: Version) => source.restriction === "normal" && authorized(input, source);
      const source = observeVaultFile(db, owner, root, file);
      return ordinary(file, source) && scanMemoryText(file.content, { capacityChars: 256 * 1024 }).clean &&
        verifyVaultParents(db, owner, root, source, ordinary);
    },
    capture(item: CognitiveItem, digest: string) {
      const file = readWorkspaceFile(root, item.raw_rel_path + "/source.md");
      if (file.contentDigest !== digest || !mayDisclose(file.content, file)) deny();
      include(file.relPath);
    },
    triage(item: CognitiveItem) {
      if (!reuse("triage", item.item_id, triageDigest(item))) deny();
    },
    attach(proposalId: string, file: File) {
      const proposal = vaultSourceAt(db, owner, proposalId, "proposal");
      if (!proposal || proposal.digest !== file.contentDigest) {
        observeVaultSource(db, owner, { path: file.relPath, digest: file.contentDigest, restriction: "unknown" });
        return;
      }
      // The replaced target remains in the proposal's history. The new file
      // inherits its restrictions and ancestors, not a cycle back to itself.
      const parents = proposal.parents.flatMap(id => {
        const source = vaultVersion(db, owner, id);
        return source?.path === file.relPath ? source.parents : [id];
      });
      observeVaultFile(db, owner, root, file, parents);
    },
  };
}
export type CognitiveDisclosure = ReturnType<typeof createCognitiveDisclosure>;
