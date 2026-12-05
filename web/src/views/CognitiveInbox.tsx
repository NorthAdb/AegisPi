import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi, type CognitiveItemView, type WikiProposalView } from "../client/api";

const verdicts: Record<string, string> = { must_read: "必读", worth_reading: "值得读", skim: "略读", summary_only: "看摘要", skip: "跳过" };
const relations: Record<string, string> = { supports: "支持", repeats: "重复", contradicts: "冲突" };
const progress = { QUEUED: "排队中", FETCHING: "归档中", TRIAGING: "消化中", LINKING: "关联与编译中", READY: "已消化", FAILED: "处理失败" };
const actions = "rounded-md border border-line px-2 py-1 text-xs";
const captureErrors: Record<string, string> = { capture_count_invalid: "请提交 1–20 条内容。",
  capture_size_invalid: "粘贴内容超过大小限制。", invalid_web_url: "链接格式无效。", capture_vault_binding_changed: "该条目已归档至先前配置的 Vault。" };

export function CognitiveInbox({ onFollowUp, onToast, settingsOpen }: {
  onFollowUp: (draft: string) => Promise<void>; onToast: (message: string) => void; settingsOpen: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const [available, setAvailable] = useState(false);
  const [canCapture, setCanCapture] = useState(false);
  const [text, setText] = useState("");
  const [count, setCount] = useState<number>();
  const [feedback, setFeedback] = useState("");
  const [items, setItems] = useState<CognitiveItemView[]>([]);
  const [proposals, setProposals] = useState<WikiProposalView[]>([]);
  const [busy, setBusy] = useState("");
  const [itemPage, setItemPage] = useState(0);
  const [proposalPage, setProposalPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh((value) => value + 1);

  useEffect(() => {
    let current = true;
    void Promise.all([cognitiveApi.items(itemPage * 20), cognitiveApi.proposals(proposalPage * 20)]).then(([items, proposals]) => {
      if (!current) return;
      setVisible(items.status !== 404 && items.data.error !== "cognitive_forbidden");
      setAvailable(items.data.ok && proposals.data.ok);
      setCanCapture(items.data.ok && items.data.canCapture);
      setItems(items.data.ok ? items.data.items : []);
      setProposals(proposals.data.ok ? proposals.data.proposals : []);
    }).catch(() => {});
    return () => { current = false; };
  }, [refresh, itemPage, proposalPage, settingsOpen]);

  useEffect(() => {
    if (!available) return;
    const source = new EventSource("/api/v3/cognitive/events");
    for (const event of ["cognitive_snapshot", "cognitive_item_updated", "wiki_proposal_created", "wiki_proposal_updated"]) {
      source.addEventListener(event, reload);
    }
    return () => source.close();
  }, [available]);

  useEffect(() => {
    setCount(undefined);
    if (!canCapture || !text.trim()) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void cognitiveApi.capture(text, true).then(({ data }) => {
        if (current) setCount(data.ok ? data.count : undefined);
      }).catch(() => {});
    }, 300);
    return () => { current = false; window.clearTimeout(timer); };
  }, [text, canCapture]);

  async function perform(key: string, action: () => Promise<void>) {
    setBusy(key);
    try { await action(); reload(); }
    catch { onToast("操作未完成，请稍后重试。"); }
    finally { setBusy(""); }
  }

  if (!visible) return null;
  return <div className="space-y-4">
    <Card className="rounded-xl border border-line bg-canvas p-4">
      <form className="space-y-3" onSubmit={(event) => {
        event.preventDefault();
        void perform("capture", async () => {
          const { data } = await cognitiveApi.capture(text);
          if (!data.ok) { setFeedback(captureErrors[data.error ?? ""] ?? "投递失败，请检查内容与 Vault 设置。"); return; }
          const duplicates = data.items!.filter((item) => item.duplicate).length;
          setFeedback("已接收 " + (data.items!.length - duplicates) + " 条，去重 " + duplicates + " 条。");
          setText("");
          setItemPage(0);
        });
      }}>
        <label htmlFor="batch-paste" className="block font-semibold text-ink">批量投递箱</label>
        <textarea id="batch-paste" rows={4} value={text} onChange={(event) => setText(event.target.value)} disabled={!canCapture}
          placeholder="粘贴微信链接或文字。用空行分隔多条内容。" className="w-full rounded-lg border border-line bg-surface p-3 text-sm text-ink" />
        <div className="flex items-center gap-3">
          <Button hierarchy="primary" type="submit" disabled={!canCapture || !text.trim() || !!busy}>投递</Button>
          <span role="status" className="text-sm text-muted">
            {!canCapture ? "绑定 Vault 并启用标准信任档后可投递。" : count ? "识别 " + count + " 条" : feedback}
          </span>
        </div>
      </form>
    </Card>
    {available && <div className="grid gap-4 lg:grid-cols-2">
      <section className="min-w-0 space-y-2">
        <h2 className="font-semibold">消化队列</h2>
        {items.map((item) => <Card key={item.id} className="space-y-2 rounded-xl border border-line bg-canvas p-3 text-sm" data-cognitive-item={item.id}>
          <strong className="break-words">{item.title}</strong>
          <p className="text-xs text-muted">{progress[item.status]}{item.verdict && " · " + verdicts[item.verdict]}
            {item.triage && " · " + item.triage.readMinutes + " 分钟 · 密度 " + item.triage.densityScore + "/10 · 原创度 " + item.triage.originalityScore + "/10"}</p>
          {item.injectionWarnings.length > 0 && <p className="text-xs text-critical">注入扫描提示 · {item.injectionWarnings.join("、")}</p>}
          {item.errorCode && <p className="text-xs text-muted">{item.errorCode}</p>}
          {item.triage && <details><summary className="cursor-pointer">要点与批判</summary>
            <ul className="list-disc space-y-1 pl-5">{item.triage.takeaways.map((entry, index) => <li key={index}>{entry}</li>)}</ul>
            {item.critique && Object.entries({ 假设: item.critique.assumptions, 偏见: item.critique.biases, 待核查: item.critique.verifyPoints })
              .map(([label, entries]) => <div key={label} className="mt-2"><strong>{label}</strong><ul className="list-disc pl-5">
                {entries.map((entry, index) => <li key={index}>{entry}</li>)}
              </ul></div>)}
          </details>}
          {item.connections.map((link, index) => <p key={index} className="break-words text-xs">{relations[link.relation]} · {link.path} · {link.evidence}</p>)}
          <div className="flex flex-wrap gap-2">
            {canCapture && item.status === "READY" && !proposals.some((proposal) => proposal.originId === item.id) &&
              <Button hierarchy="tertiary" className={actions} disabled={!!busy || item.compileRequested}
                onClick={() => void perform(item.id, async () => {
                  if (!(await cognitiveApi.compile(item.id)).data.ok) throw new Error("compile_failed");
                })}>{item.compileRequested ? "编译中" : "编译进 Wiki"}</Button>}
            {item.rawPath && item.status === "READY" && <Button hierarchy="tertiary" className={actions}
              onClick={() => void perform(item.id, () => onFollowUp("请基于只读引用 `vault:" + item.rawPath + "/source.md` 回答我的问题。\n\n"))}>
              展开进对话追问
            </Button>}
          </div>
        </Card>)}
        {!items.length && <p className="text-sm text-muted">暂无投递条目。</p>}
        {(itemPage > 0 || items.length === 20) && <Pages page={itemPage} hasMore={items.length === 20} change={setItemPage} />}
      </section>
      <section className="min-w-0 space-y-2">
        <h2 className="font-semibold">Wiki 提案</h2>
        {proposals.map((proposal) => <Card key={proposal.id} className="space-y-2 rounded-xl border border-line bg-canvas p-3 text-sm" data-wiki-proposal={proposal.id}>
          <p className="break-words"><strong>{proposal.path}</strong> · {proposal.status}</p>
          {proposal.conflictPath && <p className="break-words text-critical">检测到并发编辑。提案副本已保存至 {proposal.conflictPath}</p>}
          <details><summary className="cursor-pointer">查看 Diff</summary>
            <pre className="max-h-72 overflow-auto rounded bg-surface p-2 text-xs">{proposal.diff.split("\n").map((line, index) =>
              <span key={index} className={line.startsWith("+") ? "text-positive" : line.startsWith("-") ? "text-critical" : ""}>{line + "\n"}</span>)}</pre>
          </details>
          <div className="flex flex-wrap gap-2">
            {proposal.status === "PENDING" && (["apply", "reject"] as const).map((action) => <Button key={action} hierarchy="tertiary"
              className={actions} disabled={!!busy || (action === "apply" && !canCapture)} onClick={() => void perform(proposal.id, async () => {
                if (!(await cognitiveApi.decide(proposal.id, action)).data.ok) throw new Error("proposal_failed");
              })}>{action === "apply" ? "落盘" : "拒绝"}</Button>)}
            <Button hierarchy="tertiary" className={actions} onClick={() => void perform(proposal.id, async () => {
              const { data } = await cognitiveApi.item(proposal.originId);
              const source = data.ok && data.item.rawPath ? "\n原典：`vault:" + data.item.rawPath + "/source.md`" : "";
              await onFollowUp("请讨论 Wiki 提案 " + proposal.id + "（目标页 `vault:" + proposal.path + "`）。" + source + "\n\n");
            })}>展开进对话追问</Button>
          </div>
        </Card>)}
        {!proposals.length && <p className="text-sm text-muted">暂无 Wiki 提案。</p>}
        {(proposalPage > 0 || proposals.length === 20) && <Pages page={proposalPage} hasMore={proposals.length === 20} change={setProposalPage} />}
      </section>
    </div>}
  </div>;
}

function Pages({ page, hasMore, change }: { page: number; hasMore: boolean; change: (page: number) => void }) {
  return <nav aria-label="分页" className="flex gap-2">
    <Button hierarchy="tertiary" className={actions} disabled={!page} onClick={() => change(page - 1)}>上一页</Button>
    <Button hierarchy="tertiary" className={actions} disabled={!hasMore} onClick={() => change(page + 1)}>下一页</Button>
  </nav>;
}
