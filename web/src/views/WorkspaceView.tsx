import { SelectField } from "../components/SelectField";
import { Money } from "../client/money";
import { Button, Card, PageHeader, Section } from "@earendil-works/elanor-react";
import { RadarSources } from "./RadarSources";
import React, { useEffect, useRef, useState } from "react";
import {
  api,
  type ConnectorsStatus,
  type McpPinsResponse,
  type RoutineItem,
  type RoutineDraftView,
  type SkillBodyDetail,
  type SkillCandidateView,
  type SkillIndexItem,
  type WorkspaceDisclosure,
  type WorkspaceFilesResponse,
} from "../client/api";
import { InlineRoutineDraftCard } from "../components/InlineRoutineDraftCard";
import { SortableTable } from "../components/SortableTable";
import { VaultBrowser } from "./VaultBrowser";
import { WikiSearchPanel } from "./WikiSearchPanel";
import { clearDraft, draftKey, readDraft, writeDraft } from "../client/tab-drafts";
import { WorkspaceFiles } from "./WorkspaceFiles";
import { ResearchPanel, type ResearchNavigation } from "./ResearchPanel";
import { WatchPanel, type WatchNavigation } from "./WatchPanel";
import { ProjectPanel, type SourceReturn } from "./ProjectPanel";
import type { SourceLink } from "../client/projects";

interface WorkspaceViewProps {
  projectId?: string;
  onProject: (id?: string) => void;
  returnLink: SourceReturn;
  openSource: (source: SourceLink) => void;
  continueProject: (id:string,revision:number)=>void;
  principalId: string;
  runtimeEpoch: string;
  onToast: (msg: string) => void;
  onJumpToConversation?: (conversationId: string, target?: { triggerId: string }) => void;
  onOpenAuditLog?: (target: { triggerId: string }) => void;
  onOpenWorkspaceSettings?: () => void;
  settingsOpen: boolean;
  vaultAccess: "standard" | "read" | "none";
  focusSearch: number;
  vaultPath?: string;
  pinRequest?: number;
  research?: ResearchNavigation;
  watch?: WatchNavigation;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({ projectId, onProject, returnLink, openSource, continueProject, vaultAccess, focusSearch, principalId, runtimeEpoch, onToast, onJumpToConversation, onOpenAuditLog, onOpenWorkspaceSettings, settingsOpen, vaultPath, pinRequest, research, watch }) => {
  const [radarVisited, setRadarVisited] = useState(false);
  const [topics, setTopics] = useState(!!projectId);
  const [wikiRequest, setWikiRequest] = useState(0);
  useEffect(() => { setTopics(!!projectId); }, [projectId]);
  const advancedRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (pinRequest && advancedRef.current) {
      advancedRef.current.open = true;
      advancedRef.current.querySelector("[data-mcp-pin-panel]")?.scrollIntoView({ block: "start" });
    }
  }, [pinRequest]);
  const [connectors, setConnectors] = useState<ConnectorsStatus | null>(null);
  const [testResult, setTestResult] = useState<Record<string, unknown> | null>(null);
  const [testing, setTesting] = useState(false);

  const [pins, setPins] = useState<McpPinsResponse>({ servers: [], tools: [] });
  const [skillsHash, setSkillsHash] = useState("");
  const [skills, setSkills] = useState<SkillIndexItem[]>([]);
  const [openedSkill, setOpenedSkill] = useState<SkillBodyDetail | null>(null);

  const [routines, setRoutines] = useState<RoutineItem[]>([]);
  const routineDraft = draftKey(principalId, runtimeEpoch, "", "routine");
  const [routineInput, setRoutineInput] = useState(() => readDraft<string>(routineDraft) ?? "");
  const [routinePreview, setRoutinePreview] = useState<RoutineDraftView | null>(null);
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<WorkspaceDisclosure["files"]>();
  const [inventory, setInventory] = useState<WorkspaceFilesResponse>();

  const loadSequence = useRef(0);
  const loadAll = async () => {
    const sequence = ++loadSequence.current;
    const [cRes, pRes, sRes, rRes, filesRes, inventoryRes] = await Promise.all([
      api.getConnectorsStatus(),
      api.getMcpPins(),
      api.listSkills(),
      api.listRoutines(),
      onOpenWorkspaceSettings ? api.getWorkspaceDisclosure() : undefined,
      onOpenWorkspaceSettings ? api.getWorkspaceFiles() : undefined,
    ]);
    if (sequence !== loadSequence.current) return;
    if (cRes.data.ok) setConnectors(cRes.data.status);
    if (pRes.data.ok) setPins({ servers: pRes.data.servers, tools: pRes.data.tools });
    if (sRes.data.ok) {
      setSkillsHash(sRes.data.skillSetHash);
      setSkills(sRes.data.skills);
    }
    if (rRes.data.ok) setRoutines(rRes.data.routines);
    if (filesRes?.status === 200) setFiles(filesRes.data.files);
    if (inventoryRes?.status === 200) setInventory(inventoryRes.data);
  };

  const showingTasks = Boolean(research?.target || watch?.target);
  useEffect(() => {
    if (!settingsOpen && !showingTasks) void loadAll().catch(() => onToast("无法加载工作台，请检查本机连接。"));
    return () => { loadSequence.current++; };
  }, [settingsOpen, showingTasks]);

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

  if (watch?.target) {
    return <WatchPanel navigation={watch} settingsOpen={settingsOpen} />;
  }
  if (research?.target) {
    return <ResearchPanel navigation={research} settingsOpen={settingsOpen} />;
  }

  return (
    <section
      data-view-panel="workspace"
      className="governance-page custom-scroll"
    >
      <div className="governance-content">
        {!pinRequest && <><PageHeader.Root className="governance-heading">
          <PageHeader.Row className="project-header">
            <PageHeader.Title level={1}>工作台</PageHeader.Title>
            <Button type="button" hierarchy="tertiary" className="btn-framed ml-auto"
              data-action="open-topics" aria-expanded={topics} onClick={() => { if (topics) onProject(); setTopics(!topics); }}>我的项目</Button>
            {research && <Button type="button" hierarchy="tertiary" className="btn-framed"
              data-action="open-research" onClick={() => research.onTarget("list")}>研究任务</Button>}
            {watch && <Button type="button" hierarchy="tertiary" className="btn-framed"
              data-action="open-watch" onClick={() => watch.onTarget("list")}>关注与复查</Button>}
          </PageHeader.Row>
        </PageHeader.Root>
        {topics && <ProjectPanel key={principalId} vault={vaultAccess === "standard"} initialId={projectId}
          restrictions={{
            ...(!research && { research: "当前身份无法打开研究任务。" }),
            ...(!watch && { watch: "当前身份无法打开关注记录。" }),
            ...(!onOpenWorkspaceSettings && { wiki: "当前身份无法浏览知识库文件。" }),
            ...(vaultAccess === "none" && { material: "请先连接知识库。", wiki: "请先连接知识库。" }),
          }}
          onSelect={onProject} openSource={source => {
            if (source.kind === "wiki") setWikiRequest(n => n + 1);
            openSource(source);
          }} returnLink={returnLink} continueProject={continueProject} />}

        {onOpenWorkspaceSettings && (
          <>
            {vaultAccess === "standard" && <WikiSearchPanel settingsOpen={settingsOpen} focusRequest={focusSearch} />}
            {vaultAccess !== "none" ? <VaultBrowser key={wikiRequest} selectedPath={vaultPath}
              focusSelection={wikiRequest > 0 && !projectId} /> :
              <p className="text-sm text-muted">绑定知识库后，可在这里浏览资料和检索 Wiki 正文。</p>}
          </>
        )}

        {onOpenWorkspaceSettings && (
          <WorkspaceFiles inventory={inventory} disclosure={files} openSettings={onOpenWorkspaceSettings} refresh={loadAll} toast={onToast} />
        )}

        {onOpenWorkspaceSettings && vaultAccess === "standard" && (
          <details className="rounded-xl border border-line bg-canvas p-4" data-radar-section
            onToggle={event => { if (event.currentTarget.open) setRadarVisited(true); }}>
            <summary className="cursor-pointer text-sm font-semibold text-ink">雷达源与网页哨兵配置</summary>
            <div className="mt-3">
              {radarVisited && <RadarSources onToast={onToast} />}
            </div>
          </details>
        )}

        {vaultAccess === "standard" && <p className="text-xs text-muted">雷达与网页哨兵收集资料，早报汇总当天内容。
          {watch && "要复查某项决定，请用「关注与复查」。"}例程用于定时执行任务。</p>}
        </>}
        {!!pinRequest && <h1>高级设置 · 工具、技能与例程</h1>}
        <details ref={advancedRef} className="rounded-xl border border-line bg-canvas p-4" data-advanced-workspace open={onOpenWorkspaceSettings ? undefined : true}>
          <summary className="cursor-pointer text-sm font-semibold text-ink">高级设置 · 连接器、技能与定时例程</summary>
          <div className="mt-3 space-y-4">

        {/* 1. Read-Only Connectors & Connectivity Test */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">连接配置只读状态与连通性测试</h3>
            <Button hierarchy="tertiary"
              type="button"
              data-action="test-all-connectors"
              disabled={testing}
              onClick={() => void handleTestConnectivity("all")}
              className="px-3 py-1.5 rounded-lg bg-solid hover:bg-solid-hover text-on-solid text-xs font-medium disabled:opacity-40"
            >
              {testing ? "探测中..." : "测试连通性"}
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Gmail Host Adapter */}
            <Card data-connector-card="gmail" className="bg-canvas border border-line rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-ink">Gmail 宿主适配器</div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-filled text-ink border border-line">
                  Host Adapter（非 MCP）
                </span>
              </div>
              <div className="text-xs text-muted space-y-1">
                <div>读取范围：{connectors?.gmail.readScope ?? "-"}</div>
                <div>发送策略：{connectors?.gmail.writePolicy ?? "-"}</div>
                <div className="font-mono text-[11px] text-muted">
                  IMAP: {connectors?.gmail.imapHost ?? "未配置"} ({connectors?.gmail.imapMode ?? "-"}) · SMTP:{" "}
                  {connectors?.gmail.smtpHost ?? "-"} ({connectors?.gmail.smtpTlsMode ?? "none"})
                </div>
              </div>
              <Button hierarchy="tertiary"
                type="button"
                data-action="test-gmail"
                disabled={testing}
                onClick={() => void handleTestConnectivity("gmail")}
                className="text-xs px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-surface text-ink"
              >
                测试 Gmail 连通性
              </Button>
            </Card>

            {/* GitHub MCP */}
            <Card data-connector-card="github-mcp" className="bg-canvas border border-line rounded-xl p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-semibold text-sm text-ink">GitHub MCP 连接器</div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    connectors?.githubMcp.connected
                      ? "bg-positive-surface text-positive border-line"
                      : "bg-filled text-muted border-line"
                  }`}
                >
                  {connectors?.githubMcp.connected ? "已连接 · Pin 生效" : "未连接"}
                </span>
              </div>
              <div className="text-xs text-muted space-y-1">
                <div>
                  运行模式：{connectors?.githubMcp.readOnlyMode ? "纯只读 (readOnlyMode=1)" : "受控读写 (按正向白名单)"}
                  {connectors?.githubMcp.admissionPaused ? " · 准入已暂停" : ""}
                </div>
                <div className="font-mono text-[11px] text-muted">
                  Server: {connectors?.githubMcp.serverId ?? "-"} · Binary SHA-256:{" "}
                  {connectors?.githubMcp.binarySha256Prefix ?? "-"}
                </div>
                <div>写白名单条目：{connectors?.githubMcp.writeAllowlistCount ?? 0} 条</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button hierarchy="tertiary"
                  type="button"
                  data-action="test-github-mcp"
                  disabled={testing}
                  onClick={() => void handleTestConnectivity("github_mcp")}
                  className="text-xs px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-surface text-ink"
                >
                  测试 GitHub MCP
                </Button>
                <Button hierarchy="tertiary"
                  type="button"
                  data-action="recheck-mcp-pins"
                  onClick={async () => {
                    const r = await api.recheckMcpPins();
                    onToast(r.data.ok ? "已重新核对工具指纹" : `重检失败: ${r.data.error}`);
                    await loadAll();
                  }}
                  className="text-xs px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-surface text-ink"
                >
                  重新核对工具指纹
                </Button>
              </div>
            </Card>
          </div>

          {testResult && (
            <pre
              data-connectivity-result
              className="text-xs font-mono bg-solid text-positive rounded-xl p-3 overflow-x-auto"
            >
              {JSON.stringify(testResult, null, 2)}
            </pre>
          )}
        </div>

        {/* 2. MCP Tool Pins Table */}
        <div className="space-y-3" data-mcp-pin-panel>
          <h3 className="text-sm font-semibold text-ink">外部工具核准记录</h3>
          {pins.servers.length > 0 && <ul className="rounded-xl border border-line divide-y divide-line">
            {pins.servers.map((server) => <li key={server.serverId} data-mcp-server-summary={server.serverId} className="p-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-all">{server.displayName ?? server.serverId}</strong>
                <span className={server.connected ? "text-positive" : "text-muted"}>{server.connected ? "已连接" : "未连接"}</span>
              </div>
              <p className="break-all font-mono text-muted">SHA-256 {server.executableSha256 ?? server.executableSha256Prefix}</p>
              {!server.connected && server.connectionCode && <p role="status" className="break-all text-caution">{server.connectionCode}</p>}
            </li>)}
          </ul>}
          <div className="bg-canvas border border-line rounded-xl divide-y divide-line">
            {pins.tools.length === 0 ? (
              <div className="p-4 text-xs text-muted">暂无已登记 MCP 工具指纹</div>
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
                      <span className="font-mono font-semibold text-ink break-all">
                        {t.serverId} / {t.toolName}
                      </span>
                      <span
                        className={`whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          t.state === "APPROVED"
                            ? "bg-positive-surface text-positive border-line"
                            : t.state === "QUARANTINED"
                              ? "bg-caution-surface text-caution border-line"
                              : "bg-critical-surface text-critical border-line"
                        }`}
                      >
                        {t.state}
                      </span>
                      {t.drifted && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-caution-surface text-caution border border-line">
                          定义已漂移 · 需审阅新指纹
                        </span>
                      )}
                    </div>
                    <div className="text-muted break-all">{t.description || "(无描述)"} {t.readOnly !== undefined && (t.readOnly ? "· 只读" : "· 写入需审批")}</div>
                    <div className="font-mono text-[10px] text-muted break-words">
                      observed_sha256: <code className="break-all">{t.observedSchemaSha256}</code>
                      {t.drifted ? <> (pinned: <code className="break-all">{t.pinnedSchemaSha256.slice(0, 16)}</code>)</> : ""}
                      {t.reason ? ` · ${t.reason}` : ""}
                    </div>
                    <details className="pt-1">
                      <summary className="cursor-pointer text-[11px] font-medium text-accent hover:underline">
                        审阅完整规范化工具定义 (canonical_def_json)
                      </summary>
                      <pre
                        data-mcp-pin-canonical-def={`${t.serverId}:${t.toolName}`}
                        className="mt-1.5 p-2 rounded-lg bg-surface border border-line font-mono text-[10px] text-ink overflow-x-auto whitespace-pre-wrap break-all"
                      >
                        {t.canonicalDefJson}
                      </pre>
                    </details>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {t.state !== "APPROVED" && (
                      <Button hierarchy="tertiary"
                        type="button"
                        data-action="approve-mcp-pin"
                        disabled={t.presentInLastList === false || (t.readOnly === false && pins.servers.find((server) => server.serverId === t.serverId)?.readOnlyMode)}
                        onClick={async () => {
                          const r = await api.approveMcpPin(t.serverId, t.toolName, {
                            expectedSchemaSha256: t.observedSchemaSha256,
                            expectedCanonicalDefJson: t.canonicalDefJson,
                          });
                          onToast(r.data.ok ? `已按审阅指纹核准 ${t.toolName}` : `核准失败: ${r.data.error ?? r.data.code}`);
                          await loadAll();
                        }}
                        className="workspace-touch px-2.5 py-1 rounded-md bg-solid text-on-solid text-xs disabled:bg-filled disabled:text-muted disabled:border disabled:border-line disabled:opacity-100"
                      >
                        按审阅指纹核准
                      </Button>
                    )}
                    {t.state !== "REVOKED" && (
                      <Button hierarchy="tertiary"
                        type="button"
                        data-action="revoke-mcp-pin"
                        onClick={async () => {
                          const r = await api.revokeMcpPin(t.serverId, t.toolName);
                          onToast(r.data.ok ? `已撤销 ${t.toolName}` : `撤销失败: ${r.data.error}`);
                          await loadAll();
                        }}
                        className="workspace-touch px-2.5 py-1 rounded-md border border-line bg-critical-surface text-critical text-xs"
                      >
                        撤销执行资格
                      </Button>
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
            <h3 className="text-sm font-semibold text-ink">技能与访问范围</h3>
            <span className="font-mono text-[11px] text-muted">
              <details><summary>技术详情</summary>{skillsHash ? skillsHash.slice(0, 16) : "-"}</details>
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {skills.map((s) => (
              <div
                key={s.skillId}
                data-skill-card={s.skillId}
                className="bg-canvas border border-line rounded-xl p-4 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    {s.skillId === "weekly-brief-helper" ? "周报与里程碑核对" : s.name} (v{s.version})
                  </span>
                  <span
                    className={`whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      s.state === "ACTIVE"
                        ? "bg-positive-surface text-positive border-line"
                        : "bg-critical-surface text-critical border-line"
                    }`}
                  >
                    {s.state}
                  </span>
                </div>
                <div className="text-muted">{s.skillId === "weekly-brief-helper" ? "核对邮件和代码仓库的里程碑变动，生成进度回复草稿和周报。" : s.summary}</div>
                <div className="text-[11px] text-muted">
                  可审阅脚本数 {s.scriptCount} · 可用版本: {s.versions.map((v) => `v${v}`).join(", ")}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button hierarchy="tertiary"
                    type="button"
                    data-action="inspect-skill"
                    disabled={s.state !== "ACTIVE"}
                    onClick={() => void handleOpenSkill(s.skillId)}
                    className="px-2.5 py-1 rounded-md border border-line bg-canvas hover:bg-surface text-ink disabled:opacity-40"
                  >
                    按需披露 L2/L3
                  </Button>
                  {s.state === "ACTIVE" ? (
                    <Button hierarchy="tertiary"
                      type="button"
                      data-action="revoke-skill"
                      onClick={async () => {
                        await api.revokeSkill(s.skillId);
                        setOpenedSkill(null);
                        onToast(`已立即撤销技能 ${s.skillId}`);
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-md border border-line bg-critical-surface text-critical"
                    >
                      撤销技能
                    </Button>
                  ) : (
                    <Button hierarchy="tertiary"
                      type="button"
                      onClick={async () => {
                        await api.activateSkillVersion(s.skillId, s.version);
                        onToast(`已重新启用 ${s.skillId} v${s.version}`);
                        await loadAll();
                      }}
                      className="px-2.5 py-1 rounded-md bg-solid text-on-solid"
                    >
                      重新启用
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {openedSkill && (
            <div data-skill-disclosure-panel className="bg-canvas border border-line rounded-xl p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink">
                  技能说明 · {openedSkill.name} v{openedSkill.version} (sha: {openedSkill.bodySha256.slice(0, 12)})
                </span>
                <Button hierarchy="tertiary"
                  type="button"
                  onClick={() => setOpenedSkill(null)}
                  className="text-muted hover:text-ink"
                >
                  关闭
                </Button>
              </div>
              <pre className="whitespace-pre-wrap bg-surface border border-line rounded-lg p-3 font-sans leading-relaxed">
                {openedSkill.body}
              </pre>
              {openedSkill.scripts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-ink">人工审阅脚本（无网沙箱独立授权执行）</div>
                  {openedSkill.scripts.map((sc) => (
                    <div key={sc.scriptId} className="p-2.5 rounded-lg bg-surface border border-line font-mono text-[11px]">
                      <div className="font-semibold text-ink">
                        {sc.name} ({sc.runtime}) · 审阅人: {sc.reviewedBy}
                      </div>
                      <details><summary>技术详情</summary>{sc.scriptSha256}</details>
                      <div className="font-sans text-muted mt-0.5">{sc.description}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

          </div>
        {/* 4. Natural Language Routines */}
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-ink">定时例程 · 每 30 秒检查一次</h3>
          <div className="bg-canvas border border-line rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                data-routine-input
                value={routineInput}
                onChange={(e) => {
                  setRoutineInput(e.target.value);
                  writeDraft(routineDraft, e.target.value);
                }}
                placeholder="例如：每周五 17:00 汇总本周邮件与仓库进度生成周报草稿，周末跳过"
                className="flex-1 rounded-lg border border-line px-3 py-2 text-xs focus:border-solid focus:outline-none"
              />
              <Button hierarchy="tertiary"
                type="button"
                data-action="preview-routine"
                disabled={busy || !routineInput.trim()}
                onClick={() => void handlePreviewRoutine()}
                className="px-4 py-2 rounded-lg bg-solid hover:bg-solid-hover text-on-solid text-xs font-medium shrink-0 disabled:opacity-40"
              >
                生成确认预览
              </Button>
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
                      clearDraft(routineDraft);
                      await loadAll();
                    } else if (updated) {
                      setRoutinePreview(updated);
                    }
                  }} />
                <Button hierarchy="tertiary" type="button" className="mt-2 text-xs text-muted underline" onClick={() => setRoutinePreview(null)}>关闭草稿</Button>
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            {routines.length === 0 ? (
              <div className="bg-canvas border border-line rounded-xl p-4 text-xs text-muted">
                暂无已启用例程
              </div>
            ) : (
              routines.map((r) => (
                <div
                  key={r.routineId}
                  data-routine-card={r.routineId}
                  className="bg-canvas border border-line rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{r.name}</span>
                      <span
                        className={`whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          r.enabled
                            ? "bg-positive-surface text-positive border-line"
                            : "bg-filled text-muted border-line"
                        }`}
                      >
                        {r.enabled ? "计划已启用" : r.lastStatus === "PAUSED" ? "已暂停" : "计划已结束"}
                      </span>
                      {r.lastStatus && (
                        <span className="font-mono text-[10px] text-muted">最近状态: {r.lastStatus}</span>
                      )}
                    </div>
                    <div className="text-muted">
                      下次运行：{r.nextRunLocalText ?? "无（一次性或已暂停）"} · 时区：{r.timezone}
                    </div>
                    {r.lastResultSummary && <div className="text-muted">最近结果：{r.lastResultSummary}</div>}
                    {r.consecutiveFailures > 0 && <div className="text-critical break-words" data-routine-failure-streak>
                      连续失败 {r.consecutiveFailures} 次{r.latestError ? ` · ${r.latestError}` : ""}
                    </div>}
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
                            className="flex flex-wrap items-center gap-2 text-[11px] text-muted bg-surface border border-line rounded px-2 py-1"
                          >
                            <span className="font-mono font-semibold">#{trig.runNumber ?? 1}</span>
                            <span>{trig.state}</span>
                            <span>计划 {new Date(trig.scheduledInstantUtc).toLocaleString(undefined, { timeZone: r.timezone })}</span>
                            {trig.actualFiredAt != null && <span>触发 {new Date(trig.actualFiredAt).toLocaleString(undefined, { timeZone: r.timezone })}</span>}
                            {trig.resultSummary && <span className="truncate max-w-[220px]">{trig.resultSummary}</span>}
                            {trig.conversationId && onJumpToConversation && (
                              <Button hierarchy="tertiary"
                                type="button"
                                onClick={() => onJumpToConversation(trig.conversationId!, { triggerId: trig.triggerId })}
                                className="ml-auto text-accent hover:underline font-medium"
                              >
                                本次运行
                              </Button>
                            )}
                            {onOpenAuditLog && (
                              <Button hierarchy="tertiary" type="button" onClick={() => onOpenAuditLog({ triggerId: trig.triggerId })} className="text-accent hover:underline">
                                本次记录
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.lastConversationId && onJumpToConversation && (
                      <Button hierarchy="tertiary"
                        type="button"
                        data-action="open-routine-result"
                        onClick={() => onJumpToConversation(r.lastConversationId!)}
                        className="px-2.5 py-1.5 rounded-lg border border-line bg-accent-surface hover:bg-accent-surface text-accent"
                      >
                        打开结果会话 #{r.lastConversationId}
                      </Button>
                    )}
                    {r.enabled ? (
                      <Button hierarchy="tertiary"
                        type="button"
                        data-action="pause-routine"
                        onClick={async () => {
                          await api.pauseRoutine(r.routineId);
                          onToast("已暂停例程");
                          await loadAll();
                        }}
                        className="px-3 py-1.5 rounded-lg border border-line bg-canvas hover:bg-surface text-ink"
                      >
                        暂停
                      </Button>
                    ) : (
                      <Button hierarchy="tertiary"
                        type="button"
                        data-action="resume-routine"
                        onClick={async () => {
                          const res = await api.resumeRoutine(r.routineId, true);
                          onToast(res.data.ok ? "已确认并恢复例程" : `恢复受阻: ${res.data.error}`);
                          await loadAll();
                        }}
                        className="px-3 py-1.5 rounded-lg bg-solid text-on-solid"
                      >
                        确认恢复
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
        </details>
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
  const button = "rounded-md border border-line px-3 py-1.5 text-xs disabled:opacity-50";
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
    <Section.Root aria-labelledby="skill-candidates-title" data-skill-candidates className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="skill-candidates-title" className="text-sm font-semibold text-ink">技能候选与影子回放</h3>
        <Button hierarchy="tertiary" type="button" className={button} onClick={() => void load().catch(() => setNotice("技能候选暂不可读。"))} disabled={busy}>刷新状态</Button>
      </div>
      {notice && <p role="status" className="text-xs text-ink">{notice}</p>}
      {data?.ok && <>
        <div className="replay-selectors flex flex-wrap items-end gap-2">
          <label className="min-w-0 max-w-full text-xs">来源运行
            <SelectField className="mt-1 block w-full min-w-44 max-w-full rounded border border-line px-2 py-2 pr-8" value={runId} onChange={(e) => setRunId(e.target.value)}>
              <option value="">选择已结束运行</option>
              {data.runs.map((run, i) => <option key={run.runId} value={run.runId}>第 {i + 1} 次 · {run.status === "DONE" ? "完成" : "失败"}</option>)}
            </SelectField>
          </label>
          <label className="min-w-0 max-w-full text-xs">目标技能
            <SelectField className="mt-1 block w-full min-w-44 max-w-full rounded border border-line px-2 py-2 pr-8" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
              <option value="">选择技能</option>
              {skills.filter((skill) => skill.state === "ACTIVE").map((skill) => <option key={skill.skillId} value={skill.skillId}>{skill.skillId === "weekly-brief-helper" ? "周报与里程碑核对" : skill.name}</option>)}
            </SelectField>
          </label>
          <Button hierarchy="tertiary" type="button" className={button} disabled={busy || !runId || !skillId}
            onClick={() => void operate("create", { runId, skillId })}>生成草稿</Button>
        </div>
        {!data.replayAvailable && <p className="text-xs text-muted">本机影子模型当前不可用。</p>}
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
            <article key={candidateId} data-candidate-id={candidateId} className="space-y-2 break-words rounded-xl border border-line bg-canvas p-3 text-xs">
              <h4 className="font-semibold">{candidate.skillId} · 修订 {candidate.revision}</h4>
              <p>{candidateStates[candidate.state]} · 当前 v{candidate.activeVersion}{candidate.revoked ? " · 已撤销" : ""}</p>
              <p className="text-muted">来源 {candidate.sourceRunId}{candidate.originalToolCalls !== null && ` · 原运行调用 ${candidate.originalToolCalls} 次`}</p>
              {candidate.body === null ? <p>当前披露权限不足，已隐藏正文、原运行步骤与回放对比。</p> : <label className="block">候选正文
                <textarea data-candidate-body className="mt-1 block w-full rounded border border-line p-2" rows={5}
                  maxLength={12000} readOnly={!editable} value={body}
                  onChange={(event) => setEdits({ ...edits, [candidateId]: { body: event.target.value, digest: draft?.digest ?? digest } })} />
              </label>}
              {candidate.steps.length > 0 && <details className="rounded bg-surface p-2">
                <summary className="cursor-pointer">原运行步骤</summary>
                <ol className="mt-1 list-decimal pl-5">
                  {candidate.steps.map((step) => <li key={step.step}>{step.toolClass} · {{
                    ok: "成功", failed: "失败", unknown: "未知",
                  }[step.code] ?? "未知"}</li>)}
                </ol>
              </details>}
              {candidate.shadowRuns.map((run) => (
                <p className="rounded bg-surface p-2" key={run.runId}>
                  合成回放 · {shadowStates[run.state] ?? run.state}
                  {run.comparison && ` · 预期 ${run.comparison.expected} 次，实际 ${run.comparison.calls} 次，成功 ${run.comparison.success} 次，失败 ${run.comparison.failed} 次`}
                </p>
              ))}
              {candidate.shadowBatches.map((batch) => (
                <SortableTable key={batch.batchId} label="配对影子回放" className="shadow-comparison rounded border border-line"
                  caption={`配对回放 · 对照 v${batch.controlVersion} · ${batch.state === "COMPLETED" ? "已完成" : batch.state === "RUNNING" ? "运行中" : "待核对"}`}
                  columns={["历史运行", "分支", "步骤", "失败率", "用时", "预算占用"].map((label) => ({ label }))}
                  rows={batch.pairs.flatMap((pair) => (["control", "treatment"] as const).map((variant) => {
                    const metric = pair[variant];
                    return { id: pair.runId + variant, cells: [
                      { value: pair.runId, content: pair.runId.slice(0, 16), title: pair.recordingSha256 },
                      { value: variant === "control" ? "对照" : "候选" }, { value: metric?.calls, content: metric?.calls ?? "—" },
                      { value: metric?.failureRate, content: metric ? (metric.failureRate * 100).toFixed(0) + "%" : "—" },
                      { value: metric?.elapsedMs, content: metric ? metric.elapsedMs + " ms" : "—" },
                      { value: metric?.costMu, content: metric ? <><Money mu={metric.costMu} />{metric.heldMu ? <>（临时预留 <Money mu={metric.heldMu} />）</> : null}</> : "—" },
                    ] };
                  }))} />
              ))}
              {editable && candidate.body !== null && data.draftingAvailable && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-40 flex-1">改进提示
                    <input className="mt-1 block w-full rounded border border-line px-2 py-1.5"
                      value={hint} maxLength={300} onChange={(event) => setHints({ ...hints, [candidateId]: event.target.value })} />
                  </label>
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy || dirty || !hint.trim()}
                    onClick={() => void operate("draft", { candidateId, digest, hint })}>AI 辅助起草修订</Button>
                </div>
              )}
              {editable && candidate.body !== null && data.batchAvailable && (
                <details className="rounded border border-line p-2">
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
                          <span title={run.runId}>运行 {run.runId.slice(-6)} · {run.status === "DONE" ? "已完成" : "失败"}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy || dirty || selected.length < 3}
                    onClick={() => void operate("batch", { candidateId, digest, runIds: selected })}>运行 A/B 回放</Button>
                </details>
              )}
              {data.canManage && candidate.state === "SHADOW_VERIFIED" && !candidate.eligible && <p>当前通过回执待核对。</p>}
              <div className="flex flex-wrap gap-2">
                {editable && candidate.body !== null && <>
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy || !dirty}
                    onClick={() => void operate("edit", { candidateId, digest: draft?.digest ?? digest, body })}>保存修订</Button>
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy || dirty || replaying || !data.replayAvailable}
                    onClick={() => void operate("replay", { candidateId, digest })}>运行影子回放</Button>
                </>}
                {candidate.eligible && <Button hierarchy="tertiary" type="button" className={button} disabled={busy || dirty}
                  onClick={() => setConfirm({ candidate, action: "promote", key: crypto.randomUUID() })}>晋升…</Button>}
                {data.canManage && candidate.state === "PROMOTED" && candidate.promotedVersion === candidate.activeVersion &&
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy}
                    onClick={() => setConfirm({ candidate, action: "rollback", key: crypto.randomUUID() })}>回滚…</Button>}
              </div>
              {confirm?.candidate.candidateId === candidateId && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-caution-surface p-2">
                  <p>{confirm.action === "promote"
                    ? `确认从在线 v${confirm.candidate.activeVersion} 晋升为新版本？`
                    : `确认从 v${confirm.candidate.activeVersion} 回滚到 v${confirm.candidate.previousVersion}？`}</p>
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy} onClick={() => setConfirm(undefined)}>取消</Button>
                  <Button hierarchy="tertiary" type="button" className={button} disabled={busy || dirty}
                    onClick={() => void operate(confirm.action, {
                      candidateId, digest: confirm.candidate.digest, expectedVersion: confirm.candidate.activeVersion,
                      operationKey: confirm.key,
                    })}>确认{confirm.action === "promote" ? "晋升" : "回滚"}</Button>
                </div>
              )}
            </article>
          );
        })}
      </>}
    </Section.Root>
  );
}
