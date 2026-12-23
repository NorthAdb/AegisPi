import { SelectField } from "../components/SelectField";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { subscribeAppEvents } from "../client/events";
import { Money, useMoney } from "../client/money";
import { Button, Card, Modal, PageHeader, Section, ButtonLink } from "@earendil-works/elanor-react";
import { WikiLintReview } from "./WikiLintReview";
import React, { useEffect, useRef, useState } from "react";
import { api, formatPromptCache, type BudgetSummary, type MemoryEditor, type MemoryModelContext, type MemoryResponse, type MemoryTier } from "../client/api";
import { clearDraft, draftKey, readDraft, writeDraft } from "../client/tab-drafts";
import { BudgetCharts } from "../components/BudgetCharts";
import { SortableTable } from "../components/SortableTable";

import { UsagePanel } from "./UsagePanel";

interface MemoryViewProps {
  selectedId: string | null;
  selectedEpoch: string;
  vaultEnabled: boolean;
  principalId: string;
  runtimeEpoch: string;
  onToast: (msg: string) => void;
}

export const MemoryView: React.FC<MemoryViewProps> = ({ vaultEnabled, onToast, principalId, runtimeEpoch, selectedId, selectedEpoch }) => {
  const money = useMoney();
  const editorRef = useRef<HTMLFormElement>(null);
  const usageHeading = useRef<HTMLHeadingElement>(null);
  const [memory, setMemory] = useState<MemoryResponse | null>(null);
  const [budget, setBudget] = useState<BudgetSummary | null>(null);
  const [query, setQuery] = useState("");
  const [lastForgetReceipt, setLastForgetReceipt] = useState<string | null>(null);
  const [modelContext, setModelContext] = useState<MemoryModelContext | null>(null);
  const [disclosureConfirm, setDisclosureConfirm] = useState<{ id: string; title: string; confirmation: string }>();
  const [savingDisclosure, setSavingDisclosure] = useState(false);
  const [memoryExportPreview, setMemoryExportPreview] = useState<string | null>(null);
  const key = draftKey(principalId, runtimeEpoch, "", "memory");
  type EditorDraft = MemoryEditor & { originalTier?: MemoryTier };
  const [editor, updateEditor] = useState<EditorDraft | null>(() => readDraft<EditorDraft>(key) ?? null);
  function setEditor(next: EditorDraft | null) {
    updateEditor(next);
    if (next) writeDraft(key, next);
    else clearDraft(key);
  }
  useEffect(() => {
    editorRef.current?.scrollIntoView({ block: "nearest" });
  }, [editor?.noteId, Boolean(editor)]);
  const [showAccounts, setShowAccounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const activeQuery = useRef("");
  const loadVersion = useRef(0);

  const loadModelContext = async () => {
    const { data } = await api.getMemoryModelContext();
    setModelContext(data);
  };

  const loadAll = async (q?: string) => {
    const version = ++loadVersion.current;
    activeQuery.current = q ?? "";
    const [mRes, bRes] = await Promise.all([api.getMemory(q), api.getBudgetSummary()]);
    if (version !== loadVersion.current) return;
    setMemory(mRes.data.ok ? mRes.data : null);
    if (bRes.data.ok) setBudget(bRes.data);
  };

  useEffect(() => {
    void loadAll().catch(() => onToast("无法读取记忆与成本，请稍后重试。"));
    void loadModelContext().catch(() => onToast("无法读取记忆送模授权。"));
  }, []);

  const scopeId = memory?.scopeId;
  useEffect(() => {
    if (!scopeId) return;
    const refresh = () => {
      setMemoryExportPreview(null);
      void loadAll(activeQuery.current).catch(() => setMemory(null));
    };
    return subscribeAppEvents(["open", "memory_updated"], (event) => {
      if (event.scopeId === undefined || event.scopeId === scopeId) refresh();
    });
  }, [scopeId]);

  const mutate = async (request: () => ReturnType<typeof api.saveMemory>, success: string, onSaved?: () => void) => {
    setBusy(true);
    setMemoryExportPreview(null);
    try {
      const { status, data } = await request();
      if (data.ok) {
        onSaved?.();
        onToast((data as { duplicate?: boolean }).duplicate ? "已存在相同内容的记忆，未重复保存。" : success);
      } else {
        onToast(data.error === "memory_l0_budget_exceeded" ? "常驻记忆超过条数或字符上限。请缩短内容或先整理已有记忆。" :
          data.error === "memory_domain_forbidden" ? "没有此记忆域的读取权限，请选择有权读取的域。" :
          status === 409 ? "记录已变化，请复核刷新后的状态。" :
          data.error === "memory_scan_blocked" ? "内容未通过安全扫描，请修改后再保存。" : "操作未完成，请检查输入和权限。");
      }
      await loadAll(activeQuery.current);
      void loadModelContext().catch(() => setModelContext(null));
    } catch {
      onToast("无法完成操作，请检查本机连接。");
    } finally {
      setBusy(false);
    }
  };

  async function changeDisclosure(noteId: string, authorize: boolean, confirmation: string) {
    setSavingDisclosure(true);
    try {
      const { data } = await api.changeMemoryModelDisclosure(noteId, authorize, confirmation);
      await loadModelContext();
      onToast(data.ok ? (authorize ? "已授权发送此版本。" : "已撤销此版本的送模授权。") : "记忆或模型已变化，请复核后重试。");
    } catch { onToast("无法更新授权，请检查本机连接后重试。"); }
    finally { setSavingDisclosure(false); }
  }

  function disclosureButton(note: Extract<MemoryModelContext, { available: true }>["notes"][number]) {
    if (!modelContext?.available) return null;
    return note.confirmation && (!note.authorized || note.managedGrant) && (
                        <Button hierarchy="tertiary" type="button" data-memory-disclosure={note.noteId} disabled={savingDisclosure}
                          className="rounded-md border border-line px-2.5 py-1.5 font-medium disabled:opacity-50"
                          onClick={() => {
                            if (note.authorized) void changeDisclosure(note.noteId, false, note.confirmation!);
                            else setDisclosureConfirm({ id: note.noteId, title: note.title, confirmation: note.confirmation! });
                          }}>
                          {note.managedGrant ? "撤销送模授权" : "授权发送给模型"}
                        </Button>
                      );
  }

  const day = budget?.dayAccount;
  const settledMu = budget?.totals.settledMu ?? 0;
  const heldMu = budget?.totals.heldMu ?? (day?.heldMu ?? 0);
  const boundMu = budget?.totals.chargedBoundMu ?? 0;
  const usedMu = Math.max(day ? day.chargedMu + day.heldMu : 0, settledMu + heldMu + boundMu);
  const pct = day && day.limitMu > 0 ? Math.round((usedMu / day.limitMu) * 100) : 0;

  return (
    <section
      data-view-panel="memory"
      className="governance-page custom-scroll"
    >
      <div className="governance-content">
        <PageHeader.Root className="governance-heading">
          <PageHeader.Row>
            <PageHeader.Title level={1}>记忆与成本</PageHeader.Title>
            <PageHeader.Actions className="memory-actions">
            <Button hierarchy="tertiary" type="button" data-action="show-usage"
              onClick={() => {
                usageHeading.current?.focus({ preventScroll: true });
                usageHeading.current?.scrollIntoView({ block: "start" });
              }}>查看 Token 用量</Button>
            {scopeId && (
              <Button hierarchy="tertiary" type="button" className="px-3 py-1.5 rounded-lg bg-solid text-on-solid font-medium"
                data-action="new-memory"
                onClick={() => setEditor({ title: "", body: "", tier: "L1", domain: memory.l0Snapshot.domain })}>
                新建记忆
              </Button>
            )}
            <Button hierarchy="tertiary"
              type="button"
              data-action="preview-memory-md"
              onClick={async () => {
                if (memoryExportPreview !== null) {
                  setMemoryExportPreview(null);
                  return;
                }
                const res = await api.exportMemoryMarkdown();
                if (res.data.ok) setMemoryExportPreview(res.data.markdown);
                else onToast("无法生成 MEMORY.md 预览");
              }}
              className="px-3 py-1.5 rounded-lg border border-line bg-canvas text-ink font-medium"
            >
              {memoryExportPreview !== null ? "收起 MEMORY.md 预览" : "预览 MEMORY.md"}
            </Button>
            <ButtonLink hierarchy="tertiary"
              href="/api/memory/export?download=1"
              download="MEMORY.md"
              data-action="download-memory-md"
              className="btn-framed px-3 py-1.5 rounded-lg font-medium"
            >
              导出 MEMORY.md
            </ButtonLink>
            </PageHeader.Actions>
          </PageHeader.Row>
        </PageHeader.Root>
        {vaultEnabled && <WikiLintReview onToast={onToast} />}

        {scopeId && editor && (
          <form ref={editorRef} data-memory-editor className="bg-canvas border border-line rounded-xl p-4 space-y-3 text-sm"
            onSubmit={(event) => {
              event.preventDefault();
              const { originalTier: _originalTier, ...input } = editor;
              void mutate(() => api.saveMemory(scopeId, input.noteId ? input : { ...input, deduplicate: true }),
                "记忆已保存。", () => setEditor(null));
            }}>
            <h3 className="font-bold text-ink">{editor.noteId ? "编辑记忆" : "新建记忆"}</h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="grid gap-1">层级
                <SelectField value={editor.tier} disabled={Boolean(editor.noteId && (editor.originalTier ?? editor.tier) === "L0")}
                  className="rounded-lg border border-line p-2"
                  onChange={(event) => setEditor({ ...editor, originalTier: editor.originalTier ?? editor.tier,
                    tier: event.target.value as MemoryTier })}>
                  <option value="L0">L0 · 常驻</option>
                  {(["L1", "L2"] as const).filter(tier => !editor.noteId || tier === (editor.originalTier ?? editor.tier))
                    .map(tier => <option value={tier} key={tier}>{tier}</option>)}
                </SelectField>
              </label>
              <label className="grid gap-1">域
                <input required maxLength={80} value={editor.domain} disabled={Boolean(editor.noteId)} className="rounded-lg border border-line p-2"
                  onChange={(event) => setEditor({ ...editor, domain: event.target.value })} />
              </label>
            </div>
            {editor.tier === "L0" && (
              <p className="text-xs text-muted" data-memory-resident>
                保存后将加入该域的自动记忆。模型只能使用已获授权的内容，旧版本的单独授权不会延续。
                {memory.l0Snapshot.budgetStatus && <span className="block mt-1">{memory.l0Snapshot.budgetStatus}</span>}
              </p>
            )}
            <label className="grid gap-1">标题
              <input required maxLength={160} value={editor.title} className="rounded-lg border border-line p-2"
                onChange={(event) => setEditor({ ...editor, title: event.target.value })} />
            </label>
            <label className="grid gap-1">正文
              <textarea required rows={5} maxLength={12000} value={editor.body} className="rounded-lg border border-line p-2"
                onChange={(event) => setEditor({ ...editor, body: event.target.value })} />
            </label>
            <div className="flex gap-2">
              <Button hierarchy="tertiary" type="submit" disabled={busy} className="rounded-lg bg-solid px-3 py-2 text-on-solid disabled:opacity-50">保存记忆</Button>
              <Button hierarchy="tertiary" type="button" onClick={() => setEditor(null)} className="rounded-lg border border-line px-3 py-2">取消</Button>
            </div>
          </form>
        )}

        {scopeId && memory.review && (
          <Section.Root className="space-y-3 rounded-xl border border-line bg-canvas !p-4 text-sm" data-memory-review>
            <h3 className="text-lg font-semibold text-ink">记忆整理建议</h3>
            {!memory.review.suggestions.length && <p className="text-muted">暂无建议。</p>}
            {memory.review.suggestions.map((item) => (
              <Card render={<article />} key={item.id} data-dreaming-id={item.id} data-dreaming-state={item.state} className="rounded-lg border border-line p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-medium">{{ DUPLICATE: "重复记忆", CONFLICT: "记忆冲突", STALE_ARCHIVE: "低热度归档",
                    PROMOTE_TO_L0: "加入自动记忆", DEMOTE_TO_L2: "改为按需读取" }[item.kind]} · {item.domain}</h4>
                  <span className="text-xs text-muted">
                    {{ PENDING: "待审阅", ACCEPTED: "已接受", IGNORED: "已忽略", INVALIDATED: "来源已失效" }[item.state]}
                  </span>
                </div>
                {item.sources.length > 0 && (
                  <details className="rounded-md bg-surface p-2">
                    <summary className="cursor-pointer font-medium">核对来源</summary>
                    {item.sources.map((note) => (
                      <div key={note.noteId} className="mt-2 border-t border-line pt-2 break-words">
                        <p>{note.title} · v{note.version}</p>
                        <p className="text-xs text-muted">{note.noteId}</p>
                        <p className="whitespace-pre-wrap">{note.body}</p>
                      </div>
                    ))}
                  </details>
                )}
                {item.proposal && (
                  <details className="rounded-md bg-surface p-2">
                    <summary className="cursor-pointer font-medium">对比原文与提案</summary>
                    <div className="grid gap-2 pt-2 sm:grid-cols-2">
                      <div className="min-w-0 rounded border border-line p-2">
                        <h5 className="font-medium">原文</h5>
                        {item.sources.map((note) => (
                          <p key={note.noteId} className="whitespace-pre-wrap break-words">{note.title}{"\n"}{note.body}</p>
                        ))}
                      </div>
                      <div className="min-w-0 rounded border border-line bg-positive-surface p-2">
                        <h5 className="font-medium">提案</h5>
                        <p className="whitespace-pre-wrap break-words">{item.proposal.title}{"\n"}{item.proposal.body}</p>
                      </div>
                    </div>
                  </details>
                )}
                {item.state === "PENDING" && (
                  <div className="flex flex-wrap gap-2">
                    <Button hierarchy="tertiary" type="button" disabled={busy} className="rounded-lg bg-solid px-3 py-2 text-on-solid disabled:opacity-50"
                      onClick={() => void mutate(() => api.decideDreaming(scopeId, item.id, item.revision, "accept"),
                        item.kind === "STALE_ARCHIVE" ? "记忆已归档。" : "已采纳记忆建议。")}>接受</Button>
                    <Button hierarchy="tertiary" type="button" disabled={busy} className="rounded-lg border border-line px-3 py-2"
                      onClick={() => void mutate(() => api.decideDreaming(scopeId, item.id, item.revision, "ignore"), "已忽略建议。")}>忽略</Button>
                  </div>
                )}
              </Card>
            ))}
            {memory.review.archived.length > 0 && (
              <section className="space-y-2">
                <h4 className="font-medium">已归档的记忆</h4>
                {memory.review.archived.map((note) => (
                  <div key={note.noteId} className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2">
                    <span className="break-words">{note.title} · {note.domain}</span>
                    <Button hierarchy="tertiary" type="button" disabled={busy} className="rounded-md border border-line px-2 py-1"
                      onClick={() => void mutate(() => api.restoreMemory(scopeId, note.noteId, note.version), "记忆已还原。")}>还原</Button>
                  </div>
                ))}
              </section>
            )}
            {memory.review.drafts.map((draft) => (
              <article key={draft.id} className="rounded-lg border border-line p-3 space-y-2" data-memory-save-draft>
                <h4 className="font-medium">工具保存请求 · {draft.domain} · {draft.tier}</h4>
                <p className="break-words">{draft.title}</p>
                <p className="whitespace-pre-wrap break-words">{draft.body}</p>
                <div className="flex flex-wrap gap-2">
                  <Button hierarchy="tertiary" type="button" disabled={busy} className="rounded-lg bg-solid px-3 py-2 text-on-solid disabled:opacity-50"
                    onClick={() => void mutate(() => api.saveMemory(scopeId, { draftId: draft.id, revision: draft.revision, remember: false }), "已批准保存。")}>批准一次</Button>
                  <Button hierarchy="tertiary" type="button" disabled={busy} className="rounded-lg border border-line px-3 py-2"
                    onClick={() => void mutate(() => api.saveMemory(scopeId, { draftId: draft.id, revision: draft.revision, remember: true }), "已保存并记住此域与层级的规则，30 天有效。")}>批准并记住 30 天</Button>
                </div>
              </article>
            ))}
          </Section.Root>
        )}

        {memoryExportPreview !== null && (
          <div data-memory-md-preview className="bg-canvas border border-line rounded-xl p-4 space-y-2">
            <div className="text-base font-semibold text-ink">MEMORY.md 受权预览（仅包含当前有权读取的条目）</div>
            <pre className="text-xs font-mono bg-surface border border-line rounded-lg p-3 whitespace-pre-wrap max-h-64 overflow-y-auto">
              {memoryExportPreview}
            </pre>
          </div>
        )}

        <div className="space-y-6">
          <h2>记忆索引与笔记</h2>
          <div className="space-y-5 min-w-0">
            <div className="bg-canvas border border-line rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-base font-semibold text-ink">
                  自动记忆快照（域：{memory?.l0Snapshot.domain ?? "default"} · {memory?.l0Snapshot.noteCount ?? 0} 条）
                </span>
                <span className="font-mono text-xs text-positive bg-positive-surface px-2 py-0.5 rounded">
                  <details><summary>技术详情</summary>{memory?.l0Snapshot.snapshotDigest.slice(0, 12) ?? "-"}</details>
                </span>
              </div>
              <pre className="readable-preview text-xs bg-surface border border-line rounded-lg p-3 text-ink">
                {memory?.l0Snapshot.renderedText || "(当前域无 自动记忆快照)"}
              </pre>
              {memory?.l0Snapshot.budgetStatus && <div data-l0-budget>{memory.l0Snapshot.budgetStatus}</div>}
              {modelContext?.available && modelContext.notes.some((note) => !note.tier || note.tier === "L0") && (
                <div className="space-y-2 text-xs">
                  <p className="break-words text-muted">
                    自动记忆 · {modelContext.modelId} · {modelContext.baseUrl}
                  </p>
                  {modelContext.notes.filter((note) => !note.tier || note.tier === "L0").map((note) => (
                    <div key={note.noteId} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
                      <span className="min-w-0 break-words">{note.title} · {note.authorized ? "已授权" : "未授权，聊天时跳过"}</span>
                      {disclosureButton(note)}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-canvas border border-line rounded-xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-base font-semibold text-ink">搜索记忆笔记</span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    data-memory-search
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void loadAll(query);
                    }}
                    placeholder="按关键词检索记忆..."
                    className="rounded-lg border border-line px-2.5 py-1 text-xs focus:border-solid focus:outline-none w-full sm:w-52"
                  />
                  <Button hierarchy="tertiary"
                    type="button"
                    data-action="search-memory"
                    onClick={() => void loadAll(query)}
                    className="px-3 py-1 rounded-lg bg-solid text-on-solid text-xs"
                  >
                    检索
                  </Button>
                </div>
              </div>

              {lastForgetReceipt && (
                <div
                  data-forget-receipt
                  className="p-2.5 rounded-lg bg-positive-surface border border-line text-xs text-positive font-mono"
                >
                  已写入墓碑并清理 FTS：{lastForgetReceipt}
                </div>
              )}

              <div className="space-y-2.5">
                {(memory?.notes ?? []).length === 0 ? (
                  <div className="text-xs text-muted">暂无匹配记忆笔记</div>
                ) : (
                  <SortableTable label="记忆笔记" className="memory-notes-table" interactive={false}
                    columns={[{ label: "笔记" }]}
                    rows={memory!.notes.map((n) => {
                    const consent = modelContext?.available ? modelContext.notes.find((note) => note.noteId === n.noteId &&
                      note.version === n.version && (note.tier === "L1" || note.tier === "L2")) : undefined;
                    return { id: n.noteId, search: n.body, cells: [{ value: n.title, content: (
                    <div
                      key={n.noteId}
                      data-memory-note={n.noteId}
                      className="p-3 rounded-lg bg-surface border border-line space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-semibold text-ink">
                          [{n.tier}] {n.title}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {consent && disclosureButton(consent)}
                          {scopeId && !n.noteId.startsWith("dream:") && (
                            <Button hierarchy="tertiary" type="button" className="rounded-md border border-line px-2.5 py-1"
                              onClick={() => setEditor({ noteId: n.noteId, expectedVersion: n.version, domain: n.domain,
                                tier: n.tier as MemoryTier, title: n.title, body: n.body })}>编辑</Button>
                          )}
                        <Button hierarchy="tertiary"
                          type="button"
                          data-action="forget-memory"
                          onClick={async () => {
                            const res = await api.forgetMemory(n.noteId);
                            if (res.data.ok) {
                              setLastForgetReceipt(`${res.data.receipt} (ftsCleaned=${String(res.data.ftsCleaned)})`);
                              onToast("已写入墓碑并清理索引");
                              await loadAll(query);
                              await loadModelContext();
                            } else {
                              onToast(`遗忘失败: ${res.data.error}`);
                            }
                          }}
                          className="px-2.5 py-1 rounded-md border border-line bg-critical-surface text-critical text-xs"
                        >
                          遗忘
                        </Button>
                        </div>
                      </div>
                      <ChatMarkdown text={n.body} />
                      <div className="font-mono text-xs text-muted">
                        {n.domain} · 版本 {n.version}
                      </div>
                    </div>
                    ) }] };
                    })} />
                )}
              </div>
            </div>

            <h2>清理审计</h2>
            <div className="bg-canvas border border-line rounded-xl p-4 space-y-2">
              <div className="text-base font-semibold text-ink">遗忘墓碑与清理回执 ({memory?.tombstones.length ?? 0})</div>
              {(memory?.tombstones ?? []).length === 0 ? (
                <div className="text-xs text-muted">暂无墓碑记录</div>
              ) : (
                <div className="space-y-1.5">
                  {memory!.tombstones.map((t) => (
                    <div
                      key={t.noteId}
                      data-tombstone-row={t.noteId}
                      className="p-2 rounded-lg bg-surface border border-line font-mono text-xs flex flex-wrap justify-between gap-2"
                    >
                      <span className="min-w-0 break-words">
                        {t.title} ({t.noteId})
                      </span>
                      <span className={t.ftsCleaned ? "text-positive" : "text-caution"}>
                        FTS 清理：{t.ftsCleaned ? "已确认清除" : "待清理"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <h2 ref={usageHeading} tabIndex={-1} className="scroll-mt-4">Token 用量</h2>
          <UsagePanel key={JSON.stringify([principalId,selectedEpoch,selectedId])} id={selectedId} epoch={selectedEpoch} />
          <h2>预算与成本</h2>
          <div className="space-y-5 min-w-0">
            {budget?.poolTotals && (
              <dl className="budget-pools grid gap-3 tabular-nums lg:grid-cols-3">
                {budget.poolTotals.map((entry) => (
                  <div key={entry.pool} className="rounded-xl border border-line bg-canvas p-3 text-xs">
                    <dt className="font-semibold text-ink">{{ prod: "生产", shadow: "影子", summary: "摘要" }[entry.pool]}</dt>
                    <dd>临时预留 <Money mu={entry.heldMu} /></dd>
                    <dd>已结算 <Money mu={entry.settledMu} /></dd>
                    <dd>保守占用 <Money mu={entry.chargedBoundMu} /></dd>
                    {entry.availableMu !== null && <dd>可用 <Money mu={Math.max(0, entry.availableMu)} /></dd>}
                  </div>
                ))}
              </dl>
            )}
            {!budget && <div role="status" aria-label="正在加载预算" className="h-44 animate-pulse rounded-xl border border-line bg-filled" />}
            {budget && <div data-budget-ledger className="bg-canvas border border-line rounded-xl p-4 space-y-3 text-xs">
              {budget?.promptCache && <div data-budget-prompt-cache>{formatPromptCache(budget.promptCache)}</div>}
              {budget?.lowCacheCost && <p data-low-cache-cost>
                有用量记录的已结算费用中，缓存命中低于 50% 的请求占 {budget.lowCacheCost.percent === null ? "—" : `${budget.lowCacheCost.percent.toFixed(1)}%`}
                {" · "}<Money mu={budget.lowCacheCost.lowHitMu} /> / <Money mu={budget.lowCacheCost.chargedMu} />
              </p>}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-ink">
                  当日预算 ({budget?.chargeDay ?? "-"} · {budget?.zone ?? "Asia/Hong_Kong"}){money.currency === "CNY" ? " · 参考折算" : ""}
                </div>
                <span className="font-mono text-xs font-semibold text-accent">占用 {pct}%</span>
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-muted">已占用（已结算 + 预留 + 保守） / 日限额</span>
                  <span className="font-mono font-semibold text-ink">
                    <Money mu={usedMu} /> / <Money mu={day?.limitMu ?? 5_000_000} />
                  </span>
                </div>
                <div className="w-full h-2 bg-filled rounded-full overflow-hidden">
                  <div className="h-full bg-solid rounded-full" style={{ width: `${Math.min(pct, 100)}%` }} />
                </div>
              </div>

              {day && day.availableMu < 0 && <p className="text-xs text-caution" data-budget-over-limit>
                当前占用超出日限额 <Money mu={-day.availableMu} />，已暂停新请求。调低限额后原有占用仍保留。
              </p>}
              <p className="text-xs text-muted" data-budget-explanation>
                本实例生产池按宿主费率估算，供应商折扣和分时价格以账单为准。
                {budget?.totals.settledCount != null && <>已结算 {budget.totals.settledCount} 笔，已记录 {budget.totals.accountedTokens?.toLocaleString()} Token。</>}
                发送前按单次上限预留，收到用量后释放差额。超时未收到用量时，上限转为保守占用，不能据此判断实际扣款。
              </p>
              <div className="grid grid-cols-2 gap-2 tabular-nums">
                <div className="p-2.5 rounded-lg bg-surface border border-line">
                  <div className="font-sans text-xs text-muted">已结算</div>
                  <div data-budget-settled className="font-bold text-ink mt-0.5">
                    <Money mu={settledMu} />
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface border border-line">
                  <div className="font-sans text-xs text-muted">临时预留</div>
                  <div className="font-bold text-caution mt-0.5">
                    <Money mu={heldMu} />
                  </div>
                </div>
                <div className={`p-2.5 rounded-lg border border-line ${boundMu > 0 ? "bg-caution-surface" : "bg-surface"}`} data-budget-bound>
                  <div className="font-sans text-xs text-muted">保守占用</div>
                  <div className={`font-bold mt-0.5 ${boundMu > 0 ? "text-caution" : "text-ink"}`}>
                    <Money mu={boundMu} /> ({budget?.totals.chargedBoundCount ?? 0})
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface border border-line">
                  <div className="font-sans text-xs text-muted">可用余额</div>
                  <div className="font-bold text-positive mt-0.5">
                    <Money mu={Math.max(0, day?.availableMu ?? 0)} />
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-line space-y-1.5">
                <div className="font-semibold text-ink">任务占用 / 限额 ({budget?.taskAccounts.length ?? 0})</div>
                {(budget?.taskAccounts.length ?? 0) > 6 && <button type="button" className="text-accent"
                  aria-expanded={showAccounts} onClick={() => setShowAccounts(value => !value)}>
                  {showAccounts ? "收起" : "展开全部"}</button>}
                {(budget?.taskAccounts ?? []).slice(0, showAccounts ? undefined : 6).map((a, i) => (
                  <div key={a.accountId} className="font-mono text-xs text-muted flex justify-between gap-2">
                    <details className="min-w-0 break-all"><summary className="font-sans text-ink">{a.label ?? "任务 " + (i + 1)}</summary>{a.accountId}</details>
                    <span>
                      <Money mu={a.chargedMu + a.heldMu} /> / <Money mu={a.limitMu} />
                    </span>
                  </div>
                ))}
              </div>
            </div>

            }
            {budget && <BudgetCharts budget={budget} />}
          </div>
        </div>
      </div>
      {disclosureConfirm && modelContext?.available && <Modal.Root open onOpenChange={(open) => { if (!open) setDisclosureConfirm(undefined); }}>
        <Modal.Portal>
          <Modal.Backdrop className="sheet-backdrop" />
          <Modal.Viewport className="settings-viewport">
            <Modal.Popup className="conversation-dialog">
              <Modal.Title>授权发送记忆</Modal.Title>
              <Modal.Description>允许对话将「{disclosureConfirm.title}」的当前版本发送给 {modelContext.provider} / {modelContext.modelId}（{modelContext.baseUrl}）？</Modal.Description>
              <div className="conversation-dialog-actions">
                <Button hierarchy="tertiary" onClick={() => setDisclosureConfirm(undefined)}>取消</Button>
                <Button hierarchy="primary" data-action="confirm-memory-disclosure" onClick={() => {
                  const { id, confirmation } = disclosureConfirm;
                  setDisclosureConfirm(undefined);
                  void changeDisclosure(id, true, confirmation);
                }}>确认授权</Button>
              </div>
            </Modal.Popup>
          </Modal.Viewport>
        </Modal.Portal>
      </Modal.Root>}
    </section>
  );
};
