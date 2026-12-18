import { Money } from "../client/money";
import { subscribeAppEvents } from "../client/events";
import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi, type WikiProposalView } from "../client/api";

export function WikiLintReview({ onToast }: { onToast: (message: string) => void }) {
  const [proposals, setProposals] = useState<WikiProposalView[] | null>(null);
  const [cost, setCost] = useState<Awaited<ReturnType<typeof cognitiveApi.costs>>["data"]>();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof cognitiveApi.lintStatus>>["data"]>();
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const refresh = async () => {
    const [review, accounting, lint] = await Promise.all([cognitiveApi.proposals(page * 20, "lint"), cognitiveApi.costs(), cognitiveApi.lintStatus()]);
    if (lint.data.ok) setStatus(lint.data);
    if (review.data.ok) setProposals(review.data.proposals);
    if (accounting.data.ok) setCost(accounting.data);
    return review.data.ok;
  };
  useEffect(() => {
    const update = () => { void refresh().catch(() => undefined); };
    update();
    return subscribeAppEvents(["open", "cognitive_snapshot", "wiki_proposal_created", "wiki_proposal_updated", "cognitive_item_updated",
      "radar_briefing_updated", "sentinel_alert"], update);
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
    {proposals && <Card className="rounded-xl border border-line bg-canvas p-4 space-y-3" data-wiki-lint-review>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">夜间笔记巡检提案</h2>
        {status?.canRun && <Button hierarchy="tertiary" type="button" className="btn-framed" disabled={running} onClick={async () => {
          setRunning(true);
          try {
            if (!(await cognitiveApi.runLint()).data.ok) throw new Error("lint_failed");
            await refresh();
            onToast("Wiki 巡检已完成。");
          } catch { onToast("Wiki 巡检未完成，请检查 Vault 与模型预算。"); }
          finally { setRunning(false); }
        }}>{running ? "巡检中…" : "立即巡检 Wiki"}</Button>}
      </div>
      {status && <p className="text-xs text-muted">静默巡检时段 {status.start}–{status.end} {status.zone} · 上次巡检 {status.lastRunAt
        ? new Date(status.lastRunAt).toLocaleString() : "暂无"}</p>}
      {proposals.length === 0 && <p className="text-sm text-muted">暂无待审提案。</p>}
      {proposals.map((proposal) => <article key={proposal.id} className="border-t border-line pt-3 space-y-2">
        <h3 className="text-sm font-medium">{proposal.summary}</h3>
        <p className="text-xs text-muted break-all">{proposal.path}</p>
        <details><summary className="cursor-pointer text-sm">查看差异</summary>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{proposal.diff}</pre>
        </details>
        <div className="flex gap-2">
          <Button type="button" hierarchy="tertiary" className="btn-framed" disabled={busy} onClick={() => void decide(proposal.id, "apply")}>应用</Button>
          <Button type="button" hierarchy="tertiary" className="btn-framed" disabled={busy} onClick={() => void decide(proposal.id, "reject")}>拒绝</Button>
        </div>
      </article>)}
      {(page > 0 || proposals.length === 20) && <div className="flex gap-2">
        <Button type="button" hierarchy="tertiary" className="btn-framed" disabled={page === 0} onClick={() => setPage(page - 1)}>上一页</Button>
        <Button type="button" hierarchy="tertiary" className="btn-framed" disabled={proposals.length < 20} onClick={() => setPage(page + 1)}>下一页</Button>
      </div>}
    </Card>}
    {cost && <Card className="rounded-xl border border-line bg-canvas p-4 space-y-2" data-cognitive-cost>
      <h2 className="font-semibold">认知流水线已结算费用</h2>
      <dl className="grid gap-2 text-sm md:grid-cols-3">
        <div><dt className="text-muted">Prompt Cache 命中率</dt><dd>{cost.cache.cachedPercent === null ? "暂无数据" :
          cost.cache.cachedPercent.toFixed(1) + "%"} · {cost.cache.cacheReadTokens}/{cost.cache.inputTokens} Token</dd></div>
        <div><dt className="text-muted">Router</dt><dd><Money mu={cost.costs.router} /></dd></div>
        <div><dt className="text-muted">Worker</dt><dd><Money mu={cost.costs.worker} /></dd></div>
      </dl>
    </Card>}
  </div>;
}
