import React, { useEffect, useState } from "react";
import {
  api,
  type ConnectorsStatus,
  type McpPinsResponse,
  type RoutineItem,
  type RoutineDraftView,
  type SkillBodyDetail,
  type SkillCandidateView,
  type SkillIndexItem,
} from "../client/api";
import { InlineRoutineDraftCard } from "../components/InlineRoutineDraftCard";

interface WorkspaceViewProps {
  onToast: (msg: string) => void;
  onJumpToConversation?: (conversationId: string, target?: { triggerId: string }) => void;
  onOpenAuditLog?: (target: { triggerId: string }) => void;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({ onToast, onJumpToConversation, onOpenAuditLog }) => {
  const [connectors, setConnectors] = useState<ConnectorsStatus | null>(null);
  const [testResult, setTestResult] = useState<Record<string, unknown> | null>(null);
  const [testing, setTesting] = useState(false);

  const [pins, setPins] = useState<McpPinsResponse>({ servers: [], tools: [] });
  const [skillsHash, setSkillsHash] = useState("");
  const [skills, setSkills] = useState<SkillIndexItem[]>([]);
  const [openedSkill, setOpenedSkill] = useState<SkillBodyDetail | null>(null);

  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const [routineInput, setRoutineInput] = useState("");
  const [routinePreview, setRoutinePreview] = useState<RoutineDraftView | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    const [cRes, pRes, sRes, rRes] = await Promise.all([
      api.getConnectorsStatus(),
      api.getMcpPins(),
      api.listSkills(),
      api.listRoutines(),
    ]);
    if (cRes.data.ok) setConnectors(cRes.data.status);
    if (pRes.data.ok) setPins({ servers: pRes.data.servers, tools: pRes.data.tools });
    if (sRes.data.ok) {
      setSkillsHash(sRes.data.skillSetHash);
      setSkills(sRes.data.skills);
    }
    if (rRes.data.ok) setRoutines(rRes.data.routines);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleTestConnectivity = async (target: "gmail" | "github_mcp" | "all") => {
    setTesting(true);
    try {
      const res = await api.testConnectors(target);
      setTestResult(res.data);
      onToast("连通性测试已完成");
      await loadAll();
    } finally {
      setTesting(false);
    }
  };

  const handlePreviewRoutine = async () => {
    if (!routineInput.trim()) return;
    setBusy(true);
    try {
      const res = await api.upsertRoutineDraft({
        draftId: routinePreview?.draftId,
        expectedVersion: routinePreview?.version,
        conversationId: "workspace",
        sourceKind: "workspace",
        text: routineInput.trim(),
      });
      if (res.data.ok && res.data.draft) {
        setRoutinePreview(res.data.draft);
      } else {
        onToast(res.data.error ?? "无法生成例程预览");
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOpenSkill = async (skillId: string) => {
    const res = await api.getSkillBody(skillId);
    if (res.data.ok) {
      setOpenedSkill(res.data);
    } else {
      onToast(`无法披露技能正文: ${res.data.error ?? "denied"}`);
    }
  };

  return (
    <section
      data-view-panel="workspace"
      className="flex-1 min-h-0 overflow-y-auto custom-scroll p-4 md:p-8"
    >
      <div className="max-w-5xl mx-auto space-y-8">
        <div>
          <h2 className="text-lg font-bold text-slate-900">能力与自动化中心（连接器 · MCP Pin · Skills · 例程）</h2>
          <p className="text-xs text-slate-500 mt-1">
            查看连接状态和工具指纹，管理 Skills 与例程。模型和连接器选项可在「设置」中查看。
          </p>
        </div>

        {/* 1. Read-Only Connectors & Connectivity Test */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-800">连接配置只读状态与连通性测试</h3>
            <button
              type="button"
              data-action="test-all-connectors"
              disabled={testing}
              onClick={() => void handleTestConnectivity("all")}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium disabled:opacity-40"
            >
              {testing ? "探测中..." : "测试连通性"}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Gmail Host Adapter */}
            <div data-connector-card="gmail" className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-slate-900">Gmail 宿主适配器</div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                  Host Adapter（非 MCP）
                </span>
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <div>读取范围：{connectors?.gmail.readScope ?? "-"}</div>
                <div>发送策略：{connectors?.gmail.writePolicy ?? "-"}</div>
                <div className="font-mono text-[11px] text-slate-500">
                  IMAP: {connectors?.gmail.imapHost ?? "未配置"} ({connectors?.gmail.imapMode ?? "-"}) · SMTP:{" "}
                  {connectors?.gmail.smtpHost ?? "-"} ({connectors?.gmail.smtpTlsMode ?? "none"})
                </div>
              </div>
              <button
                type="button"
                data-action="test-gmail"
                disabled={testing}
                onClick={() => void handleTestConnectivity("gmail")}
                className="text-xs px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
              >
                测试 Gmail 连通性
              </button>
            </div>

            {/* GitHub MCP */}
            <div data-connector-card="github-mcp" className="bg-white border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-slate-900">GitHub MCP 连接器</div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    connectors?.githubMcp.connected
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  {connectors?.githubMcp.connected ? "已连接 · Pin 生效" : "未连接"}
                </span>
              </div>
              <div className="text-xs text-slate-600 space-y-1">
                <div>
                  运行模式：{connectors?.githubMcp.readOnlyMode ? "纯只读 (readOnlyMode=1)" : "受控读写 (按正向白名单)"}
                  {connectors?.githubMcp.admissionPaused ? " · 准入已暂停" : ""}
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  Server: {connectors?.githubMcp.serverId ?? "-"} · Binary SHA-256:{" "}
                  {connectors?.githubMcp.binarySha256Prefix ?? "-"}
                </div>
                <div>写白名单条目：{connectors?.githubMcp.writeAllowlistCount ?? 0} 条</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-action="test-github-mcp"
                  disabled={testing}
                  onClick={() => void handleTestConnectivity("github_mcp")}
                  className="text-xs px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                >
                  测试 GitHub MCP
                </button>
                <button
                  type="button"
                  data-action="recheck-mcp-pins"
                  onClick={async () => {
                    const r = await api.recheckMcpPins();
                    onToast(r.data.ok ? "已完成 MCP Pin 重检" : `重检失败: ${r.data.error}`);
                    await loadAll();
                  }}
                  className="text-xs px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                >
                  重检工具指纹 (C4)
                </button>
              </div>
            </div>
          </div>

          {testResult && (
            <pre
              data-connectivity-result
              className="text-xs font-mono bg-slate-900 text-emerald-300 rounded-xl p-3 overflow-x-auto"
            >
              {JSON.stringify(testResult, null, 2)}
            </pre>
          )}
        </div>

        {/* 2. MCP Tool Pins Table */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-800">MCP 工具指纹 Pin 准入表 (C4)</h3>
          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {pins.tools.length === 0 ? (
              <div className="p-4 text-xs text-slate-400">暂无已登记 MCP 工具指纹</div>
            ) : (
              pins.tools.map((t) => (
                <div
                  key={`${t.serverId}:${t.toolName}`}
                  data-mcp-pin={`${t.serverId}:${t.toolName}`}
                  data-pin-state={t.state}
                  className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900">
                        {t.serverId} / {t.toolName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          t.state === "APPROVED"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : t.state === "QUARANTINED"
                              ? "bg-amber-50 text-amber-800 border-amber-300"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                        }`}
                      >
                        {t.state}
                      </span>
                      {t.drifted && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-900 border border-amber-300">
                          定义已漂移 · 需审阅新指纹
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500">{t.description || "(无描述)"}</div>
                    <div className="font-mono text-[10px] text-slate-500 break-all">
                      observed_sha256: {t.observedSchemaSha256}
                      {t.drifted ? ` (pinned: ${t.pinnedSchemaSha256.slice(0, 16)})` : ""}
                      {t.reason ? ` · ${t.reason}` : ""}
                    </div>
                    <details className="pt-1">
                      <summary className="cursor-pointer text-[11px] font-medium text-blue-700 hover:underline">
                        审阅完整规范化工具定义 (canonical_def_json)
                      </summary>
                      <pre
                        data-mcp-pin-canonical-def={`${t.serverId}:${t.toolName}`}
                        className="mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[10px] text-slate-700 overflow-x-auto whitespace-pre-wrap break-all"
                      >
                        {t.canonicalDefJson}
                      </pre>
                    </details>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {t.state !== "APPROVED" && (
                      <button
                        type="button"
                        data-action="approve-mcp-pin"
                        onClick={async () => {
                          const r = await api.approveMcpPin(t.serverId, t.toolName, {
                            expectedSchemaSha256: t.observedSchemaSha256,
                            expectedCanonicalDefJson: t.canonicalDefJson,
                          });
                          onToast(r.data.ok ? `已按审阅指纹核准 ${t.toolName}` : `核准失败: ${r.data.error ?? r.data.code}`);
                          await loadAll();
                        }}
                        className="px-2.5 py-1 rounded-md bg-emerald-700 text-white text-xs"
                      >
                        按审阅指纹核准
                      </button>
                    )}
                    {t.state !== "REVOKED" && (
                      <button
                        type="button"
                        data-action="revoke-mcp-pin"
                        onClick={async () => {
                          const r = await api.revokeMcpPin(t.serverId, t.toolName);
                          onToast(r.data.ok ? `已撤销 ${t.toolName}` : `撤销失败: ${r.data.error}`);
                          await loadAll();
                        }}
                        className="px-2.5 py-1 rounded-md border border-rose-300 bg-rose-50 text-rose-700 text-xs"
                      >
                        撤销执行资格
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <SkillCandidates skills={skills} onChanged={loadAll} />

        {/* 3. Skills 3-Level Progressive Disclosure */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-800">Skills（三级渐进披露）</h3>
            <span className="font-mono text-[11px] text-slate-500">
              skill_set_hash: {skillsHash ? skillsHash.slice(0, 16) : "-"}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {skills.map((s) => (
              <div
                key={s.skillId}
                data-skill-card={s.skillId}
                className="bg-white border border-slate-200 rounded-xl p-4 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    {s.name} (v{s.version})
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      s.state === "ACTIVE"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-rose-50 text-rose-700 border-rose-200"
                    }`}
                  >
                    {s.state}
                  </span>
                </div>
                <div className="text-slate-600">{s.summary}</div>
                <div className="text-[11px] text-slate-400">
                  L1 索引注入 · L3 审阅脚本数: {s.scriptCount} · 可用版本: {s.versions.map((v) => `v${v}`).join(", ")}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    data-action="inspect-skill"
                    disabled={s.state !== "ACTIVE"}
                    onClick={() => void handleOpenSkill(s.skillId)}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 disabled:opacity-40"
                  >
                    按需披露 L2/L3
                  </button>
                  {s.state === "ACTIVE" ? (
                    <button
                      type="button"
                      data-action="revoke-skill"
                      onClick={async () => {
                        await api.revokeSkill(s.skillId);
                        setOpenedSkill(null);
                        onToast(`已立即撤销技能 ${s.skillId}`);
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-md border border-rose-300 bg-rose-50 text-rose-700"
                    >
                      撤销技能
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.activateSkillVersion(s.skillId, s.version);
                        onToast(`已重新启用 ${s.skillId} v${s.version}`);
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-md bg-slate-900 text-white"
                    >
                      重新启用
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {openedSkill && (
            <div data-skill-disclosure-panel className="bg-white border border-blue-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  L2 按需披露：{openedSkill.name} v{openedSkill.version} (sha: {openedSkill.bodySha256.slice(0, 12)})
                </span>
                <button
                  type="button"
                  onClick={() => setOpenedSkill(null)}
                  className="text-slate-500 hover:text-slate-800"
                >
                  关闭
                </button>
              </div>
              <pre className="whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-lg p-3 font-sans leading-relaxed">
                {openedSkill.body}
              </pre>
              {openedSkill.scripts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-700">L3 人工审阅脚本引用（无网沙箱独立授权执行）</div>
                  {openedSkill.scripts.map((sc) => (
                    <div key={sc.scriptId} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px]">
                      <div className="font-semibold text-slate-800">
                        {sc.name} ({sc.runtime}) · 审阅人: {sc.reviewedBy}
                      </div>
                      <div className="text-slate-500">sha256: {sc.scriptSha256}</div>
                      <div className="font-sans text-slate-600 mt-0.5">{sc.description}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 4. Natural Language Routines */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-800">自然语言例程与 30 秒幂等轮询 (Routines)</h3>
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                data-routine-input
                value={routineInput}
                onChange={(e) => setRoutineInput(e.target.value)}
                placeholder="例如：每周五 17:00 汇总本周邮件与仓库进度生成周报草稿，周末跳过"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-slate-900 focus:outline-none"
              />
              <button
                type="button"
                data-action="preview-routine"
                disabled={busy || !routineInput.trim()}
                onClick={() => void handlePreviewRoutine()}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium shrink-0 disabled:opacity-40"
              >
                生成确认预览
              </button>
            </div>

            {routinePreview && (
              <div data-routine-preview>
                <InlineRoutineDraftCard key={routinePreview.draftId + ":" + routinePreview.version}
                  draft={routinePreview} onToast={onToast} confirmAction="confirm-routine"
                  onUpdated={async () => {
                    const res = await api.listRoutineDrafts(routinePreview.conversationId);
                    if (!res.data.ok) return;
                    const updated = res.data.drafts.find((item) => item.draftId === routinePreview.draftId);
                    if (updated?.state === "CONFIRMED") {
                      setRoutinePreview(null);
                      setRoutineInput("");
                      await loadAll();
                    } else if (updated) {
                      setRoutinePreview(updated);
                    }
                  }} />
                <button type="button" className="mt-2 text-xs text-slate-600 underline" onClick={() => setRoutinePreview(null)}>关闭草稿</button>
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            {routines.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-400">
                暂无已启用例程
              </div>
            ) : (
              routines.map((r) => (
                <div
                  key={r.routineId}
                  data-routine-card={r.routineId}
                  className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{r.name}</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          r.enabled
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-600 border-slate-200"
                        }`}
                      >
                        {r.enabled ? "计划已启用" : r.lastStatus === "PAUSED" ? "已暂停" : "计划已结束"}
                      </span>
                      {r.lastStatus && (
                        <span className="font-mono text-[10px] text-slate-500">最近状态: {r.lastStatus}</span>
                      )}
                    </div>
                    <div className="text-slate-600">
                      下次运行：{r.nextRunLocalText ?? "无（一次性或已暂停）"} · 时区：{r.timezone}
                    </div>
                    {r.lastResultSummary && <div className="text-slate-500">最近结果：{r.lastResultSummary}</div>}
                    {Array.isArray(r.triggers) && r.triggers.length > 0 && (
                      <div className="pt-1.5 space-y-1">
                        {r.triggers.slice(0, 5).map((trig: {
                          triggerId: string;
                          runNumber?: number;
                          scheduledInstantUtc: number;
                          actualFiredAt?: number | null;
                          conversationId: string | null;
                          state: string;
                          resultSummary?: string | null;
                        }) => (
                          <div
                            key={trig.triggerId}
                            data-routine-trigger={trig.triggerId}
                            className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1"
                          >
                            <span className="font-mono font-semibold">#{trig.runNumber ?? 1}</span>
                            <span>{trig.state}</span>
                            <span>计划 {new Date(trig.scheduledInstantUtc).toLocaleString(undefined, { timeZone: r.timezone })}</span>
                            {trig.actualFiredAt != null && <span>触发 {new Date(trig.actualFiredAt).toLocaleString(undefined, { timeZone: r.timezone })}</span>}
                            {trig.resultSummary && <span className="truncate max-w-[220px]">{trig.resultSummary}</span>}
                            {trig.conversationId && onJumpToConversation && (
                              <button
                                type="button"
                                onClick={() => onJumpToConversation(trig.conversationId!, { triggerId: trig.triggerId })}
                                className="ml-auto text-blue-700 hover:underline font-medium"
                              >
                                本次运行
                              </button>
                            )}
                            {onOpenAuditLog && (
                              <button type="button" onClick={() => onOpenAuditLog({ triggerId: trig.triggerId })} className="text-blue-700 hover:underline">
                                本次记录
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.lastConversationId && onJumpToConversation && (
                      <button
                        type="button"
                        data-action="open-routine-result"
                        onClick={() => onJumpToConversation(r.lastConversationId!)}
                        className="px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700"
                      >
                        打开结果会话 #{r.lastConversationId}
                      </button>
                    )}
                    {r.enabled ? (
                      <button
                        type="button"
                        data-action="pause-routine"
                        onClick={async () => {
                          await api.pauseRoutine(r.routineId);
                          onToast("已暂停例程");
                          await loadAll();
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
                      >
                        暂停
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-action="resume-routine"
                        onClick={async () => {
                          const res = await api.resumeRoutine(r.routineId, true);
                          onToast(res.data.ok ? "已确认并恢复例程" : `恢复受阻: ${res.data.error}`);
                          await loadAll();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 text-white"
                      >
                        确认恢复
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

const candidateStates: Record<SkillCandidateView["state"], string> = {
  DISCLOSURE_RESTRICTED: "披露受限",
  DRAFT: "待编辑或回放", SHADOW_VERIFIED: "已回放", PROMOTED: "已晋升",
  REJECTED: "已拒绝", ROLLED_BACK: "已回滚",
};
const shadowStates: Record<string, string> = {
  PREPARED: "待派发", BOUND: "待派发", RUNNING: "回放中", COMPLETED: "已通过",
  FAILED: "未验证", QUARANTINED: "待核对", ABORTED: "已中止",
};
const candidateErrors: Record<string, string> = {
  candidate_revision_conflict: "候选修订已变化，请刷新后重新确认。",
  candidate_version_conflict: "候选修订或在线版本已变化，请刷新后重新确认。",
  candidate_shadow_unverified: "该修订缺少当前有效的通过回执。",
  candidate_body_rejected: "正文未通过扫描，或包含脚本代码块。",
  shadow_recording_incomplete: "录制件缺少所需的合成工具输入，回放未验证。",
  shadow_model_unavailable: "本机影子模型当前不可用。",
  shadow_forbidden: "当前权限或来源披露规则禁止此回放。",
};

function SkillCandidates({ skills, onChanged }: { skills: SkillIndexItem[]; onChanged: () => Promise<void> }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.listSkillCandidates>>["data"]>();
  const [runId, setRunId] = useState("");
  const [skillId, setSkillId] = useState("");
  const [edits, setEdits] = useState<Record<string, { body: string; digest: string }>>({});
  const [hints, setHints] = useState<Record<string, string>>({});
  const [selectedRuns, setSelectedRuns] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<{
    candidate: SkillCandidateView; action: "promote" | "rollback"; key: string;
  }>();
  const load = async () => {
    const res = await api.listSkillCandidates();
    setData(res.data);
    const visible = new Set(res.data.ok ? res.data.candidates.filter((candidate) => candidate.body !== null)
      .map((candidate) => candidate.candidateId) : []);
    setEdits((current) => Object.fromEntries(Object.entries(current).filter(([id]) => visible.has(id))));
    setConfirm((current) => {
      if (current?.action !== "promote") return current;
      return res.data.candidates?.some((candidate) =>
        candidate.candidateId === current.candidate.candidateId && candidate.eligible) ? current : undefined;
    });
    if (!res.data.ok && res.status !== 404) setNotice(candidateErrors[res.data.error ?? ""] ?? "技能候选暂不可读。");
  };
  useEffect(() => { void load().catch(() => setNotice("技能候选暂不可读。")); }, []);
  if (!data?.ok && !notice) return null;
  const button = "rounded-md border border-slate-300 px-3 py-1.5 text-xs disabled:opacity-50";
  const operate = async (...args: Parameters<typeof api.skillCandidateAction>) => {
    setBusy(true);
    setNotice("");
    try {
      const response = await api.skillCandidateAction(...args);
      if (response.data.ok) {
        setNotice("已保存。");
        setConfirm(undefined);
        const changed = response.data.candidate;
        if (changed) setEdits((value) => {
          const next = { ...value };
          delete next[changed.candidateId];
          return next;
        });
        if (args[0] === "promote" || args[0] === "rollback") await onChanged();
      } else {
        setNotice(candidateErrors[response.data.error ?? ""] ?? `操作失败（${response.status}）`);
        if (response.status === 409) setConfirm(undefined);
      }
      await load();
    } catch {
      setNotice("连接中断。可刷新查看权威状态，或重试已确认的操作。");
    } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="skill-candidates-title" data-skill-candidates className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="skill-candidates-title" className="text-sm font-semibold text-slate-800">技能候选与影子回放</h3>
        <button type="button" className={button} onClick={() => void load().catch(() => setNotice("技能候选暂不可读。"))} disabled={busy}>刷新状态</button>
      </div>
      {notice && <p role="status" className="text-xs text-slate-700">{notice}</p>}
      {data?.ok && <>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 max-w-full text-xs">来源运行
            <select className="mt-1 block max-w-full rounded border border-slate-300 p-2" value={runId} onChange={(e) => setRunId(e.target.value)}>
              <option value="">选择已结束运行</option>
              {data.runs.map((run) => <option key={run.runId} value={run.runId}>{run.runId} · {run.status === "DONE" ? "完成" : "失败"}</option>)}
            </select>
          </label>
          <label className="min-w-0 max-w-full text-xs">目标技能
            <select className="mt-1 block max-w-full rounded border border-slate-300 p-2" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
              <option value="">选择技能</option>
              {skills.filter((skill) => skill.state === "ACTIVE").map((skill) => <option key={skill.skillId} value={skill.skillId}>{skill.name}</option>)}
            </select>
          </label>
          <button type="button" className={button} disabled={busy || !runId || !skillId}
            onClick={() => void operate("create", { runId, skillId })}>生成草稿</button>
        </div>
        {!data.replayAvailable && <p className="text-xs text-slate-600">本机影子模型当前不可用。</p>}
        {data.candidates.map((candidate) => {
          const { candidateId, digest } = candidate;
          const draft = edits[candidateId];
          const body = draft?.body ?? candidate.body ?? "";
          const dirty = candidate.body !== null && body !== candidate.body;
          const editable = candidate.state === "DRAFT" || candidate.state === "SHADOW_VERIFIED";
          const selected = selectedRuns[candidateId] ?? [];
          const hint = hints[candidateId] ?? "";
          const replaying = candidate.shadowRuns.some((run) => ["PREPARED", "BOUND", "RUNNING"].includes(run.state));
          return (
            <article key={candidateId} data-candidate-id={candidateId} className="space-y-2 break-words rounded-xl border border-slate-200 bg-white p-3 text-xs">
              <h4 className="font-semibold">{candidate.skillId} · 修订 {candidate.revision}</h4>
              <p>{candidateStates[candidate.state]} · 当前 v{candidate.activeVersion}{candidate.revoked ? " · 已撤销" : ""}</p>
              <p className="text-slate-500">来源 {candidate.sourceRunId}{candidate.originalToolCalls !== null && ` · 原运行调用 ${candidate.originalToolCalls} 次`}</p>
              {candidate.body === null ? <p>当前披露权限不足，已隐藏正文、原运行步骤与回放对比。</p> : <label className="block">候选正文
                <textarea data-candidate-body className="mt-1 block w-full rounded border border-slate-300 p-2" rows={5}
                  maxLength={12000} readOnly={!editable} value={body}
                  onChange={(event) => setEdits({ ...edits, [candidateId]: { body: event.target.value, digest: draft?.digest ?? digest } })} />
              </label>}
              {candidate.steps.length > 0 && <details className="rounded bg-slate-50 p-2">
                <summary className="cursor-pointer">原运行步骤</summary>
                <ol className="mt-1 list-decimal pl-5">
                  {candidate.steps.map((step) => <li key={step.step}>{step.toolClass} · {{
                    ok: "成功", failed: "失败", unknown: "未知",
                  }[step.code] ?? "未知"}</li>)}
                </ol>
              </details>}
              {candidate.shadowRuns.map((run) => (
                <p className="rounded bg-slate-50 p-2" key={run.runId}>
                  合成回放 · {shadowStates[run.state] ?? run.state}
                  {run.comparison && ` · 预期 ${run.comparison.expected} 次，实际 ${run.comparison.calls} 次，成功 ${run.comparison.success} 次，失败 ${run.comparison.failed} 次`}
                </p>
              ))}
              {candidate.shadowBatches.map((batch) => (
                <div key={batch.batchId} className="overflow-x-auto rounded border border-slate-200">
                  <table className="w-full min-w-max text-left">
                    <caption className="bg-slate-50 p-2 text-left">配对回放 · 对照 v{batch.controlVersion} · {
                      batch.state === "COMPLETED" ? "已完成" : batch.state === "RUNNING" ? "运行中" : "待核对"
                    }</caption>
                    <thead><tr>{["历史运行", "分支", "步骤", "失败率", "用时", "花费（微美元）"].map((label) =>
                      <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
                    <tbody>{batch.pairs.flatMap((pair) => (["control", "treatment"] as const).map((variant) => {
                      const metric = pair[variant];
                      return <tr key={pair.runId + variant} className="border-t border-slate-100">
                        <td className="p-2" title={pair.runId + " · " + pair.recordingSha256}>{pair.runId.slice(0, 16)}</td>
                        <td className="p-2">{variant === "control" ? "对照" : "候选"}</td>
                        <td className="p-2">{metric?.calls ?? "—"}</td>
                        <td className="p-2">{metric ? (metric.failureRate * 100).toFixed(0) + "%" : "—"}</td>
                        <td className="p-2">{metric ? metric.elapsedMs + " ms" : "—"}</td>
                        <td className="p-2">{metric ? metric.costMu + (metric.heldMu ? `（冻结 ${metric.heldMu}）` : "") : "—"}</td>
                      </tr>;
                    }))}</tbody>
                  </table>
                </div>
              ))}
              {editable && candidate.body !== null && data.draftingAvailable && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-40 flex-1">改进提示
                    <input className="mt-1 block w-full rounded border border-slate-300 px-2 py-1.5"
                      value={hint} maxLength={300} onChange={(event) => setHints({ ...hints, [candidateId]: event.target.value })} />
                  </label>
                  <button type="button" className={button} disabled={busy || dirty || !hint.trim()}
                    onClick={() => void operate("draft", { candidateId, digest, hint })}>AI 辅助起草修订</button>
                </div>
              )}
              {editable && candidate.body !== null && data.batchAvailable && (
                <details className="rounded border border-slate-200 p-2">
                  <summary className="cursor-pointer">配对影子回放</summary>
                  <fieldset className="my-2 space-y-1" disabled={busy}>
                    <legend>选择 3–5 条同类历史运行（已选 {selected.length} 条）</legend>
                    <div className="max-h-40 space-y-1 overflow-y-auto">
                      {data.runs.map((run) => (
                        <label key={run.runId} className="flex items-center gap-2">
                          <input type="checkbox" checked={selected.includes(run.runId)}
                            disabled={!selected.includes(run.runId) && selected.length >= 5}
                            onChange={(event) => setSelectedRuns({ ...selectedRuns, [candidateId]: event.target.checked
                              ? [...selected, run.runId] : selected.filter((id) => id !== run.runId) })} />
                          <span>{run.runId} · {run.status === "DONE" ? "已完成" : "失败"}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <button type="button" className={button} disabled={busy || dirty || selected.length < 3}
                    onClick={() => void operate("batch", { candidateId, digest, runIds: selected })}>运行 A/B 回放</button>
                </details>
              )}
              {data.canManage && candidate.state === "SHADOW_VERIFIED" && !candidate.eligible && <p>当前通过回执待核对。</p>}
              <div className="flex flex-wrap gap-2">
                {editable && candidate.body !== null && <>
                  <button type="button" className={button} disabled={busy || !dirty}
                    onClick={() => void operate("edit", { candidateId, digest: draft?.digest ?? digest, body })}>保存修订</button>
                  <button type="button" className={button} disabled={busy || dirty || replaying || !data.replayAvailable}
                    onClick={() => void operate("replay", { candidateId, digest })}>运行影子回放</button>
                </>}
                {candidate.eligible && <button type="button" className={button} disabled={busy || dirty}
                  onClick={() => setConfirm({ candidate, action: "promote", key: crypto.randomUUID() })}>晋升…</button>}
                {data.canManage && candidate.state === "PROMOTED" && candidate.promotedVersion === candidate.activeVersion &&
                  <button type="button" className={button} disabled={busy}
                    onClick={() => setConfirm({ candidate, action: "rollback", key: crypto.randomUUID() })}>回滚…</button>}
              </div>
              {confirm?.candidate.candidateId === candidateId && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-2">
                  <p>{confirm.action === "promote"
                    ? `确认从在线 v${confirm.candidate.activeVersion} 晋升为新版本？`
                    : `确认从 v${confirm.candidate.activeVersion} 回滚到 v${confirm.candidate.previousVersion}？`}</p>
                  <button type="button" className={button} disabled={busy} onClick={() => setConfirm(undefined)}>取消</button>
                  <button type="button" className={button} disabled={busy || dirty}
                    onClick={() => void operate(confirm.action, {
                      candidateId, digest: confirm.candidate.digest, expectedVersion: confirm.candidate.activeVersion,
                      operationKey: confirm.key,
                    })}>确认{confirm.action === "promote" ? "晋升" : "回滚"}</button>
                </div>
              )}
            </article>
          );
        })}
      </>}
    </section>
  );
}
