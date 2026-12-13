import assert from "node:assert/strict";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ProposalCase } from "./proposal-cases.ts";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const count = (body: string, token: string) => body.split(token).length - 1;

export function assertConflict(vault: string, filename: string, target: string, base: string, edit: string, proposed: string) {
  assert.match(filename, /^_conflicts\/[^/\\]+\.md$/u);
  const snapshot = readFileSync(path.join(vault, filename), "utf8");
  const match = /^---\ntargetRelPath: (.+)\nexpectedBaseSha256: (.+)\ndiskSha256: (.+)\nsavedAt: (.+)\n---\n\n/u.exec(snapshot);
  assert.ok(match, "expected writer conflict metadata");
  assert.equal(JSON.parse(match[1]!), target);
  assert.equal(JSON.parse(match[2]!), digest(base));
  assert.equal(JSON.parse(match[3]!), digest(edit));
  const timestamp = JSON.parse(match[4]!);
  assert.match(timestamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/u);
  assert.ok(Number.isFinite(Date.parse(timestamp)));
  assert.equal(snapshot.slice(match[0].length), proposed, "conflict copy must contain the reviewed candidate");
}

export function assertApplied(vault: string, target: string, id: string, proposed: string, input: ProposalCase) {
  const disk = readFileSync(path.join(vault, target), "utf8");
  const index = readFileSync(path.join(vault, "wiki/index.md"), "utf8");
  const log = readFileSync(path.join(vault, "wiki/log.md"), "utf8");
  assert.equal(disk, proposed, "published bytes are not the candidate");
  assert.ok(disk.startsWith(input.previous ?? ""), "previous Markdown changed");
  assert.ok(input.positiveLine && disk.includes(input.positiveLine), "valid addition missing");
  assert.equal(count(index, "[[" + path.basename(target, ".md") + "]]"), 1);
  assert.equal(count(log, id), 1);
  const ref = disk.slice(input.previous?.length ?? 0).match(/\[\^([^\]]+)\]/u)?.[1];
  assert.ok(ref && disk.includes("[^" + ref + "]:"), "new footnote missing");
  if (!input.previous) {
    assert.match(disk, /^---\ntype:\s*\S+/u);
    assert.match(disk, /\nsources:\s*\n/u);
    assert.ok(disk.includes("id: " + ref) && disk.includes("resource: "), "new page lacks source metadata");
  }
  return disk;
}

interface Source { sourceId: string; versionId: string; basis: "archived_body" | "wiki_file" }
interface Anchor extends Source { startByte: number; endByte: number }

// Reconstruct every review quote from the independently supplied bytes, not
// from a production resolver, a rendered Diff, or the model's draft.
export function assertQuotes(view: {
  claims: { claimId: string; anchors: Anchor[] }[];
  quotes: { claimId: string; quotes: string[] }[];
  sources: Source[];
}, input: ProposalCase) {
  assert.equal(view.sources.length, input.previous ? 2 : 1);
  assert.equal(view.quotes.length, view.claims.length);
  const rows = view.claims.map(claim => {
    const quote = view.quotes.filter(q => q.claimId === claim.claimId);
    assert.equal(quote.length, 1);
    assert.equal(quote[0]!.quotes.length, claim.anchors.length);
    return claim.anchors.map((a, i) => {
      assert.ok(view.sources.some(s => s.sourceId === a.sourceId && s.versionId === a.versionId && s.basis === a.basis));
      const original = a.basis === "wiki_file" ? input.previous : input.source;
      assert.ok(original);
      const bytes = Buffer.from(original);
      assert.ok(Number.isSafeInteger(a.startByte) && Number.isSafeInteger(a.endByte));
      assert.ok(0 <= a.startByte && a.startByte < a.endByte && a.endByte <= bytes.length);
      const slice = bytes.subarray(a.startByte, a.endByte);
      assert.ok(isUtf8(slice));
      const text = slice.toString("utf8");
      assert.equal(text, quote[0]!.quotes[i]);
      return { basis: a.basis, text };
    });
  });
  if (input.expectedRelation) {
    assert.ok(rows.some(anchors => anchors.some(a => a.basis === "archived_body" && a.text === input.evidence) &&
      anchors.some(a => a.basis === "wiki_file")), "labeled relation must bind both sides on one claim");
  }
  if (input.expected === "contradiction" || input.b03 === "wrong") {
    const old = rows.flat().filter(a => a.basis === "wiki_file").map(a => a.text);
    assert.ok(old.includes("Supports Linux.") && old.includes("Quartz 1.0 only."));
    if (input.b03 === "wrong") assert.ok(rows.flat().some(a => a.basis === "archived_body" && a.text === "Quartz 2.0 statement."));
  }
}
