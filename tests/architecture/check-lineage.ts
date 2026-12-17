// Local negative controls: all synthesized objects and refs live in throw-away
// bare repositories. No remote, real branch, CI checkout or baseline is edited.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyM4Lineage } from "../follow/provenance.ts";

const signed = "fe8f8232d09785f55d68a9df51518ed5129d9c50";
const original = "1c6623cbf703653dd3463a0ac1ad6aed0aef475f";
const archive = "44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed";
const checkpoint = "211572d86107b68d1f7bf54b08cfc38752ee1a68";
const last = "4b0a782b03b11fa5771d9162a71eb86d24af3443";
const pr = "refs/pull/3/merge";
const refs = "refs/remotes/origin/codex/";
const archived = refs + "archive-v4-m3-m4-44d4c93f";
const base = refs + "v4", source = base + "-m3-m4";
const temp = mkdtempSync(join(tmpdir(), "m4-lineage-"));
const repo = join(temp, "fixture.git");
const rejects: string[] = [];
try {
  const run = (cwd: string, ...args: string[]) => execFileSync("git",
    ["--no-replace-objects", ...args], { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim();
  const git = (...args: string[]) => run(repo, ...args);
  const rev = (ref: string) => git("rev-parse", "--verify", ref);
  const head = run(process.cwd(), "rev-parse", "HEAD");
  // Real checkout must pass before any synthetic controls are considered.
  assert.equal(verifyM4Lineage(process.cwd(), head, head).mode, "archived-and-compact");
  run(temp, "clone", "-q", "--bare", "--shared", "--no-tags", process.cwd(), repo);
  const put = (ref: string, value: string) => git("update-ref", "--no-deref", ref, value);
  const commit = (tree: string, ...parents: string[]) => git("-c", "user.name=M4 fixture", "-c",
    "user.email=fixture@example.invalid", "commit-tree", tree, ...parents.flatMap(p => ["-p", p]), "-m", "isolated fixture");
  function refuse(label: string, test: () => unknown) {
    assert.throws(test, label);
    rejects.push(label);
  }
  const tree = rev(head + "^{tree}");
  const merge = commit(tree, signed, head);
  const check = (tip: string, ref?: string) => verifyM4Lineage(repo, tip, rev("HEAD"), ref);
  put("HEAD", archive);
  assert.equal(check(archive).mode, "original");
  put("HEAD", head);
  refuse("missing archive ref", () => check(head));
  put(archived, original);
  refuse("moved archive ref", () => check(head));
  put(archived, archive);
  assert.equal(check(head).mode, "archived-and-compact");
  const next = commit(tree, head);
  put("HEAD", next);
  assert.equal(check(next).mode, "archived-and-compact");
  refuse("checkout mismatch", () => verifyM4Lineage(repo, head, head));
  refuse("malformed SHA", () => check("HEAD"));
  const fake = commit(rev(original + "^{tree}"), rev(checkpoint + "^"));
  for (const [label, tip] of [
    ["same tree, fabricated checkpoint", commit(tree, fake)],
    ["checkpoint without registration chain", commit(tree, checkpoint)],
    ["unrelated history", commit(tree)],
  ] as const) {
    put("HEAD", tip);
    refuse(label, () => check(tip));
  }
  put("HEAD", archive);
  refuse("head not ancestor of checkout", () => check(head));
  put(base, signed); put(source, head); put("HEAD", merge);
  assert.equal(check(head, pr).mode, "archived-and-compact");
  refuse("bad pull ref", () => check(head, "refs/heads/codex/v4"));
  put(source, last === head ? checkpoint : last);
  refuse("source drift", () => check(head, pr));
  put(source, head); put(base, original);
  refuse("base drift", () => check(head, pr));
  put(base, signed);
  for (const [label, tip] of [
    ["reversed parents", commit(tree, head, signed)],
    ["different base", commit(tree, original, head)],
    ["different checkout tree", commit(rev(original + "^{tree}"), signed, head)],
    ["not a merge", head],
  ] as const) {
    put("HEAD", tip);
    refuse(label, () => check(head, pr));
  }
  for (const path of ["evals/research/acceptance-contract.json", "evals/follow/acceptance-contract.json",
    "docs/v4/evidence/M3/A16-independent-scope.json"]) {
    git("read-tree", tree);
    git("update-index", "--add", "--cacheinfo", "100644," + rev(head + ":tests/README.md") + "," + path);
    const tampered = commit(git("write-tree"), head);
    put("HEAD", tampered);
    refuse("changed " + path, () => check(tampered));
  }
  put("HEAD", head);
  const shallow = join(temp, "shallow.git");
  run(temp, "clone", "-q", "--bare", "--depth=1", "--no-tags", pathToFileURL(repo).href, shallow);
  assert.equal(run(shallow, "rev-parse", "--is-shallow-repository"), "true");
  refuse("shallow clone", () => verifyM4Lineage(shallow, head, head));
  console.log(JSON.stringify({ status: "PASS", head, original, checkpoint, positives: 5, rejected: rejects.length, rejects }));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
