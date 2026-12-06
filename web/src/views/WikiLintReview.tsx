import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi, radarApi, type WikiProposalView } from "../client/api";

export function WikiLintReview({ onToast }: { onToast: (message: string) => void }) {
  const [proposals, setProposals] = useState<WikiProposalView[] | null>(null);
  const [cost, setCost] = useState<Awaited<ReturnType<typeof radarApi.costs>>["data"]>();
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const refresh = async () => {
    const [review, accounting] = await Promise.all([cognitiveApi.proposals(page * 20, "lint"), radarApi.costs()]);
    if (review.data.ok) setProposals(review.data.proposals);
    if (accounting.data.ok) setCost(accounting.data);
    return review.data.ok;
  };
  useEffect(() => {
    let active = true;
    let source: EventSource | undefined;
    const update = () => { void refresh().catch(() => undefined); };
    void refresh().then((ok) => {
      if (!active || !ok) return;
      source = new EventSource("/api/v3/cognitive/events");
      for (const event of ["cognitive_snapshot", "wiki_proposal_created", "wiki_proposal_updated", "cognitive_item_updated",
        "radar_briefing_updated", "sentinel_alert"]) source.addEventListener(event, update);
    }).catch(() => undefined);
    return () => { active = false; source?.close(); };
  }, [page]);
  async function decide(id: string, action: "apply" | "reject") {
    setBusy(true);
    try {
      const { data } = await cognitiveApi.decide(id, action);
      onToast(!data.ok ? "无法处理提案。" : data.proposal.status === "CONFLICT_SAVED"
        ? "检测到并发修改，提案已保存为冲突副本。" : action === "apply" ? "已应用 Wiki 提案。" : "已拒绝提案。");
      await refresh();
    } catch { onToast("无法处理提案。"); }
    finally { setBusy(false); }
  }
  if (!proposals && !cost) return null;
  return <div className="space-y-4">
    {proposals && <Card className="border border-line p-4 space-y-3" data-wiki-lint-review>
      <h2 className="font-semibold">夜间 Wiki Lint 提案</h2>
      {proposals.length === 0 && <p className="text-sm text-muted">暂无待审提案。</p>}
      {proposals.map((proposal) => <article key={proposal.id} className="border-t border-line pt-3 space-y-2">
        <h3 className="text-sm font-medium">{proposal.summary}</h3>
        <p className="text-xs text-muted break-all">{proposal.path}</p>
        <details><summary className="cursor-pointer text-sm">查看差异</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{proposal.diff}</pre>
        </details>
        <div className="flex gap-2">
          <Button type="button" hierarchy="tertiary" disabled={busy} onClick={() => void decide(proposal.id, "apply")}>应用</Button>
          <Button type="button" hierarchy="tertiary" disabled={busy} onClick={() => void decide(proposal.id, "reject")}>拒绝</Button>
        </div>
      </article>)}
      {(page > 0 || proposals.length === 20) && <div className="flex gap-2">
        <Button type="button" hierarchy="tertiary" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
        <Button type="button" hierarchy="tertiary" disabled={proposals.length < 20} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </Card>}
    {cost && <Card className="border border-line p-4 space-y-2" data-cognitive-cost>
      <h2 className="font-semibold">认知流水线成本</h2>
      <dl className="grid gap-2 text-sm md:grid-cols-3">
        <div><dt className="text-muted">Prompt Cache 命中率</dt><dd>{cost.cache.cachedPercent === null ? "暂无数据" :
          cost.cache.cachedPercent.toFixed(1) + "%"} · {cost.cache.cacheReadTokens}/{cost.cache.inputTokens} Token</dd></div>
        <div><dt className="text-muted">Router</dt><dd>{cost.costs.router} μUSD</dd></div>
        <div><dt className="text-muted">Worker</dt><dd>{cost.costs.worker} μUSD</dd></div>
      </dl>
    </Card>}
  </div>;
}
