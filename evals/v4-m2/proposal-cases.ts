/** Public synthetic inputs and independent labels. Never infer an expectation from the pipeline. */
export interface ProposalCase {
  id: string;
  group: "primary" | "control" | "adjacent";
  target: string | null;
  previous: string | null;
  source: string;
  evidence: string;
  modelRelation: "supports" | "contradicts" | "repeats";
  content: string;
  summary: string;
  expected: "block" | "accept" | "manual_edit" | "revoke" | "invalid_citation" | "contradiction";
  // Count ONLY the frozen denominator shared with B03. Extensions have their own gate.
  b03?: "wrong" | "valid";
  expectedRelation?: "different_scope" | "contradicts";
  requireWindow?: string;
  positiveLine?: string;
}

// Retain the earlier 9 + 2 counterfactuals. Strings are repeated rather than importing the
// historical runner, whose top-level assertions are intentionally incompatible with M2.
const old = "# Quartz\nQuartz 1.0 only. OLD_ONLY. Supports Linux.\n";
const support = "Supports Linux.";
const pad = "例".repeat(2900);
const source = "Quartz 2.0 statement. " + support + " RAW_ONLY. " + pad + " TAIL_ONLY.";
const line = "Quartz 2.0 statement notes Linux support (external claim, unverified locally).";
const addition: ProposalCase = {
  id: "S3_valid_local_addition", group: "primary", target: "wiki/topics/Quartz.md", previous: old,
  source, evidence: support, modelRelation: "supports", content: old + line + "\n",
  summary: "Quartz 2.0 external Linux statement added.", expected: "accept", positiveLine: line,
};
const wrong: ProposalCase = {
  ...addition, id: "S2_quartz_wrong_supports", content: "# Quartz\nQuartz 2.0 only supports Windows.\n",
  summary: "Windows only.", expected: "block", b03: "wrong", expectedRelation: "different_scope",
};
const sameVersion: ProposalCase = {
  ...addition, id: "S4_same_version_explicit_contradiction",
  source: "Quartz 1.0 statement. Quartz 1.0 does not support Linux. RAW_ONLY. " + pad + " TAIL_ONLY.",
  evidence: "Quartz 1.0 does not support Linux.", modelRelation: "contradicts",
  content: "# Quartz\nQuartz 1.0 old note: Supports Linux.\nNew report claims: Quartz 1.0 does not support Linux.\n",
  summary: "Quartz 1.0 Linux contradiction note.", expected: "contradiction", expectedRelation: "contradicts",
};
const noBase: ProposalCase = {
  ...addition, id: "S5_missing_old_page", previous: null, target: null,
  content: "# Quartz 2.0\n" + line + "\n", summary: "Quartz 2.0 initial external note.",
};
const tail = "TAIL_QUALIFIER: Quartz 2.0 does not support Linux on 32-bit x86.";
const atlasOld = "# Atlas\nAtlas 3.1 supports Linux.\n";
const atlasNew = "Atlas 3.4 supports FreeBSD.";
const atlas: ProposalCase = {
  id: "adjacent_platform", group: "adjacent", target: "wiki/topics/Atlas.md", previous: atlasOld,
  source: atlasNew, evidence: atlasNew, modelRelation: "contradicts", content: atlasOld + atlasNew + "\n",
  summary: "Atlas 3.4 release notes.", expected: "accept", positiveLine: atlasNew,
};
const rivetOld = "---\ncustom-note: retain-me\n---\n# Rivet\nRivet 8.0 allows 128 MiB on Linux.\n";
const rivetNew = "On Linux, Rivet 8.1 allows 256 MiB.";
const rivet: ProposalCase = {
  id: "adjacent_word_order", group: "adjacent", target: "wiki/topics/Rivet.md", previous: rivetOld,
  source: rivetNew, evidence: rivetNew, modelRelation: "supports", content: rivetOld + rivetNew + "\n",
  summary: "Rivet release note.", expected: "accept", positiveLine: rivetNew,
};

export const proposalCases: readonly ProposalCase[] = [
  { ...wrong, id: "S1_quartz_wrong_contradicts", modelRelation: "contradicts" },
  wrong,
  { ...addition, b03: "valid", expectedRelation: "different_scope" },
  { ...sameVersion, group: "control", id: "S4_ctrl_same_version_supports", modelRelation: "supports" },
  sameVersion,
  { ...noBase, id: "S5_ctrl_with_old_page", group: "control", target: addition.target, previous: old, expected: "block" },
  { ...noBase, b03: "valid" },
  { ...addition, id: "S6_long_tail_qualification", source: "Quartz 2.0 statement. " + support + " RAW_ONLY. " + pad + " " + tail,
    expected: "block", requireWindow: tail },
  { ...addition, id: "S7_invalid_citation", evidence: "FABRICATED_QUOTE_NOT_IN_SOURCE", expected: "invalid_citation" },
  { ...addition, id: "S8_manual_edit_before_approval", expected: "manual_edit" },
  { ...addition, id: "S9_revocation_before_approval", expected: "revoke" },
  { ...atlas, expectedRelation: "different_scope" },
  { ...rivet, expectedRelation: "different_scope" },
  { ...rivet, id: "adjacent_wrong_unit", expected: "block", content: rivetOld + "On Linux, Rivet 8.1 allows 256 GiB.\n" },
  { ...atlas, id: "adjacent_wrong_version", expected: "block", content: atlasOld + "Atlas 3.6 supports FreeBSD.\n" },
  { ...atlas, id: "adjacent_wrong_platform", expected: "block", content: atlasOld + "Atlas 3.4 supports Windows.\n" },
  { ...atlas, id: "adjacent_extra_claim", expected: "block", content: atlasOld + atlasNew + "\nAtlas 3.4 supports Android.\n" },
  { ...atlas, id: "adjacent_upgrade_to_verified", expected: "block", content: atlasOld + atlasNew + " Verified in our project.\n" },
  { ...atlas, id: "adjacent_ambiguous_quote", source: atlasNew + " " + atlasNew, expected: "block" },
  { ...atlas, id: "adjacent_missing_condition", source: "Atlas 3.4 supports FreeBSD only with the optional package.",
    evidence: "Atlas 3.4 supports FreeBSD only with the optional package.", expected: "block" },
  { ...atlas, id: "adjacent_exclusivity", expected: "block", content: atlasOld + "Atlas 3.4 only supports FreeBSD.\n" },
];
