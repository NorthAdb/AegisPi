// A compact PR does not inherit M3's commit ID. Require both real histories;
// equal file contents alone, a branch name or an environment flag never suffice.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const signed = "fe8f8232d09785f55d68a9df51518ed5129d9c50";
const registered = "e59df086fc55bb8245534d21f7b88b6c27e06ed7";
const original = "1c6623cbf703653dd3463a0ac1ad6aed0aef475f";
const reviewedTree = "fc13eca6945ec789b67c5b3330e088cd6cb0a194";
const audited = "d6093276985b527ceafb483d415f30c9ce16ee36";
const decided = "e04c1c9c5c68ad38ec50216257be35290ea87500";
const frozen = "dd5d66344349bd084b302ceef85ef77be0e1d51e";
const archive = "44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed";
const archiveRef = "refs/remotes/origin/codex/archive-v4-m3-m4-44d4c93f";
const checkpoint = "211572d86107b68d1f7bf54b08cfc38752ee1a68";
const decision = "900bba0e5dd9237d0618a375b50261c821b9531a";
const registration = "411aa6c3c16db567dae34c6db4cbf8de2329ffc2";
const implementation = "c360450ec32f3109f31a25fbab1f83b8c71742a0";
const cleanup = "a8f3d3b74462f7516e8fcfc3f57e6bf5b5b709ae";
const evidence = "4b0a782b03b11fa5771d9162a71eb86d24af3443";
const h = "evals/follow/acceptance-contract.json";
const inputs = [
  ["evals/research/acceptance-contract.json", "488628147d3ac4fb697b79bc107f8250220f39cc"],
  ["docs/v4/evidence/M3/A16-independent-scope.json", "969d099480e2f7cd09f89d150732010150626adc"],
  [h, "306cb090655067f0a2d001e51372bafe8516beca"],
] as const;

export function verifyM4Lineage(cwd: string, head: string, tested: string, prRef?: string) {
  const git = (...args: string[]) => execFileSync("git", ["--no-replace-objects", ...args],
    { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const rev = (ref: string) => git("rev-parse", "--verify", ref);
  const parents = (ref: string) => git("show", "-s", "--format=%P", ref);
  const ancestor = (a: string, b: string) => git("merge-base", "--is-ancestor", a, b);
  assert.match(head, /^[a-f0-9]{40}$/);
  assert.match(tested, /^[a-f0-9]{40}$/);
  assert.equal(rev("HEAD"), tested);
  assert.equal(git("rev-parse", "--is-shallow-repository"), "false");
  ancestor(signed, head);
  ancestor(head, tested);
  if (prRef !== undefined) {
    assert.match(prRef, /^refs\/pull\/\d+\/merge$/);
    const pair = parents(tested).split(" ");
    assert.equal(pair.length, 2);
    assert.equal(pair[1], head);
    if (prRef === "refs/pull/3/merge") {
      assert.equal(pair[0], signed);
      assert.equal(rev("refs/remotes/origin/codex/v4"), signed);
      assert.equal(rev("refs/remotes/origin/codex/v4-m3-m4"), head);
      assert.equal(rev(tested + "^{tree}"), rev(head + "^{tree}"));
    }
  }
  const chain = new Set(git("rev-list", signed + ".." + head).split(/\s+/));
  if (!chain.has(checkpoint)) {
    ancestor(original, head);
    return { mode: "original", reviewed: original };
  }
  assert.equal(rev(archiveRef), archive);
  for (const id of [original, checkpoint]) assert.equal(rev(id + "^{tree}"), reviewedTree);
  const history = [signed, registered, original, audited, decided, frozen, archive];
  history.slice(1).forEach((id, i) => ancestor(history[i]!, id));
  const compact = [signed, registered, checkpoint, decision, registration, implementation, cleanup, evidence];
  compact.slice(1).forEach((id, i) => assert.equal(parents(id), compact[i]));
  ancestor(evidence, head);
  assert.equal(git("diff", "--name-only", decision, registration), "evals/v4-m4/acceptance-contract.json");
  for (const [path, blob] of inputs) {
    const registeredPath = path.replace("evals/research/", "evals/v4-m3/").replace("evals/follow/", "evals/v4-m4/");
    for (const id of [frozen, registration]) assert.equal(rev(id + ":" + registeredPath), blob);
    for (const id of [head, tested]) assert.equal(rev(id + ":" + path), blob);
  }
  assert.equal(rev(archive + ":docs/v4/evidence/M3/retest-49138849374.json"), "cc3598a989e11abe134bf759164edd8700821a97");
  assert.equal(rev(archive + ":docs/v4/evidence/M3/visual-1c6623cbf7.json"), "e64c5383f15e8af1df1b0f997ebe4ff6dbdb5d48");
  return { mode: "archived-and-compact", reviewed: original, archive, checkpoint, reviewedTree, registration };
}
