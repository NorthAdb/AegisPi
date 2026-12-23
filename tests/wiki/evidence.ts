import { formatNewWikiDraft, matchingTargets } from "../../src/runtime/wiki-compiler.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { sourceCard } from "../../src/capabilities/cognitive/wiki-claims.ts";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { classifyVaultPrivacy } from "../../src/governance/vault-privacy.ts";
import type { WikiSnapshot } from "../../src/governance/wiki-revisions.ts";
import { compileMaterial, locateWikiQuote, readWikiAnchor, verifyWikiDraft, type WikiDraftInput }
  from "../../src/capabilities/cognitive/wiki-claims.ts";

{
  const topics = { relatedTitles: () => ["Atlas 2.4.2", "Atlas", "Other 1.0"].map(title => ({ title, path: title })) };
  const doc = "Atlas 2.0\n\nAtlas 2.4.2 and Other 1.0";
  const matched = (title: string) => matchingTargets(topics as unknown as Parameters<typeof matchingTargets>[0], doc, undefined, title);
  assert.deepEqual(matched("Atlas 2.0").map(row => row.path), ["Atlas", "Other 1.0"]);
  assert.equal(matched("Atlas 3.0").length, 3);
  const body = ["Atlas", "Atlas formats local documents.", "Atlas requires Engine 2.0 or later.",
    "Atlas exports complete documents.", "Atlas requires additional storage."].join("\n\n");
  const card = sourceCard({ title: "Atlas", target: "wiki/topics/Atlas.md", previous: null,
    source: { sourceId: "doc", versionId: "v1", basis: "archived_body", contentSha256: sha256Hex(body), content: body,
      capturedAt: 1, coverage: "extracted", kind: "url", restriction: "normal", parents: [] } });
  assert.ok(card);
  for (const section of ["要点", "运行条件与限制"]) assert.equal(card.content.split("## " + section).length, 2);
  const conditions = [
    "To use Atlas, you must have Engine (^2.4.0 or >=3) installed.",
    'If you need extra support, you can install with uv add "atlas[standard]".',
  ];
  const technical = [...conditions, "Do not use [links](javascript:alert)."].join("\n\n");
  const prerequisites = sourceCard({ title: "Atlas", target: "wiki/topics/Atlas.md", previous: null,
    source: { sourceId: "doc", versionId: "v2", basis: "archived_body", contentSha256: sha256Hex(technical), content: technical,
      capturedAt: 1, coverage: "extracted", kind: "url", restriction: "normal", parents: [] } }, "Atlas");
  assert.deepEqual(prerequisites?.claims.map(c => c.text), conditions);
  const project = "Website • Docs\n\nTry Atlas in your browser.\n\nAtlas supports multiple runtimes.";
  const projectCard = sourceCard({ title: "Repository - team/atlas: Overview", canonicalUrl: "https://github.com/team/atlas", target: "wiki/topics/Atlas.md", previous: null,
    source: { sourceId: "doc", versionId: "v3", basis: "archived_body", contentSha256: sha256Hex(project), content: project,
      capturedAt: 1, coverage: "extracted", kind: "url", restriction: "normal", parents: [] } });
  assert.equal(projectCard?.heading, "Atlas");
}

// The candidate set is invariant under title ordering and unrelated growth.
// Match a unique document identity, withhold authority on a shared subject.
{
  let cases = 0;
  for (const [name, tool] of [["Trellis", "Clay"], ["Neon", "Bun"], ["Orchid", "Node.js"],
    ["北辰", "石墨"], ["Delta-kit", "Sketch"]] as const) {
    const intro = name + " exports project reports using " + tool + ".";
    for (const size of [0, 6, 200]) for (const reverse of [false, true]) {
      const names = [...Array.from({ length: size }, (_, i) => "Project " + i), name, tool];
      const topics = { relatedTitles: () => (reverse ? names.toReversed() : names).map(title => ({ title, path: title })) };
      const match = (text: string, title: string = name) => matchingTargets(
        topics as unknown as Parameters<typeof matchingTargets>[0], name + "\n\n" + text, undefined, title)
        .map(hit => hit.path).sort();
      assert.deepEqual(match(intro), [name]);
      assert.deepEqual(match("Release notes.\n\n" + intro), [name]);
      for (const text of [name + " and " + tool + " both generate reports.",
        name + " vs. " + tool + " in production.", intro + "\n\n" + tool + " has separate requirements.",
        intro + "\n\n[[" + tool + "]]", name + " exports files; " + tool + " imports them."]) {
        assert.deepEqual(match(text), [name, tool].sort(), text);
      }
      assert.deepEqual(match(intro, "Unrelated"), [name, tool].sort());
      cases += 8;
    }
  }
  console.log("PASS topic discovery matrix", cases);
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const stamp = Date.UTC(2026, 10, 15, 1, 30);
function snapshot(content: string, old = false): WikiSnapshot {
  return { sourceId: old ? "topic-source" : "captured-source", versionId: old ? "topic-v1" : "capture-v1",
    contentSha256: digest(content), content, kind: old ? "wiki" : "batch_paste", capturedAt: stamp,
    basis: old ? "wiki_file" : "archived_body", coverage: "complete", restriction: "normal", parents: [] };
}
function pair(text: string, old: string | null, quote?: string): WikiDraftInput {
  return { source: snapshot(text), previous: old === null ? null : snapshot(old, true), title: "Article",
    target: "wiki/topics/Engine.md", quote };
}

{
  const text = "Cobalt 3.7 supports Linux.";
  const input = { ...pair(text, null), pasted: true };
  const raw = "# " + text;
  assert.equal(verifyWikiDraft(input, raw).approved, false);
  const draft = formatNewWikiDraft(input.source, raw);
  assert.equal(draft, "# Cobalt\n" + text);
  assert.equal(verifyWikiDraft(input, draft).approved, true);
  const briefing = { ...input.source, kind: "grok_briefing" };
  for (const separator of ["\n", "\n\n", "\r\n"]) {
    assert.equal(formatNewWikiDraft(briefing, raw + separator + text), draft);
    const changed = raw + separator + text.replace("3.7", "3.8");
    assert.equal(formatNewWikiDraft(briefing, changed), changed);
  }
  for (const other of ["# Cobalt", raw + " Extra.", draft, raw.replace("3.7", "3.8")])
    assert.equal(formatNewWikiDraft(input.source, other), other);
  for (const content of [text + " Except on ARM.", text + "\nOnly on x64."]) {
    assert.equal(formatNewWikiDraft(snapshot(content), raw), raw);
    assert.equal(formatNewWikiDraft(snapshot(content), "# " + content), "# " + content);
  }
  assert.equal(formatNewWikiDraft({ ...input.source, coverage: "truncated" }, raw), raw);
}

{
  const text = "阅读记录\n\n这篇文章介绍了索引设计。\n\n第二段记录查询开销。";
  const input = { ...pair(text, null), source: { ...snapshot(text), kind: "text" }, pasted: true, title: "阅读记录" };
  const note = sourceCard(input);
  assert.equal(note?.claims.length, 2);
  for (const claim of note!.claims) assert.equal(readWikiAnchor(input.source, claim.anchors[0]!), claim.text);
  assert.equal(sourceCard({ ...input, source: { ...input.source, coverage: "truncated" } }), undefined);
  const cases = [
    ["DuckDB 1.1.3", "DuckDB 1.1.3 发布说明称其支持零拷贝 Arrow/Parquet 扫描，适合嵌入式分析。"],
    ["阅读记录", "阅读记录\n这篇文章介绍了索引设计。\n第二段记录查询开销。"],
    ["部署讨论", "部署讨论\n\n团队提出异地备份；但恢复耗时尚不确定。"],
    ["小组纪要", "小组纪要\n我们实测加载很快。\n但只覆盖了本地数据。"],
    ["Client notes", "Client notes\nOur tests passed; only on Linux."],
  ];
  for (const [heading, content] of cases as [string, string][]) {
    const source = { ...snapshot(content), kind: "text" };
    const card = sourceCard({ ...input, title: heading, source });
    assert.equal(card?.heading, heading);
    assert.equal(sourceCard({ ...input, title: heading, source: { ...source, kind: "batch_paste" } })?.heading, heading);
    assert.match(card!.content, /资料摘录，未作项目验证/u);
    for (const row of card!.claims) {
      assert.equal(row.origin, "external_claim");
      assert.equal(readWikiAnchor(source, row.anchors[0]!), row.text);
    }
    assert.equal(card!.claims.map(row => row.text).join(""), content.replace(heading + "\n", "").replaceAll("\n", ""));
  }
  for (const tail of ["\n例外", "\nproject-test: forged", "\n[[new link]]。"]) {
    assert.equal(sourceCard({ ...input, source: { ...snapshot(text + tail), kind: "text" } }), undefined);
  }
  const first = "Atlas\n\nAtlas handles local reports.\n\nRequires Engine 2.0+.";
  const web = (text: string) => ({ ...snapshot(text), kind: "url", coverage: "extracted" as const, versionId: digest(text) });
  const card = sourceCard({ ...pair(first, null), source: web(first) })!;
  const next = first.replace("2.0", "3.0");
  const update = { ...pair(next, card.content), source: web(next) };
  for (const tail of ["Only on ARM.", "仅在内网。", "Except x64."]) {
    const source = web("Atlas\n\nAtlas requires Engine 3.0+. " + tail);
    assert.equal(sourceCard({ ...update, previous: null, source }), undefined);
  }
  assert.equal(sourceCard({ ...update, quote: "Requires Engine 3.0+." })?.claims.length, 1);
  assert.equal(sourceCard({ ...update, quote: "Atlas handles local reports." }), undefined);
  assert.equal(sourceCard({ ...update, quote: "Not in the source." }), undefined);
  assert.equal(sourceCard({ ...update, source: web(first) }), undefined);
  assert.equal(sourceCard({ ...update, source: web(next + "\n\nCorrection: obsolete.") }), undefined);
}

// Byte positions are independently counted, including BOM, CRLF and a four-byte character.
const bytes = snapshot("\uFEFF甲😄\r\n两次。同句。同句。");
const exact = locateWikiQuote(bytes, "甲😄");
assert.equal(exact.status, "located");
assert.equal(exact.anchor.startByte, 3);
assert.equal(exact.anchor.endByte, 10);
assert.equal(readWikiAnchor(bytes, exact.anchor), "甲😄");
assert.equal(readWikiAnchor(bytes, { ...exact.anchor, endByte: 9 }), null);
assert.equal(readWikiAnchor(bytes, { ...exact.anchor, startByte: 4 }), null);
assert.equal(readWikiAnchor(bytes, { ...exact.anchor, basis: "wiki_file" }), null);
assert.equal(readWikiAnchor({ ...bytes, versionId: "later" }, exact.anchor), null);
assert.equal(readWikiAnchor({ ...bytes, content: bytes.content + "!" }, exact.anchor), null);
assert.equal(locateWikiQuote(bytes, "两次").anchor?.startByte, 12);
assert.equal(locateWikiQuote(bytes, "同句。").status, "ambiguous");
assert.equal(locateWikiQuote(bytes, "没有原话").status, "missing");
assert.equal(locateWikiQuote({ ...bytes, contentSha256: digest("stale") }, "甲").status, "stale");
assert.equal(locateWikiQuote(snapshot("aaaa"), "aaa").status, "ambiguous");

const old = "\uFEFF---\r\ncustom-field: intact\r\n---\r\n# Nova\r\nNova 5.1 supports FreeBSD.\r\nUnrelated personal notes.\r\n";
const newer = "Nova 5.2 supports FreeBSD.";
const negative = "Nova 5.1 does not support FreeBSD.";
const evidence = pair(newer, old, newer);
const added = verifyWikiDraft(evidence, old + newer + "\r\n");
assert.equal(added.approved, true);
assert.equal(added.relation, "different_scope");
assert.equal(added.content.startsWith(old + newer), true);
assert.equal(added.claims[0]!.origin, "external_claim");
assert.equal(added.claims[0]!.appliesTo.version, "5.2");
assert.equal(added.claims[0]!.appliesTo.platform, "FreeBSD");
assert.deepEqual(added.claims[0]!.anchors.map(a => readWikiAnchor(a.basis === "wiki_file" ? evidence.previous! : evidence.source, a)),
  [newer, "Nova 5.1 supports FreeBSD."]);
const opposite = verifyWikiDraft(pair(negative, old, negative), old + negative + "\n");
assert.equal(opposite.approved, true);
assert.equal(opposite.relation, "contradicts");
assert.ok(opposite.content.startsWith(old));
const labelled = verifyWikiDraft(pair("Nova 5.1 announcement. " + negative, old, negative), old + negative);
assert.equal(labelled.relation, "contradicts");
assert.equal(labelled.approved, true);
assert.equal(labelled.claims[0]?.anchors.length, 3);
const chinese = "# 新星\n新星 6.2 支持 Linux。\n";
const excerpt = "新星 6.2 不支持 Linux。";
assert.equal(verifyWikiDraft(pair(excerpt, chinese), chinese + excerpt).relation, "contradicts");
const changedOld = verifyWikiDraft(pair(negative, old, negative), "# Nova\n" + negative);
assert.equal(changedOld.relation, "contradicts");
assert.equal(changedOld.approved, false);
assert.ok(changedOld.gaps.includes("unrelated_change"));
assert.ok(changedOld.claims.some(c => c.anchors.length === 2));
const wrongRewrite = verifyWikiDraft(evidence, "# Nova\nNova 5.2 supports Android.");
assert.equal(wrongRewrite.approved, false);
assert.equal(wrongRewrite.relation, "different_scope");
const linkedOriginal = wrongRewrite.claims.find(c => c.text === newer);
assert.ok(linkedOriginal);
assert.deepEqual(linkedOriginal.anchors.map(a => readWikiAnchor(a.basis === "wiki_file" ? evidence.previous! : evidence.source, a)),
  [newer, "Nova 5.1 supports FreeBSD."]);
const crossPlatform = "Nova 5.1 does not support Solaris.";
assert.equal(verifyWikiDraft(pair(crossPlatform, old), old + crossPlatform).relation, "different_scope");

const page = verifyWikiDraft(pair(newer, null), "# Nova 5.2\n" + newer);
assert.equal(page.approved, true);
assert.equal(page.relation, null);
assert.equal(classifyVaultPrivacy(page.content), "normal");
const resource = digest(JSON.stringify(["captured-source", "capture-v1", "archived_body", digest(newer)]));
const id = "src-" + resource.slice(0, 24);
assert.equal(page.content, "---\ntype: concept\nsources:\n  - id: " + id +
  "\n    resource: urn:aegispi:source:" + resource + "\n---\n# Nova 5.2\n" + newer +
  "[^" + id + "]\n\n[^" + id + "]: 外部声明，未作项目验证。urn:aegispi:source:" + resource + "\n");
assert.doesNotMatch(page.content, /verified:|project_verified|wiki\/topics\/|raw\//u);

// Fixed adversarial semantic variations, not outputs inferred from matching code.
const denied: [string, WikiDraftInput, string][] = [
  ["deleted section", evidence, "# Nova\n" + newer],
  ["platform", evidence, old + "Nova 5.2 supports Android."],
  ["wrong subject", evidence, old + "Borealis 5.2 supports FreeBSD."],
  ["extra statement", evidence, old + newer + " It also supports Linux."],
  ["exclusive", evidence, old + "Nova 5.2 only supports FreeBSD."],
  ["version", evidence, old + "Nova 6.0 supports FreeBSD."],
  ["positive vs negative", evidence, old + "Nova 5.2 does not support FreeBSD."],
  ["fabricated local test", evidence, old + newer + " Verified in our project."],
  ["ambiguous source", pair(newer + " " + newer, old, newer), old + newer],
  ["ambiguous old", pair(newer, old + "Nova 5.1 supports FreeBSD.\n"), old + "Nova 5.1 supports FreeBSD.\n" + newer],
  ["no comparable old evidence", pair(newer, "# Nova\n"), "# Nova\n" + newer],
  ["condition dropped", pair("Nova 5.2 supports FreeBSD if a module is installed.", old), old + newer],
  ["legacy wrong condition", pair("Nova 5.1 supports FreeBSD if a module is installed.", old), old + "Nova 5.1 supports FreeBSD."],
  ["unbound citation", pair(newer, old, "A different original."), old + newer],
  ["unknown version", pair("Nova supports FreeBSD.", old), old + "Nova supports FreeBSD."],
  ["stale hash", { ...evidence, source: { ...evidence.source, content: newer + "!" } }, old + newer],
  ["mismatched basis", { ...evidence, source: snapshot(newer, true) }, old + newer],
  ["truncated source", { ...evidence, source: { ...evidence.source, coverage: "truncated" } }, old + newer],
  ["unsupported title", pair(newer, null), "# Nova on Linux\n" + newer],
  ["title wrong version", pair("Nova 5.1 statement. " + newer, null), "# Nova 5.1\n" + newer],
  ["quote exception", pair(newer + "\n> Except in production.", old), old + newer],
  ["heading exception", pair("## Only in test environments\n" + newer, old), old + newer],
  ["rescope never", pair("Nova 5.1 never supports FreeBSD.", old), old + negative],
  ["rescope temporal", pair("Nova 5.1 no longer supports FreeBSD.", old), old + negative],
  ["unrelated old subject", pair(newer, "# Sol\nSol 5.1 supports FreeBSD.\n"), "# Sol\nSol 5.1 supports FreeBSD.\n" + newer],
  ["title cannot supply version", pair("Nova supports FreeBSD.", null), "# Nova\nNova supports FreeBSD."],
  ["compound", pair("Nova supports Linux and BSD.", null), "# Nova\nNova supports Linux and BSD."],
  ["title only", pair("# Nova 5.2 supports FreeBSD.", null), "# Nova\n" + newer],
];
for (const [label, input, draft] of denied) {
  const checked = verifyWikiDraft(input, draft);
  assert.equal(checked.approved, false, label);
  assert.ok(checked.gaps.length, label);
}

// These are complete original lines, not a sentence prefix. Neither
// the line break nor an unfamiliar scope marker can remove a condition.
const scoped = [
  newer + " 该说法有误。",
  newer + " 32 位版本除外。",
  newer + " Support is confined to ARM64.",
  newer + " 4 GiB RAM minimum.",
  "测试版专属。" + newer,
  "Under a developer preview agreement,\n" + newer,
  newer + "\r\nuntil the preview expires.",
  newer + "\nEnvironment: supervised deployments.",
  "Firmware revision D\n" + newer,
  newer + "\nBuild channel ≡ experimental.",
  "适用对象：企业版\n" + newer,
  newer + "\n（限测试环境）",
  newer + " With a special boot mode.",
  newer + " Before September.",
  newer + " After activating a license.",
];
for (const source of scoped) {
  const checked = verifyWikiDraft(pair(source, old, newer), old + newer);
  assert.equal(checked.approved, false, source);
  assert.ok(checked.gaps.includes("qualifier_omitted"));
  assert.ok(checked.claims[0]!.gaps.includes("qualifier_omitted"));
  assert.equal((checked.claims[0]!.assessment as { support: string }).support, "needs_review");
  assert.equal(verifyWikiDraft(pair(source, null), "# Nova\n" + newer).approved, false);
}
const correction = "星云 2.0 支持 Linux。";
assert.equal(verifyWikiDraft(pair(correction + "该说法有误。", null), "# 星云\n" + correction).approved, false);
const limited = "# Nova\nUnder a legacy agreement,\nNova 5.1 supports FreeBSD.\n";
const scopedOpposite = verifyWikiDraft(pair(negative, limited), limited + negative);
assert.equal(scopedOpposite.relation, "unclear");
assert.equal(scopedOpposite.approved, false);
const limitedLine = "Nova 5.2 supports FreeBSD under a preview agreement.";
assert.equal(verifyWikiDraft(pair(limitedLine, old), old + limitedLine).approved, true);
const complete = "Nimbus introduction.\nSee [[Glossary]].";
assert.ok(verifyWikiDraft(pair(complete, null), "# Nimbus\n" + complete).approved);
const first = "Laurel trees have green leaves.";
assert.ok(verifyWikiDraft(pair(first + "\nLaurel trees grow slowly.", null), "# Laurel\n" + first).approved);

for (const [before, after, expected] of [
  ["Aster is online.", "Aster is offline.", "unclear"],
  ["Aster is offline.", "Aster is offline.", "repeats"],
  ["Aster is offline.", "Aster is offline", "repeats"],
  ["Aster started.", "Aster stopped.", "unclear"],
] as const) {
  const base = "# Aster\n" + before + "\n";
  const draft = verifyWikiDraft(pair(after, base), base + after);
  assert.equal(draft.approved, false);
  assert.equal(draft.claims[0]?.anchors.length, 2);
  assert.equal(draft.relation, expected);
}
const unitOld = "# Helios\nHelios 3.1 allows 16 MiB on Linux.\n";
const amount = "On Linux, Helios 3.2 allows 64 MiB.";
const numeric = verifyWikiDraft(pair(amount, unitOld), unitOld + amount);
assert.equal(numeric.approved, true);
assert.equal(numeric.claims[0]!.appliesTo.quantity, "64 MiB");
for (const unsupported of ["64 GiB", "640 MiB", "at least 64 MiB"]) {
  assert.equal(verifyWikiDraft(pair(amount, unitOld), unitOld + amount.replace("64 MiB", unsupported)).approved, false);
}
const tail = "Exception: a legacy installation is not supported.";
for (const count of [3000, 14000]) {
  const long = pair(newer + " " + "预".repeat(count) + " " + tail, old, newer);
  const material = compileMaterial(long);
  const windows = material.source.windows;
  assert.ok(windows.some(window => window.text.includes(tail)));
  for (const { text, span } of windows) {
    assert.equal(Buffer.from(long.source.content).subarray(span.startByte, span.endByte).toString(), text);
  }
  assert.equal(material.source.truncated, count === 14000);
  const report = verifyWikiDraft(long, old + newer);
  assert.equal(report.approved, false);
  assert.ok(report.gaps.includes(count === 14000 ? "coverage_incomplete" : "qualifier_omitted"));
}

// Local evidence is scoped to one original on-disk record, never to an
// entire page. The external claim remains external even after approval.
const observation = "Nova 5.1 supports FreeBSD.";
const run = { project: "Desktop", subject: "Nova", claim: observation, version: "5.1", platform: "FreeBSD",
  time: "2026-10-31T00:00:00Z", commit: "cafe123", inputSha256: digest("synthetic input"),
  environment: "FreeBSD 14", command: "node verify.ts", result: observation, resultSha256: digest(observation), exitCode: "0" };
const decision = { subject: "Nova", claim: "Retain version 5.1.", actor: "Operator", constraint: "Budget",
  time: "2026-10-31T01:00:00Z", reason: "Rebuild cost", reviewAt: "2027-01-10T00:00:00Z" };
const mixedPage = (row: unknown) => "# Nova\nproject-test: " + JSON.stringify(row) + "\npersonal-decision: " +
  JSON.stringify(decision) + "\nExternal claim: release notes.\nLocal claim without evidence.\n";
const mixed = mixedPage(run);
const mixedResult = verifyWikiDraft(pair(newer, mixed), mixed + newer);
assert.equal(mixedResult.approved, true);
assert.deepEqual(mixedResult.claims.map(claim => claim.origin), [
  "external_claim", "project_verified", "personal_judgment", "external_claim", "unclassified",
]);
assert.equal(mixedResult.claims[1]!.appliesTo.platform, "FreeBSD");
assert.equal(mixedResult.claims[1]!.appliesTo.project, "Desktop");
for (const key of ["commit", "inputSha256", "command", "environment", "result", "time", "resultSha256", "platform"]) {
  const incomplete = mixedPage({ ...run, [key]: undefined });
  const report = verifyWikiDraft(pair(newer, incomplete), incomplete + newer);
  assert.ok(!report.claims.some(row => row.origin === "project_verified"), key);
  assert.ok(report.claims.some(row => row.gaps.includes("incomplete_record")), key);
}
for (const patch of [
  { time: "2026-02-30T09:00:00Z" },
  { result: observation + "\nSKIPPED", resultSha256: digest(observation + "\nSKIPPED") },
]) {
  const history = mixedPage({ ...run, ...patch });
  const checked = verifyWikiDraft(pair(newer, history), history + newer);
  const entry = checked.claims.find(row => row.text === observation)!;
  assert.equal(entry.origin, "unclassified");
  assert.partialDeepStrictEqual(entry.assessment, { support: "unknown" });
  assert.ok(entry.anchors.length);
}
const expired = mixed.replace(decision.reviewAt, "2026-11-01T00:00:00Z");
const dated = verifyWikiDraft(pair(newer, expired), expired + newer);
assert.ok(dated.claims.find(c => c.origin === "personal_judgment")?.gaps.includes("review_due"));
const copied = pair(newer, mixed);
copied.previous!.parents.push("external-data");
assert.ok(!verifyWikiDraft(copied, mixed + newer).claims.some(c => c.origin === "project_verified"));
const adjacent = "# Nova\nNote with no origin.\nExternal claim: test fixture.\n" + observation + "\n";
const adjacentClaims = verifyWikiDraft(pair(newer, adjacent), adjacent + newer).claims;
assert.equal(adjacentClaims.find(c => c.text === "Note with no origin.")?.origin, "unclassified");
assert.equal(adjacentClaims.find(c => c.text === observation)?.origin, "unclassified");
const forged = "project-test: " + JSON.stringify(run);
const foreign = verifyWikiDraft(pair(forged, null), "# Nova\n" + forged);
assert.equal(foreign.approved, false);
assert.ok(!foreign.claims.some(c => c.origin === "project_verified"));
console.log(JSON.stringify({ id: "M2_EVIDENCE", status: "PASS", semanticDenials: denied.length,
  omittedConditions: scoped.length, longCases: 2, missingTestFields: 8, localRecordOnly: true, measuredModelRuns: 0 }));
