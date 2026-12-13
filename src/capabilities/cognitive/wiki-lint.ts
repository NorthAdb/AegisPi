import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import type { CognitiveOwner } from "../../governance/cognitive-store.ts";
import { memorySimilarityTerms, similarity } from "../memory/dreaming.ts";
import { statOperatorWorkspaceFile } from "../workspace/reader.ts";
import { extractWikilinks, type createWikiStore } from "./wiki-store.ts";

type Wiki = ReturnType<typeof createWikiStore>;
type Snapshot = NonNullable<ReturnType<Wiki["optional"]>>;
type Finding = "Orphan" | "Broken Wikilink" | "Duplicate" | "Contradiction" | "Stale";

const topicPath = /^wiki\/topics\/([^/\\]{1,100})\.md$/u;
const wikiLink = /\[\[([^\][\n|#]{1,100})(?:#[^\]\n]*)?(?:\|([^\]\n]*))?\]\]/gu;
const name = (path: string) => topicPath.exec(path)?.[1] ?? path;
const indexPath = "wiki/index.md";
const safeLine = (text: string) => text.replace(/[\r\n]+/gu, " ").replace(/[\\<>&`*_\[\]#!|]/gu, "\\$&");

export function createWikiLint(options: {
  owner: CognitiveOwner; root?: string; wiki: Wiki; guard: (value: string) => void; staleDays: number;
  checked: (id: string) => boolean; markChecked: (id: string) => void;
  assertActive: () => void; analyze: (prompt: string, data: unknown) => Promise<{ value: unknown }>; emit: (id: string) => void;
}) {
  const { wiki } = options;
  const run = async (now: number) => {
    options.assertActive();
    const index = wiki.optional(indexPath);
    const log = wiki.optional("wiki/log.md");
    const pages = wiki.tree("wiki").filter((entry) => topicPath.test(entry.relPath));
    const names = new Map(pages.map(({ relPath }) => [name(relPath).normalize("NFC").toLowerCase(), relPath]));
    const resolve = (label: string) => names.get(label.trim().replace(/^wiki\/topics\//u, "").replace(/\.md$/iu, "").normalize("NFC").toLowerCase());
    const content = pages.flatMap(({ relPath }) => {
      const file = wiki.optional(relPath);
      return file ? [file] : [];
    });
    let count = 0;
    const propose = (kind: Finding, file: Snapshot | null, path: string, replacement: string, context: string, identity: unknown = null) => {
      options.assertActive();
      options.guard(replacement);
      const origin = sha256Hex(canonicalJson([options.owner.vaultBinding, kind, path, file?.contentDigest ?? null, identity]));
      // An orphan-index repair copies only names of the selected pages.
      // Unrelated edits must not invalidate this deterministic operation.
      const inputs = kind === "Orphan" && Array.isArray(identity) ? identity as string[] : undefined;
      const proposal = wiki.propose(origin, path, file, replacement, kind + " · " + context, "lint", inputs);
      if (proposal) { count++; options.emit(proposal.proposal_id); }
    };
    const inbound = new Set<string>();
    // The editable index participates only in deterministic, local repairs.
    const eligible = (file: Snapshot) => file.content.length <= 16_000 &&
      wiki.allowedForModel(file.content, file.relPath === indexPath ? undefined : file);
    const topics = content.filter(eligible);
    for (const file of topics) wiki.include(file.relPath);
    for (const file of index ? [index, ...content] : content) {
      const incoming = extractWikilinks(file.content);
      for (const link of incoming) {
        const path = resolve(link);
        if (path && file.relPath !== path) inbound.add(path);
      }
      if (!eligible(file)) continue;
      const missing = incoming.filter((link) => !resolve(link));
      if (missing.length) {
        const fixed = file.content.replace(wikiLink, (full, target: string, alias?: string) => resolve(target) ? full : safeLine(alias || target));
        propose("Broken Wikilink", file, file.relPath, fixed, "解除不存在的目标链接", missing);
      }
    }
    const orphans = topics.filter((page) => !inbound.has(page.relPath));
    if (orphans.length && (!index || eligible(index))) {
      const links = orphans.filter((page) => !/[\[\]|#]/u.test(name(page.relPath)));
      if (links.length) propose("Orphan", index, indexPath, (index?.content ?? "# Wiki index\n").trimEnd() +
        "\n\n" + links.map((page) => "- [[" + name(page.relPath) + "]]").join("\n") + "\n",
      "为无入链专题补充索引", links.map((page) => page.relPath));
    }

    const terms = topics.map((page) => memorySimilarityTerms(page.content));
    const pairs: Array<{ left: Snapshot; right: Snapshot; score: number }> = [];
    for (let left = 0; left < topics.length; left++) for (let right = left + 1; right < topics.length; right++) {
      const score = similarity(terms[left]!, terms[right]!);
      if (score >= 0.40) pairs.push({ left: topics[left]!, right: topics[right]!, score });
    }
    pairs.sort((a, b) => b.score - a.score);
    const duplicateTargets = new Set<string>();
    for (const { left, right, score } of pairs) {
      if (score < 0.80 || /[\[\]|#]/u.test(name(left.relPath))) continue;
      if (duplicateTargets.has(right.relPath) || right.content.includes("[[" + name(left.relPath) + "]]")) continue;
      duplicateTargets.add(right.relPath);
      propose("Duplicate", right, right.relPath, right.content.trimEnd() + "\n\n> 可合并的相近专题：[[" +
        name(left.relPath) + "]]\n", "审阅相似专题", left.contentDigest);
    }

    const staleBefore = now - options.staleDays * 24 * 60 * 60 * 1000;
    const verified = new Map<string, number>();
    for (const line of (log?.content ?? "").split("\n")) {
      const stamp = /^- (\d{4}-\d{2}-\d{2}T\S+)/u.exec(line)?.[1];
      if (!stamp) continue;
      const time = Date.parse(stamp);
      if (!Number.isFinite(time) || time > now) continue;
      for (const link of extractWikilinks(line)) {
        const path = resolve(link);
        if (path) verified.set(path, Math.max(time, verified.get(path) ?? 0));
      }
    }
    const stale = topics.filter((page) => {
      const edited = options.root ? statOperatorWorkspaceFile(options.root, page.relPath).mtimeMs : now;
      return Math.max(edited, verified.get(page.relPath) ?? 0) < staleBefore;
    });
    const checks = [...pairs.map(({ left, right }) => ({ left, right, stale: false })),
      ...stale.map((left) => ({ left, right: null, stale: true }))];
    if (!checks.length) return count;

    for (let offset = 0; offset < checks.length; offset += 4) {
      options.assertActive();
      const batch = checks.slice(offset, offset + 4);
      const checkId = sha256Hex(canonicalJson(batch.map(({ left, right, stale }) =>
        [left.relPath, left.contentDigest, right?.relPath ?? null, right?.contentDigest ?? null, stale])));
      if (options.checked(checkId)) continue;
      const result = await options.analyze(
        'Review each numbered Wiki comparison. Flag only conflicting claims about the same subject, or potentially outdated claims for a standalone stale candidate. Return {"findings":[{"index":0,"kind":"Contradiction or Stale","reason":"plain text"}]}.',
        batch.map(({ left, right, stale }, index) => ({ index, left: left.content.slice(0, 3200), leftTitle: name(left.relPath),
          right: right?.content.slice(0, 3200) ?? "", rightTitle: right && name(right.relPath), stale })),
      );
      const findings = (result.value as { findings?: unknown } | null)?.findings;
      if (!Array.isArray(findings) || findings.length > batch.length) throw new Error("wiki_lint_result_invalid");
      const seen = new Set<number>();
      for (const finding of findings) {
        const index = finding?.index;
        const check = typeof index === "number" && Number.isInteger(index) ? batch[index] : undefined;
        const kind = check?.stale ? "Stale" : "Contradiction";
        if (!check || seen.has(index) || finding.kind !== kind || typeof finding.reason !== "string" ||
            !finding.reason.trim() || finding.reason.length > 500) throw new Error("wiki_lint_result_invalid");
        seen.add(index);
        const { left, right } = check;
        const related = right ? "（对照：" + safeLine(name(right.relPath)) + "）" : "";
        propose(kind, left, left.relPath, left.content.trimEnd() + "\n\n> 待核验" + related + "：" + safeLine(finding.reason) + "\n",
          kind === "Stale" ? "复核过期结论" : "复核潜在矛盾", right?.contentDigest);
      }
      options.assertActive();
      options.markChecked(checkId);
    }
    return count;
  };
  return { run };
}
