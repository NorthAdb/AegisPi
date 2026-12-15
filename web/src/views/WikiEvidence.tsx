import type { WikiAnchorView, WikiReviewView } from "../client/api";

const labels: Record<string, string> = {
  different_scope: "适用范围不同", contradicts: "两份材料说法相反", unclear: "关系待核实",
  supports: "相互支持", repeats: "已有相同说法", unrelated: "主题不同",
  project_verified: "项目实测", personal_judgment: "个人判断", external_claim: "外部声明", unclassified: "依据未明",
  supported: "有依据", needs_review: "需核查", refuted: "存在反证", unknown: "依据不足",
  qualifier_omitted: "遗漏限制或更正", claim_missing: "缺少原句", old_missing: "未找到旧页依据",
  claim_ambiguous: "原句有多处匹配", unclear_scope: "适用范围待核实", target_ambiguous: "可能对应多个页面",
  already_recorded: "旧页已有相同记录", unrelated_change: "修改了原有段落", coverage_incomplete: "材料不完整",
  additional_evidence_required: "需要更多依据", unverified_promotion: "缺少原始实测记录",
  original_test_missing: "缺少原始测试", missing_version: "缺少版本", provenance_missing: "来源待核实",
  quote_not_used: "草稿未引用所选原句", incomplete_record: "记录不完整", review_due: "已到复查时间",
  old_ambiguous: "旧页有多处候选", repeated_addition: "重复增补", dropped_scope: "缺少适用范围",
  unrelated_subject: "主题不一致", quote_missing: "找不到引用", quote_ambiguous: "引用无法唯一定位",
  quote_stale: "引用已过期", source_stale: "来源已变化", heading_mismatch: "标题与原文不符",
  heading_unbound: "标题缺少依据", source_already_cited: "已引用此来源", rendered_too_large: "修订过长",
  non_statement: "内容无法独立核对", compound_claim: "需要分开核对多条结论",
  claim_count_out_of_range: "超出可核对的条目范围", draft_unavailable: "草稿不可用",
  record_origin_unverified: "记录来源尚未核实",
  deterministic: "宿主规则", located: "已定位", missing: "未定位", ambiguous: "位置不唯一", stale: "原句已失效",
  complete: "完整", extracted: "摘取", truncated: "已截断", batch_paste: "手动粘贴", wiki: "Wiki 原页",
  current: "当前适用", historical: "历史记录", needs_recheck: "需复查",
};
const describe = (code: string) => labels[code] ?? code;
const anchorLabel = (anchor: WikiAnchorView) =>
  `版本 ${anchor.versionId} · UTF-8 字节 [${anchor.startByte}, ${anchor.endByte})`;

export function WikiEvidence({ review }: { review: WikiReviewView }) {
  const sources = new Map(review.sources.map(source => [source.versionId, source]));
  const quotes = new Map(review.quotes.map(row => [row.claimId, row.quotes]));
  const latest = review.claims.filter(row => row.assessment.applicability !== "historical" &&
    (!row.anchors.length || row.anchors.some(a => a.basis === "archived_body")));
  const prior = review.claims.filter(row => !latest.includes(row));
  const render = (claim: WikiReviewView["claims"][number]) => {
    const { assessment, appliesTo } = claim;
    const source = sources.get(claim.anchors[0]?.versionId ?? "");
    const pasted = source?.coverage === "complete" && ["text", "batch_paste"].includes(source.kind);
    const scope = [claim.subject, appliesTo.version, appliesTo.platform, appliesTo.project, appliesTo.time,
      appliesTo.preconditions, appliesTo.quantity].filter(Boolean);
    return <section key={claim.claimId} className="space-y-2 border-t border-line pt-3">
      <p className="font-semibold text-ink">{claim.text}</p>
      <p className="text-sm text-muted">{[pasted && claim.origin === "external_claim" ? "手动粘贴 · 未作项目验证" : describe(claim.origin), describe(assessment.support),
        describe(assessment.applicability), assessment.relation && assessment.relation !== review.relation && describe(assessment.relation),
        ...scope, ...claim.gaps.map(describe)].filter(Boolean).join(" · ")}</p>
      {claim.anchors.map((a, i) => {
        const source = sources.get(a.versionId);
        return <blockquote key={i} className="border-l-2 border-accent bg-surface px-3 py-2">
          <div className="text-xs font-semibold text-muted">{a.basis === "archived_body" ? "新资料原句" : "旧页原句"}</div>
          <p className="whitespace-pre-wrap py-1">{quotes.get(claim.claimId)?.[i]}</p>
          <details className="text-xs text-muted">
            <summary className="cursor-pointer">来源与位置</summary>
            {source && <div>{describe(source.kind)} · {describe(source.coverage)} · {new Date(source.capturedAt).toLocaleString("zh-CN")} 保存的快照</div>}
            <div>{describe(assessment.location)} · {describe(assessment.by)} · {new Date(claim.checkedAt).toLocaleString("zh-CN")} 核对</div>
            <div className="mt-1 font-mono">{anchorLabel(a)} · 来源 {a.sourceId}</div>
          </details>
        </blockquote>;
      })}
      {assessment.originalRecord && <p className="text-xs text-muted">原始记录 · {anchorLabel(assessment.originalRecord)}</p>}
    </section>;
  };
  return <section data-wiki-evidence className="space-y-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
    <h3 className="text-lg font-semibold">第 {review.revision} 版 · {review.relation ? describe(review.relation) : "单篇依据"}</h3>
    {review.gaps.length > 0 && <p className="rounded-lg bg-surface p-3 text-sm" role="status">
      仅供核对 · {review.gaps.map(describe).join("、")}
    </p>}
    {latest.map(render)}
    {prior.length > 0 && <details><summary className="cursor-pointer text-sm text-muted">旧页记录（{prior.length}）</summary>
      {prior.map(render)}</details>}
  </section>;
}
