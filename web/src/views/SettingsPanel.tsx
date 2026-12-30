import { ReadinessPanel } from "../components/ReadinessPanel";
import { probeConnector } from "../client/connector-probe";
import { SelectField } from "../components/SelectField";
import { ChatMarkdown } from "../components/ChatMarkdown";
import { currencyInput, Money, useMoney } from "../client/money";
import { Button, Card, Modal } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { ArrowBackIcon } from "@earendil-works/elanor-icons-react/arrow-back";
import { Sheet, usePhoneLayout } from "../components/Sheet";
import { useEffect, useRef, useState } from "react";
import {
  api, extractPlainMessageText, type ConnectorsStatus, type OperatorDisclosure, type ModelThinkingLevel, type OperatorPreferences, type OperatorSettingsResponse, type WorkspaceDisclosure,
} from "../client/api";
import { AccountConnectionForm } from "./AccountConnectionForm";
import { WebSearchSettings } from "./WebSearchSettings";
import { WorkspaceDirectoryPicker } from "./WorkspaceDirectoryPicker";
import { CustomMcpSettings } from "./CustomMcpSettings";

const action = "rounded-lg border border-line bg-canvas px-3 py-2 text-xs font-medium text-ink hover:border-muted disabled:opacity-50";
const primary = "rounded-lg bg-solid px-4 py-2 text-xs font-semibold text-on-solid hover:bg-solid-hover disabled:opacity-40";
const lines = (value: string) => value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const field = "font-normal w-full min-w-0 rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none";
const card = "rounded-xl border border-line bg-canvas p-4";
const detail = "rounded-lg bg-surface px-3 py-2.5";

type Section = "models" | "connectors" | "persona" | "workspace";
export type SettingsTarget = Section | "privacy-router" | "privacy-worker" | { reference: string };
type Connector = "gmail" | "github_mcp";

function Credential({ configured, synthetic }: { configured?: boolean; synthetic?: boolean }) {
  return (
    <span className={`rounded-full px-2 py-1 text-xs font-medium ${configured || synthetic ? "bg-positive-surface text-positive" : "bg-filled text-muted"}`}>
      {synthetic ? "本地替身" : configured ? "凭据已配置" : "凭据未配置"}
    </span>
  );
}

export function SettingsPanel({ onWorkspaceSaved, onBudgetRefresh, onClose, dayLimitMu, onOpenConversation, onOpenPins, initialSection = "models" }: {
  onWorkspaceSaved: (vaultChanged: boolean) => void;
  onBudgetRefresh: () => Promise<void>;
  onClose: () => void;
  dayLimitMu: number;
  onOpenConversation: (id: string) => void;
  onOpenPins: () => void;
  initialSection?: SettingsTarget;
}) {
  const phone = usePhoneLayout();
  const [jump, setJump] = useState(0);
  const [sectionIndex, setSectionIndex] = useState(false);
  const privacy = initialSection === "privacy-router" || initialSection === "privacy-worker";
  const [section, setSection] = useState<Section>(privacy || typeof initialSection === "object" ? "workspace" : initialSection);
  const [connector, setConnector] = useState<Connector | null>(null);
  const [state, setState] = useState<OperatorSettingsResponse | null>(null);
  const [connections, setConnections] = useState<ConnectorsStatus | null>(null);
  const [limits, setLimits] = useState({ router: "", worker: "" });
  const money = useMoney();
  const [exchangeRate, setExchangeRate] = useState(String(money.rate));
  const [workspace, setWorkspace] = useState({ root: "", read: "", write: "", task: "", day: "" });
  const [workspaceDisclosure, setWorkspaceDisclosure] = useState<WorkspaceDisclosure | null>(null);
  const [browsingWorkspace, setBrowsingWorkspace] = useState(false);
  const [vaultRoot, setVaultRoot] = useState("");
  const [browsingVault, setBrowsingVault] = useState(false);
  const [slotName, setSlotName] = useState<WorkspaceDisclosure["slotName"]>(initialSection === "privacy-worker" ? "worker" : "router");
  const [purpose, setPurpose] = useState<WorkspaceDisclosure["purpose"]>(privacy ? "cognitive" : "conversation");
  const usage = purpose === "conversation" ? "对话与只读工具" : "资料分析、关联、编译与雷达";
  const refreshWorkspaceDisclosure = () => api.getWorkspaceDisclosure(slotName, purpose).then(({ data }) => setWorkspaceDisclosure(data));
  useEffect(() => {
    let active = true;
    setWorkspaceDisclosure(null);
    if (section === "workspace") void api.getWorkspaceDisclosure(slotName, purpose).then(({ data }) => {
      if (active) setWorkspaceDisclosure(data);
    }).catch(() => { if (active) setWorkspaceDisclosure(null); });
    return () => { active = false; };
  }, [section, slotName, purpose]);
  const [thinking, setThinking] = useState<Partial<Record<"router" | "worker", ModelThinkingLevel>>>({});
  const [models, setModels] = useState({ router: "", worker: "" });
  const [mailbox, setMailbox] = useState("");
  const [githubWrites, setGithubWrites] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [notice, setNotice] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState("");
  const [modelTest, setModelTest] = useState<{ message: string; id?: string } | null>(null);
  const modelTestAbort = useRef<AbortController | null>(null);
  const [disclosure, setDisclosure] = useState<OperatorDisclosure | null>(null);
  const [confirmDisclosure, setConfirmDisclosure] = useState(false);
  const [previewPersona, setPreviewPersona] = useState(false);
  const reference = typeof initialSection === "object" ? initialSection.reference : undefined;
  const referenceRow = useRef<HTMLDivElement>(null);
  const [disclosureQuery, setDisclosureQuery] = useState(reference ?? "");
  const [personaText, setPersonaText] = useState("");
  const [personaTemplate, setPersonaTemplate] = useState("");
  const [personaVersion, setPersonaVersion] = useState(0);
  const [personaDestAuthorized, setPersonaDestAuthorized] = useState(false);
  const [personaDestLabel, setPersonaDestLabel] = useState("");

  useEffect(() => {
    return () => modelTestAbort.current?.abort();
  }, []);
  useEffect(() => {
    let alive = true;
    void Promise.all([api.getOperatorSettings(), api.getConnectorsStatus(), api.getPersona()]).then(([info, status, personaRes]) => {
      if (!alive) return;
      if (personaRes.data.ok) {
        setPersonaText(personaRes.data.persona.contentText);
        setPersonaTemplate(personaRes.data.templateText ?? "");
        setPersonaVersion(personaRes.data.persona.version);
        setPersonaDestAuthorized(personaRes.data.destinationAuthorized);
        setPersonaDestLabel(
          personaRes.data.destination
            ? `${personaRes.data.destination.provider}/${personaRes.data.destination.modelId} (${personaRes.data.destination.baseUrl})`
            : "未配置模型目的端",
        );
      }
      if (!info.data.settings || !status.data.ok) {
        setIssue("无法加载设置，请关闭后重试。");
        return;
      }
      const { saved } = info.data.settings;
      setWorkspace({
        root: saved.workspace?.root ?? "", read: saved.workspace?.readPaths.join("\n") ?? "",
        write: saved.workspace?.writePaths.join("\n") ?? "", task: money.input(saved.taskLimitMu), day: money.input(saved.dayLimitMu),
      });
      setVaultRoot(saved.vaultRoot ?? "");
      setThinking({ router: saved.routerThinkingLevel, worker: saved.workerThinkingLevel });
      setState(info.data);
      setConnections(status.data.status);
      setLimits({ router: String(saved.routerMaxTokens), worker: String(saved.workerMaxTokens) });
      setModels({ router: saved.routerModelId, worker: saved.workerModelId });
      setMailbox(saved.gmailMailbox ?? "");
      setGithubWrites(saved.githubWritesEnabled);
    }).catch(() => { if (alive) setIssue("无法连接到本机宿主。"); });
    return () => { alive = false; };
  }, []);

  const settings = state?.settings;
  const revealPrivacy = useRef(privacy || !!reference);
  useEffect(() => {
    if (!revealPrivacy.current || !settings || section !== "workspace") return;
    if (reference && !workspaceDisclosure) return;
    // Focus the file, never the grant or revoke action under a held Enter key.
    const target = referenceRow.current;
    const group = target?.closest("details");
    if (group) group.open = true;
    revealPrivacy.current = false;
    setJump(1);
    const node = target ?? document.getElementById("workspace-section-1");
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: target ? "center" : "start" });
  }, [settings, section, reference, workspaceDisclosure]);
  const savedWorkspace = settings?.saved.workspace;
  const workspaceDirty = workspace.root.trim() !== (savedWorkspace?.root ?? "") ||
    lines(workspace.read).join("\n") !== (savedWorkspace?.readPaths ?? []).join("\n") ||
    lines(workspace.write).join("\n") !== (savedWorkspace?.writePaths ?? []).join("\n");
  const credentials = state?.credentials;
  const accounts = state?.connections;
  const pending = settings?.pendingRestart || accounts?.pendingRestart;
  const disclosureKind = connector === "github_mcp" ? "github" : connector;

  useEffect(() => {
    setDisclosure(null);
    setConfirmDisclosure(false);
    if (!disclosureKind) return;
    let alive = true;
    void api.getOperatorDisclosure(disclosureKind).then(({ data }) => {
      if (alive) setDisclosure(data);
    }).catch(() => { if (alive) setDisclosure(null); });
    return () => { alive = false; };
  }, [disclosureKind]);

  async function updateDisclosure() {
    if (!disclosureKind || !disclosure?.confirmation) return;
    setBusy(true);
    setIssue("");
    try {
      const { data } = await api.updateOperatorDisclosure(disclosureKind, !disclosure.granted, disclosure.confirmation);
      if (!data.ok) throw new Error("authorization_failed");
      setDisclosure({ ...disclosure, granted: data.granted });
      setConfirmDisclosure(false);
    } catch {
      setIssue("授权未变更。请重新打开设置，核对当前读取范围与模型地址。");
    } finally {
      setBusy(false);
    }
  }

  function modelWarning(reason: string) {
    if (reason === "settings_busy") return "配置正在保存或应用，请先核对当前生效项。";
    if (reason === "connection_authorization_required") return "请先核对接收方和授权范围，再勾选授权。";
    if (reason === "invalid_credential") return "请重新填写凭据，检查空格、换行及长度。";
    if (reason === "credential_protection_unavailable") return "本机凭据保护不可用，无法保管密钥。";
    if (reason === "connection_save_failed") return "本机未能保存或应用配置。请重新打开设置核实生效项，尚未测试连接。";
    if (reason === "invalid_connection") return "接入字段无效，请核对地址、模型和限额。";
    if (reason === "model_endpoint_changed") return "模型地址已变更，请重新选择目录中的地址。";
    if (reason === "model_price_missing") return "当前目录缺少完整费率，请重新选择模型。";
    if (reason === "model_window_too_small") return "模型窗口已缩小，请降低输出上限或重新选择模型。";
    if (reason === "unverified_model_profile") return "该组合无法通过当前模型目录校验。请重新选择供应商、模型和地址。";
    return "";
  }

  async function saveConnection(fields: Record<string, unknown>) {
    setBusy(true);
    setIssue("");
    setNotice("");
    try {
      const { data } = await api.saveOperatorConnection(fields);
      if (!data.ok) {
        const message = modelWarning(data.error ?? "");
        setIssue(data.error === "model_endpoint_blocked" ? "模型端点无法解析或指向受限网络地址。" :
          data.error === "github_binary_unavailable" ? "无法准备或校验官方 GitHub MCP 程序，请检查网络后重试。" :
          message || "无法保存接入配置。请检查凭据、授权和读取范围。");
        return false;
      }
      setState(data);
      if (fields.kind==="model") setModelTest(null);
      setNotice(data.connections?.pendingRestart ? "已保存。点击「应用配置」后测试连接。" : "模型接入配置已生效。已保存至本机，尚未测试连接。");
      if (fields.kind === "model" && !data.connections?.pendingRestart) {
        void api.getConnectorsStatus().then((result) => { if (result.data.ok) setConnections(result.data.status); }).catch(() => {});
      }
      return true;
    } catch {
      setIssue("无法连接到本机宿主。");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    setBusy(true);
    setIssue("");
    setNotice("正在重启宿主并连接到控制台…");
    try {
      const { data } = await api.applyOperatorSettings();
      if (!data.ok) throw new Error("apply_failed");
      for (let attempt = 0; attempt < 60; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const response = await api.getOperatorSettings().catch(() => null);
        if (response?.data.ok && !response.data.settings?.pendingRestart && !response.data.connections?.pendingRestart) {
          window.location.reload();
          return;
        }
      }
      setIssue("尚未重新连接。配置已保存，请刷新页面确认状态。");
    } catch {
      setIssue("应用请求未完成，请重试。");
    } finally {
      setNotice("");
      setBusy(false);
    }
  }

  async function verifyRead(target: Connector) {
    setTesting(true);
    setTestResult("");
    try {
      if (target === "gmail") {
        const { data } = await api.testOperatorGmailRead();
        setTestResult(data.ok && data.seenUnchanged ? "只读检查通过，已读标记保持原样。" :
          data.code === "mailbox_empty" ? "文件夹为空。放入一封测试邮件后重试。" :
            data.code === "seen_changed" ? "已读标记在检查期间发生变化，请重试。" : "读取失败，请核对账号、应用专用密码和文件夹。");
      } else {
        const { data } = await api.testOperatorGithubRead();
        setTestResult(data.ok ? "已读取授权分支中的指定文件。" : "读取失败，请检查工具核准状态、PAT 权限、分支和文件路径。");
      }
    } catch {
      setTestResult("读取检查未完成，请重试。");
    } finally {
      setTesting(false);
    }
  }

  async function verifyModel() {
    if (modelTestAbort.current && !modelTestAbort.current.signal.aborted) return;
    const controller = new AbortController();
    modelTestAbort.current = controller;
    setTesting(true);
    setIssue("");
    setModelTest({ message: "正在用合成内容测试普通对话（Router）…" });
    try {
      const { data } = await api.testOperatorModel();
      if (controller.signal.aborted) return;
      if (!data.ok || !data.conversationId) {
        setModelTest({ message: "无法启动模型测试，请检查当前配置。" });
        return;
      }
      const id = data.conversationId;
      for (let attempt = 0; attempt < 40 && !controller.signal.aborted; attempt++) {
        const { data: snapshot } = await api.getSnapshot(id);
        if (controller.signal.aborted) return;
        const denial = snapshot.budgetDenials?.at(-1);
        if (denial) {
          const budget = denial.code.includes("budget");
          setModelTest({ id, message: budget ? "可用预算不足，未发送测试请求。" : "本机拦截了测试请求。请查看测试详情。" });
          return;
        }
        const settled = snapshot.budgetReservations?.filter((item) => item.state === "SETTLED") ?? [];
        const reply = snapshot.messages?.some((message) => message.role === "assistant" && !message.failed && extractPlainMessageText(message.content).trim());
        const pending=snapshot.budgetReservations?.some(item=>item.state==="HELD" || item.state==="CHARGED_BOUND");
        if (snapshot.budgetReservations?.some(item=>item.state==="CHARGED_BOUND")) {
          setModelTest({id,message:"测试费用暂按上界计入。请先核对原记录，避免重复请求。"});
          return;
        }
        if (reply && settled.length && !pending) {
          const actual = settled.reduce((total, item) => total + (item.actual_mu ?? 0), 0);
          setModelTest({ id, message: `普通对话连接成功 · ${new Date().toLocaleString()} · 本次结算 $${(actual / 1_000_000).toFixed(6)}` });
          return;
        }
        if (snapshot.messages?.some((message) => message.failed) &&
          !snapshot.budgetReservations?.some((item) => item.state === "HELD")) {
          setModelTest({ id, message: "模型未返回有效回复。请核对 API 地址与凭据，或查看测试详情。" });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      if (!controller.signal.aborted) setModelTest({ id, message: "测试暂未完成，可打开详情查看最终状态。" });
    } catch {
      if (!controller.signal.aborted) setModelTest({ message: "无法确认原测试结果，请先核对测试会话及预算。不会自动重发。" });
    } finally {
      if (modelTestAbort.current===controller) modelTestAbort.current=null;
      if (!controller.signal.aborted) setTesting(false);
    }
  }

  async function save(patch: Partial<OperatorPreferences>) {
    setBusy(true);
    setIssue("");
    setNotice("");
    try {
      const { data } = await api.updateOperatorSettings(patch);
      if (!data.settings) {
        const issues: Record<string, string> = {
          invalid_settings: "请检查输入值是否在宿主支持的范围内。",
          invalid_workspace: "请选择本机现有目录，并检查白名单中的相对路径。",
          invalid_workspace_root: "请选择可访问且不经过链接的本机目录。",
          invalid_vault_root: "请选择现有的 AegisWiki 目录，并确认它与宿主数据目录分开。",
          vault_managed_workspace_overlap: "请选择与受管 Docker 工作区互不重叠的目录。",
          workspace_write_binding_required: "受管写入需要使用已配置沙箱镜像的工作区。",
          budget_below_model_reservation: "两项预算都不得低于模型单次保守预留上界。",
        };
        setIssue(issues[data.error ?? ""] ?? "保存失败，请重试。");
        return;
      }
      setState(data);
      if ("dayLimitMu" in patch || "taskLimitMu" in patch) void onBudgetRefresh().catch(() => {});
      if ("workspace" in patch) {
        const current = data.settings.saved.workspace;
        setWorkspace(prev => ({ ...prev, root: current?.root ?? "", read: current?.readPaths.join("\n") ?? "",
          write: current?.writePaths.join("\n") ?? "" }));
      }
      if ("vaultRoot" in patch) setVaultRoot(data.settings.active.vaultRoot ?? "");
      const workspaceChanged = "workspace" in patch || "vaultRoot" in patch;
      if (workspaceChanged) {
        onWorkspaceSaved("vaultRoot" in patch);
        await refreshWorkspaceDisclosure().catch(() => setWorkspaceDisclosure(null));
      }
      setThinking({ router: data.settings.saved.routerThinkingLevel, worker: data.settings.saved.workerThinkingLevel });
      if (Object.keys(patch).some((key) => key.startsWith("router") || key.startsWith("worker"))) {
        const status = await api.getConnectorsStatus().catch(() => null);
        if (status?.data.ok) setConnections(status.data.status);
      }
      setNotice(workspaceChanged ? "已保存，工作区治理设置已生效。" :
        data.settings.pendingRestart ? "已保存。点击「应用配置」后生效。" : "已保存，当前运行配置已更新。");
    } catch {
      setIssue("无法连接到本机宿主。");
    } finally {
      setBusy(false);
    }
  }

  async function probe(target: Connector) {
    setTesting(true);
    setTestResult("");
    try {
      setTestResult(await probeConnector(target));
    } finally {
      setTesting(false);
    }
  }

  const routerThinkingChanged = thinking.router !== settings?.saved.routerThinkingLevel;
  const workerThinkingChanged = thinking.worker !== settings?.saved.workerThinkingLevel;
  const routerChanged = Number(limits.router) !== settings?.saved.routerMaxTokens;
  const workerChanged = Number(limits.worker) !== settings?.saved.workerMaxTokens;
  const routerModelChanged = models.router !== settings?.saved.routerModelId;
  const workerModelChanged = models.worker !== settings?.saved.workerModelId;
  const github = connections?.githubMcp;
  const gmail = connections?.gmail;
  const githubLabel = github?.admissionPaused ? "工具准入暂停" :
    github?.connected ? (accounts?.active.github ? "账号已接入" : "设备已连接 MCP") : credentials?.github ? "未连接" : "待配置";
  const gmailLabel = accounts?.active.gmail ? "账号已接入" : gmail?.configured ? "设备已配置" : "待配置";

  const saved = settings?.saved;
  const budgetChanged = (input: string, mu?: number) =>
    input !== money.input(mu) && money.toMu(input) !== mu;
  const dirty = saved ? [
    vaultRoot !== (saved.vaultRoot ?? "") && "知识库",
    (workspace.root !== (saved.workspace?.root ?? "") || workspace.read !== (saved.workspace?.readPaths.join("\n") ?? "") ||
      workspace.write !== (saved.workspace?.writePaths.join("\n") ?? "")) && "工作区",
    (budgetChanged(workspace.task, saved.taskLimitMu) || budgetChanged(workspace.day, saved.dayLimitMu)) && "预算",
    Number(exchangeRate) !== money.rate && "汇率",
  ].filter(Boolean).join("、") : "";
  const closeSettings = () => { if (!dirty || window.confirm("放弃尚未保存的修改？" + dirty)) onClose(); };
  const files = workspaceDisclosure?.files ?? [];
  const disclosureGroups = [
    { label: "本机工作区", rows: files.filter(f => !f.relPath.startsWith("vault:")) },
    { label: "知识库", rows: files.filter(f => f.relPath.startsWith("vault:")) },
  ];
  const sections = ([["models", "模型"], ["connectors", "连接器"], ["persona", "人设"],
    ["workspace", "工作区与预算"]] as const).filter(([id]) => id !== "workspace" || settings?.minimumBudgetMu !== undefined);
  const sectionLabel = sections.find(([id]) => id === section)?.[1] ?? "工作区与预算";
  const sectionPicker = (
    <nav aria-label="设置分类" className="settings-sections">
      {sections.map(([id, label]) => (
        <Button key={id} hierarchy="tertiary" data-settings-section={id} aria-pressed={section === id}
          onClick={() => { setSection(id); setSectionIndex(false); setTestResult(""); setNotice(""); }}>
          {label}<span aria-hidden="true">›</span>
        </Button>
      ))}
      <Button hierarchy="tertiary" data-settings-section="advanced" onClick={() => {
        if (!dirty || window.confirm("放弃尚未保存的修改？" + dirty)) onOpenPins();
      }}>高级 · 工具、技能与例程 ↗</Button>
    </nav>
  );
  const body = (
    <div data-settings-dialog className="settings-layout">
      {(!phone || sectionIndex) && sectionPicker}
      {(!phone || !sectionIndex) && (
        <div className="settings-content custom-scroll">
          <ReadinessPanel />
            <div className="settings-feedback">
            {dirty && <p role="status" className="text-xs text-caution">尚未保存 · {dirty}。请在对应分区保存。</p>}
            {pending && <div data-settings-restart className="mb-4 flex items-center justify-between gap-3 rounded-lg bg-caution-surface px-3 py-2 text-xs text-caution">
              <span>有修改已保存，应用时宿主会短暂重启。</span>
              <Button hierarchy="tertiary" type="button" data-action="apply-settings" className={primary} disabled={busy || testing} onClick={() => void apply()}>应用配置</Button>
            </div>}
            {issue && <p role="alert" className="mb-4 rounded-lg bg-critical-surface px-3 py-2 text-xs text-critical">{issue}</p>}
            {notice && <p role="status" className="mb-4 rounded-lg bg-positive-surface px-3 py-2 text-xs text-positive">{notice}</p>}
            </div>
            {section === "workspace" && settings?.active.vaultRoot !== undefined && (
              <section className={`${card} mb-4 space-y-3 text-xs`} aria-label="知识库与工作区">
                <nav className="settings-jumps flex flex-wrap gap-2" aria-label="工作区分区">
                  {["知识库与工作区", "隐私与送模授权", "模型与预算"].map((label, i) =>
                    <button key={label} type="button" aria-current={jump === i} onClick={() => {
                      setJump(i);
                      const node = document.getElementById("workspace-section-" + i);
                      node?.focus();
                      node?.scrollIntoView({ block: "start" });
                    }}>{label}</button>)}
                </nav>
                <h3 tabIndex={-1} id="workspace-section-0" className="text-sm font-semibold">知识库与工作区</h3>
                <p>Obsidian 知识库保存原典、Wiki 和简报。本机工作区用于对话中读写你指定的项目文件。</p>
                <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void save({ vaultRoot: vaultRoot.trim() || null }); }}>
                  <label className="block">Obsidian Vault 目录
                    <input className={field} value={vaultRoot} placeholder="AegisWiki" onChange={(event) => setVaultRoot(event.target.value)} />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button hierarchy="tertiary" type="button" className={action + " btn-framed"} onClick={() => setBrowsingVault(true)}>选择文件夹</Button>
                    <Button hierarchy="tertiary" type="submit" className={primary} disabled={busy || vaultRoot.trim() === (settings.active.vaultRoot ?? "")}>保存 Vault</Button>
                    {browsingVault && <WorkspaceDirectoryPicker initialPath={vaultRoot.trim() || undefined} onClose={() => setBrowsingVault(false)}
                      onPick={(root) => { setVaultRoot(root); setBrowsingVault(false); }} />}
                  </div>
                  <p className="break-all text-muted">{state?.vaultWarning ? "上次保存的 Vault 无法安全打开，请重新选择。" :
                    settings.active.vaultRoot ? `当前生效目录 ${settings.active.vaultRoot}` : "尚未绑定 Vault。绑定后普通资料可发送至授权模型，私密资料须单独授权，仅本地资料禁止发送。"}</p>
                </form>
              </section>
            )}
            {section === "persona" ? (
              <div data-settings-persona-panel className="space-y-4 text-xs">
                <div className={card + " space-y-3"}>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">个人智能体人设 (SOUL.md)</h3>
                    <span className="font-mono text-xs text-muted">当前版本 v{personaVersion}</span>
                  </div>
                  <p className="text-muted">
                    由所有者维护称呼、语气与协作偏好。修改后将在下一次用户请求生效；既有运行保留其绑定版本。人设文字按业务数据出站治理。
                  </p>
                  <div className={detail + " text-xs text-ink"}>
                    当前模型目的端：<span className="font-mono">{personaDestLabel || "未配置"}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span>{Array.from(personaText).length.toLocaleString()} 字符</span>
                    <Button hierarchy="tertiary" type="button" className={action} onClick={() => setPreviewPersona(!previewPersona)}>
                      {previewPersona ? "编辑" : "Markdown 预览"}
                    </Button>
                    <Button hierarchy="tertiary" type="button" className={action}
                      onClick={() => { setPersonaText(personaTemplate || "请先给出结论，再说明依据和下一步。"); setPreviewPersona(false); }}>填充默认示例</Button>
                  </div>
                  {previewPersona ? <ChatMarkdown text={personaText || "暂无内容。"} /> : <textarea
                    data-persona-textarea
                    rows={6}
                    value={personaText}
                    onChange={(e) => setPersonaText(e.target.value)}
                    placeholder={personaVersion === 0 && personaTemplate ? personaTemplate : "例如：称呼我为 Alex，回复简洁直接，先给结论再给步骤。"}
                    className={field + " font-mono text-xs"}
                  />}
                  <label className="flex items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      data-persona-authorize
                      checked={personaDestAuthorized}
                      onChange={(e) => setPersonaDestAuthorized(e.target.checked)}
                    />
                    <span>授权将此人设文本发送至当前模型目的端</span>
                  </label>
                  <div className="flex items-center justify-end gap-2">
                    <Button hierarchy="tertiary"
                      type="button"
                      data-action="save-persona"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        setIssue("");
                        setNotice("");
                        try {
                          const res = await api.savePersona({
                            expectedVersion:personaVersion,
                            contentText: personaText,
                            authorizeDestination: personaDestAuthorized,
                          });
                          if (res.data.ok) {
                            setPersonaVersion(res.data.persona.version);
                            setPersonaDestAuthorized(res.data.destinationAuthorized);
                            setNotice(`人设已保存至 v${res.data.persona.version}，下一次用户请求生效。`);
                          } else {
                            setIssue(res.data.error ?? "保存人设失败");
                          }
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className={primary}
                    >
                      保存人设
                    </Button>
                  </div>
                </div>
              </div>
            ) : section === "workspace" && settings ? (
              <div className="space-y-5 text-xs">
                <form className={card + " space-y-3"} onSubmit={(event) => {
                  event.preventDefault();
                  if (window.confirm("保存工作区路径和白名单？保存成功后立即生效。")) {
                    void save({ workspace: workspace.root.trim() ? { root: workspace.root.trim(), readPaths: lines(workspace.read), writePaths: lines(workspace.write) } : null });
                  }
                }}>
                  <div className="space-y-2">
                    <label className="block">本机工作区目录
                      <input className={field} value={workspace.root} onChange={(event) => setWorkspace({ ...workspace, root: event.target.value })} />
                    </label>
                    <Button type="button" hierarchy="tertiary" className={`workspace-touch btn-framed ${action}`} data-workspace-browse
                      onClick={() => setBrowsingWorkspace(true)}>选择文件夹</Button>
                    {browsingWorkspace && <WorkspaceDirectoryPicker initialPath={workspace.root.trim() || undefined}
                      onClose={() => setBrowsingWorkspace(false)} onPick={(root) => {
                      setWorkspace({ ...workspace, root });
                      setBrowsingWorkspace(false);
                    }} />}
                  </div>
                  <label className="block">允许读取的相对路径（每行一项，目录以 / 结尾）
                    {workspace.root.trim() && !workspace.read.trim() && <span role="status" className="block rounded-lg bg-caution-surface p-2 text-caution">还没有允许读取的文件。请列出文件或目录，保存后再到隐私分区选择可送模的文件。</span>}
                    <textarea className={field} rows={3} placeholder={"示例：notes.md\n每行一个相对路径"} value={workspace.read} onChange={(event) => setWorkspace({ ...workspace, read: event.target.value })} />
                  </label>
                  <label className="block">写入白名单（每行一项，末尾带 / 的目录仅供网页上传，模型写入需单独配置沙箱和精确文件路径）
                    <textarea className={field} rows={3} placeholder="示例：uploads/" value={workspace.write} onChange={(event) => setWorkspace({ ...workspace, write: event.target.value })} />
                  </label>
                  <div className="workspace-save">
                    <span>{workspace.read.trim() ? "读取范围 · " + lines(workspace.read).length + " 项" : "未允许读取"}</span>
                    <Button hierarchy="tertiary" type="submit" className={primary} disabled={busy || !workspaceDirty}>保存工作区</Button>
                  </div>
                </form>
                <section className={card + " space-y-3"}>
                <h3 tabIndex={-1} id="workspace-section-1" className="text-sm font-semibold">隐私与送模授权</h3>
                <p>知识库文件单独受保护，不计入工作区。对话和后台分析分别授权。</p>
                <div className="flex flex-wrap gap-3">
                  <label>送模用途<SelectField className={field} value={purpose} disabled={busy}
                    onChange={(e) => setPurpose(e.target.value === "conversation" ? "conversation" : "cognitive")}>
                    <option value="conversation">对话与只读工具</option>
                    <option value="cognitive">资料分析、关联、编译与雷达</option>
                  </SelectField></label>
                  <details open={privacy || undefined}><summary>高级 · 选择处理模型</summary><label>模型槽位<SelectField className={field} value={slotName} disabled={busy}
                    onChange={(e) => setSlotName(e.target.value === "router" ? "router" : "worker")}>
                    <option value="router">Router</option>
                    <option value="worker">Worker</option>
                  </SelectField></label></details>
                </div>
                {workspaceDisclosure && !workspaceDisclosure.target && <p>此槽位没有可用的送模目标。</p>}
                {workspaceDisclosure?.target && files.length === 0 && <p>此用途下暂无可用文件。</p>}
                {workspaceDisclosure?.target && workspaceDisclosure.slotName === slotName && workspaceDisclosure.purpose === purpose && disclosureGroups.map(({ label, rows }) => rows.length > 0 && <details key={label} className="space-y-2 border-t border-line pt-3">
                  <summary className="cursor-pointer font-semibold">{label} · 已授权 {rows.filter(f => f.granted && !f.forbidden).length} / 可送模 {rows.filter(f => !f.forbidden).length} 个文件</summary>
                  {rows.some(f => f.forbidden) && <p>另有 {rows.filter(f => f.forbidden).length} 个文件仅限本地，不能发送给模型。</p>}
                  <input aria-label="筛选授权文件" placeholder="筛选文件" type="search" className={field} value={disclosureQuery}
                    onChange={(event) => setDisclosureQuery(event.target.value)} />
                  {label === "本机工作区" && workspaceDisclosure.root && <p className="break-all">当前工作区 {workspaceDisclosure.root}</p>}
                  <p className="break-all">接收模型 {workspaceDisclosure.target!.provider} / {workspaceDisclosure.target!.modelId} · {workspaceDisclosure.target!.baseUrl}</p>
                  {rows.filter((file) => file.relPath.toLowerCase().includes(disclosureQuery.trim().toLowerCase())).map((file) => <div key={file.relPath}
                    ref={file.relPath === reference ? referenceRow : undefined} tabIndex={file.relPath === reference ? -1 : undefined}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg focus:outline-2 focus:outline-accent focus:outline-offset-2">
                    <span className="break-all">{file.relPath} {!file.forbidden && file.managedGrant && !file.granted ? "（当前版本待授权）" : ""}</span>
                    {file.forbidden && <span className="text-muted">禁止发送，仅限本地</span>}
                    {file.forbidden && !file.managedGrant ? null : file.automatic && !file.managedGrant ? <span className="text-muted">由 Standard 档按目录授权</span> : <Button hierarchy="tertiary" className={action} data-workspace-disclosure={file.relPath} disabled={busy || (!file.contentDigest && !file.managedGrant)} onClick={async () => {
                      const authorize = !file.managedGrant;
                      if (authorize && !window.confirm(`授权将「${file.relPath}」的当前版本用于 ${usage}，发送给 ${slotName} · ${workspaceDisclosure.target!.provider} / ${workspaceDisclosure.target!.modelId}（${workspaceDisclosure.target!.baseUrl}）？`)) return;
                      setBusy(true);
                      try {
                        const { data } = await api.updateWorkspaceDisclosure(file.relPath, authorize, file.confirmation, slotName, purpose);
                        await refreshWorkspaceDisclosure();
                        setNotice(data.ok ? (authorize ? "已授权发送此版本。" : "已撤销送模授权。") : "文件或模型已变化，请重新核对。");
                      } catch { setIssue("无法更新工作区送模授权。"); } finally { setBusy(false); }
                    }}>{file.managedGrant ? "撤销送模授权" : "授权发送给模型"}</Button>}
                  </div>)}
                </details>)}
                </section>
                <section className={card + " space-y-3"}>
                <h3 tabIndex={-1} id="workspace-section-2" className="text-sm font-semibold">模型与预算</h3>
                <div className="flex flex-wrap items-end gap-3">
                  <label>显示币种
                    <SelectField aria-label="显示币种" data-setting="display-currency" className={field} value={money.currency} onChange={(event) => {
                      const currency = event.target.value === "USD" ? "USD" : "CNY";
                      money.save({ currency, rate: money.rate });
                      const factor = currency === "CNY" ? money.rate : 1;
                      setWorkspace({ ...workspace, task: currencyInput(money.toMu(workspace.task), factor),
                        day: currencyInput(money.toMu(workspace.day), factor) });
                    }}><option value="CNY">CNY ¥</option><option value="USD">USD $</option></SelectField>
                  </label>
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    const rate = Number(exchangeRate);
                    const task = money.toMu(workspace.task);
                    const day = money.toMu(workspace.day);
                    money.save({ currency: money.currency, rate });
                    if (money.currency === "CNY") setWorkspace({ ...workspace,
                      task: currencyInput(task, rate), day: currencyInput(day, rate) });
                  }}>
                    <label>参考汇率（1 USD 折合 CNY）
                      <input className={field} type="number" min={0.01} max={1000} step="any" required
                        value={exchangeRate} onChange={(event) => setExchangeRate(event.target.value)} />
                    </label>
                    <Button type="submit" hierarchy="secondary">保存显示汇率</Button>
                  </form>
                </div>
                <form className="space-y-3 border-t border-line pt-3" onSubmit={(event) => {
                  event.preventDefault();
                  if (window.confirm("确认更新本机生产任务预算和当日预算上限？")) {
                    const taskLimitMu = money.toMu(workspace.task);
                    const dayLimitMu = money.toMu(workspace.day);
                    if (!Number.isSafeInteger(taskLimitMu) || !Number.isSafeInteger(dayLimitMu)) {
                      setIssue("请输入有效的预算金额。");
                      return;
                    }
                    void save({ taskLimitMu, dayLimitMu });
                  }
                }}>
                  <p>当前模型单次最多预留 <Money mu={settings.minimumBudgetMu ?? 0} />，两项上限都须覆盖该金额。</p>
                  <label className="block">任务预算（{money.symbol}{money.currency === "CNY" ? " · 参考折算" : ""}）
                    <input type="number" min={money.input(settings.minimumBudgetMu)} step="any" required className={field} value={workspace.task} onChange={(event) => setWorkspace({ ...workspace, task: event.target.value })} />
                  </label>
                  <label className="block">当日预算（{money.symbol}{money.currency === "CNY" ? " · 参考折算" : ""}）
                    <input type="number" min={money.input(settings.minimumBudgetMu)} step="any" required className={field} value={workspace.day} onChange={(event) => setWorkspace({ ...workspace, day: event.target.value })} />
                  </label>
                  <Button hierarchy="tertiary" type="submit" className={primary} disabled={busy}>保存预算</Button>
                </form></section>
              </div>
            ) : !settings || !connections ? (!issue && <p role="status" className="text-sm text-muted">正在读取本机设置…</p>) : section === "models" ? (
              <div className="space-y-4">
              {settings?.active.vaultRoot !== undefined && <div className="flex flex-wrap items-center gap-2 text-xs">
                <Button hierarchy="tertiary" type="button" className={action} onClick={() => setSection("workspace")}>工作区与预算</Button>
              </div>}
              {accounts?.modelWarning && <p role="alert" className="text-xs text-critical">已暂停此模型。{modelWarning(accounts.modelWarning)}</p>}
              {accounts?.available && <AccountConnectionForm kind="model" saved={accounts.saved} busy={busy||testing} onSave={saveConnection} />}
              {accounts?.active.model && <div className="rounded-lg border border-line p-3 text-xs break-all" data-active-model>
                <p>当前接收方 · {accounts.active.model.provider} / {accounts.active.model.modelId}</p>
                <p>{accounts.active.model.baseUrl}</p>
                <p>对话思考档 {settings.active.routerThinkingLevel ?? "off"} · Worker 思考档 {settings.active.workerThinkingLevel ?? "off"}</p>
                {!modelTest && <p>本次打开设置后尚无连接测试结果。保存配置不会发送测试消息。</p>}
              </div>}
              {accounts?.active.model && <Button hierarchy="tertiary" type="button" className={action} disabled={busy || testing} onClick={() => void verifyModel()}>测试模型连接（计入预算）</Button>}
              {modelTest && <div role="status" className="space-y-2 rounded-lg bg-surface p-3 text-xs">
                <p>{modelTest.message}</p>
                {modelTest.id && <Button hierarchy="tertiary" type="button" className="font-semibold underline"
                  onClick={() => onOpenConversation(modelTest.id!)}>查看测试详情</Button>}
              </div>}
              <label className="block text-sm">
                <input type="checkbox" data-retry-unsent checked={settings.active.retryUnsent===true} disabled={busy}
                  onChange={event=>void save({retryUnsent:event.currentTarget.checked})}/> 自动恢复临时故障
                <span className="block text-xs text-muted">仅在确认未发送且预留已释放时重试，每步最多两次。开启后仅适用于新任务。实际发送按模型价格计费。</span>
              </label>
              <label className="block text-sm">
                <input type="checkbox" data-continue-text checked={settings.active.continueText===true} disabled={busy}
                  onChange={event=>void save({continueText:event.currentTarget.checked})}/> 自动续写一次纯文本回答
                <span className="block text-xs text-muted">仅限新任务。正文达到长度上限且已结算时，可能另发一次付费请求。续写不调用工具。</span>
              </label>
              {settings.modelChoices.length > 0 && <form className="space-y-4" onSubmit={(event) => {
                event.preventDefault();
                void save({
                  ...(routerChanged ? { routerMaxTokens: Number(limits.router) } : {}),
                  ...(workerChanged ? { workerMaxTokens: Number(limits.worker) } : {}),
                  ...(routerThinkingChanged && thinking.router ? { routerThinkingLevel: thinking.router } : {}),
                  ...(workerThinkingChanged && thinking.worker ? { workerThinkingLevel: thinking.worker } : {}),
                  ...(routerModelChanged ? { routerModelId: models.router } : {}),
                  ...(workerModelChanged ? { workerModelId: models.worker } : {}),
                });
              }}>
                <div>
                  <h3 className="text-lg font-semibold">模型</h3>
                  <p className="mt-1 text-xs text-muted">配置默认对话模型和后台助手模型，以及两者的输出上限。此处为模型配置上限。研究另受任务的模型轮次、工具和费用上限约束。知识编译单次最多输出 4096 token，推理关闭。可直接核对的资料摘录无需调用模型。</p>
                </div>
                {(["router", "worker"] as const).map((role) => {
                  const levels = settings.thinkingLevels[models[role]] ?? ["off"];
                  const model = connections.models.find((slot) => slot.slotName === role);
                  const active = role === "router" ? settings.active.routerMaxTokens : settings.active.workerMaxTokens;
                  return (
                    <Card key={role} className={card} render={<section />}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div><h4 className="text-sm font-semibold">{role === "router" ? "Router · 对话" : "Worker · 后台"}</h4>
                          <p className="mt-1 break-all font-mono text-xs text-muted">{model?.modelId ?? "未配置"} · {model?.provider ?? "—"}</p></div>
                        <Credential configured={credentials?.[role]} synthetic={model?.provider === "fake-local"} />
                      </div>
                      <dl className="my-3 grid gap-2 text-xs [grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr))]">
                        <div className={detail}><dt className="text-muted">API 地址</dt><dd className="mt-1 break-all font-mono">{model?.baseUrl ?? "—"}</dd></div>
                        <div className={detail}><dt className="text-muted whitespace-nowrap">价格版本</dt><dd className="mt-1 [overflow-wrap:anywhere] font-mono">{model?.priceVersion ?? "—"}</dd></div>
                      </dl>
                      {settings.modelChoices.length > 1 && (
                        <label className="mb-3 block text-xs font-medium text-ink">
                          模型
                          <SelectField data-setting={`${role}-model`} className={`${field} mt-1.5`} value={models[role]}
                            onChange={(event) => setModels({ ...models, [role]: event.target.value })}>
                            {settings.modelChoices.map((id) => <option key={id} value={id}>{id}</option>)}
                          </SelectField>
                        </label>
                      )}
                      {settings.saved.routerThinkingLevel !== undefined && <label className="block text-xs font-medium text-ink">
                        默认思考档位
                        <SelectField className={field} value={levels.includes(thinking[role] ?? "off") ? thinking[role] ?? "off" : "off"}
                          onChange={(event) => setThinking({ ...thinking, [role]: event.target.value as ModelThinkingLevel })}>
                          {levels.map((level) => <option key={level} value={level}>{level}</option>)}
                        </SelectField>
                      </label>}
                      <label className="block text-xs font-medium text-ink" htmlFor={`settings-${role}-max`}>输出上限（token）</label>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <input id={`settings-${role}-max`} data-setting={`${role}-max`} className={`${field} max-w-36`} type="number" min={1} max={settings.outputLimits[role]} step={1} required
                          value={limits[role]} onChange={(event) => setLimits({ ...limits, [role]: event.target.value })} />
                        <span className="text-xs text-muted">当前 {active.toLocaleString()} · 上限 {settings.outputLimits[role].toLocaleString()} · 建议 {Math.min(4096, settings.outputLimits[role]).toLocaleString()} token</span>
                      </div>
                    </Card>
                  );
                })}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
                  <span className="text-xs text-muted">每日预算上限 <strong><Money mu={dayLimitMu} /></strong></span>
                  <Button hierarchy="tertiary" type="submit" data-action="save-model-settings" disabled={busy || !(routerChanged || workerChanged || routerModelChanged || workerModelChanged || routerThinkingChanged || workerThinkingChanged)} className={primary}>{busy ? "保存中…" : "保存模型设置"}</Button>
                </div>
              </form>}
              </div>
            ) : (
              <div className="space-y-4">
                {!phone && <h3 className="text-lg font-semibold">连接器</h3>}
                {!connector && state?.webSearch && <WebSearchSettings initial={state.webSearch} />}
                {!connector && state?.customMcpAvailable && <CustomMcpSettings onOpenPins={onOpenPins} />}
                {!connector ? (
                  <details className={card} open={settings.active.vaultRoot === undefined ? true : undefined}>
                    <summary className="cursor-pointer text-sm font-semibold">Gmail 与 GitHub</summary>
                    <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {([["gmail", "Gmail", "@", "读取邮件", gmailLabel],
                      ["github_mcp", "GitHub", "GH", "读取仓库", githubLabel]] as const).map(([id, title, icon, purpose, status]) => (
                      <Button hierarchy="tertiary" key={id} type="button" data-settings-connector={id} onClick={() => { setConnector(id); setTestResult(""); setNotice(""); }}
                        className={`${card} flex items-center gap-3 text-left transition hover:border-accent hover:bg-accent-surface`}>
                        <span aria-hidden="true" className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg text-sm font-bold ${id === "gmail" ? "bg-critical-surface text-critical" : "bg-solid text-on-solid"}`}>{icon}</span>
                        <span className="min-w-0 flex-1"><strong className="block text-sm">{title}</strong><span className="mt-0.5 block text-xs text-muted">{purpose}</span></span>
                        <span className={`text-right text-xs ${status === "待配置" || status === "未连接" ? "text-muted" : status === "工具准入暂停" ? "text-caution" : "text-positive"}`}>{status}<span aria-hidden="true" className="ml-1">›</span></span>
                      </Button>
                    ))}
                    </div>
                  </details>
                ) : (
                  <>
                    <Button hierarchy="tertiary" type="button" data-action="back-to-connectors" disabled={testing} onClick={() => { setConnector(null); setTestResult(""); setNotice(""); }} className={action}>← 所有连接器</Button>
                    {accounts?.available && <AccountConnectionForm key={connector} kind={connector === "gmail" ? "gmail" : "github"}
                      saved={accounts.saved} busy={busy} onSave={saveConnection} />}
                    <section className={`${card} space-y-4`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-base font-semibold">{connector === "gmail" ? "Gmail · 宿主适配器" : "GitHub · MCP"}</h4>
                        <Button hierarchy="tertiary" type="button" data-action="test-settings-connector" disabled={testing} onClick={() => void probe(connector)} className={action}>{testing ? "测试中…" : "测试当前连接"}</Button>
                      </div>
                      {connector === "gmail" ? (
                        accounts?.active.gmail ? <p className="break-words text-xs text-muted">网页账号 · {accounts.active.gmail.email} · 只读 {accounts.active.gmail.mailbox}</p>
                          : gmail?.configured && <p className="text-xs text-muted">使用设备预设连接。可在上方连接自己的 Gmail。</p>
                      ) : (
                        accounts?.active.github ? <p className="break-words text-xs text-muted">网页账号 · 只读 {accounts.active.github.repoId} / {accounts.active.github.ref} / {accounts.active.github.filePath}</p>
                          : github?.connected && <p className="text-xs text-muted">使用设备预设的 MCP。可在上方接入自己的仓库。</p>
                      )}
                      {connector === "gmail" && accounts?.active.gmail && <Button hierarchy="tertiary" type="button" className={action} disabled={busy || testing} onClick={() => void verifyRead(connector)}>验证 Gmail 只读与已读标记</Button>}
                      {connector === "github_mcp" && accounts?.active.github && <div className="flex flex-wrap gap-2">
                        <Button hierarchy="tertiary" type="button" className={action} onClick={onOpenPins}>查看 MCP 工具核准</Button>
                        <Button hierarchy="tertiary" type="button" className={action} disabled={busy || testing} onClick={() => void verifyRead(connector)}>验证授权文件读取</Button>
                      </div>}
                      {testResult && <p data-settings-probe role="status" className="rounded-lg bg-filled p-3 text-xs text-ink">{testResult}</p>}
                      {connector === "gmail" ? (
                        <>
                          <div className="grid gap-2 text-xs sm:grid-cols-2">
                            <div className={detail}><strong>IMAP · 只读</strong><p className="my-2 break-words text-muted">{gmail?.imapHost ?? "未配置"}</p><Credential configured={credentials?.gmailImap} /></div>
                          </div>
                          {settings.gmailMailboxes.length > 0 && (
                            <div className="space-y-2">
                              <label htmlFor="settings-gmail-mailbox" className="text-xs font-medium">默认读取邮箱文件夹</label>
                              <SelectField id="settings-gmail-mailbox" data-setting="gmail-mailbox" className={field} value={mailbox} onChange={(event) => setMailbox(event.target.value)}>
                                {settings.gmailMailboxes.map((name) => <option key={name} value={name}>{name}</option>)}
                              </SelectField>
                              <p className="text-xs text-muted">当前读取 {settings.active.gmailMailbox ?? "—"}。实际读取仍使用宿主授权。</p>
                              <Button hierarchy="tertiary" type="button" disabled={busy || !mailbox || mailbox === settings.saved.gmailMailbox} onClick={() => void save({ gmailMailbox: mailbox })} className={primary}>保存邮箱设置</Button>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className={`${detail} flex flex-wrap items-center justify-between gap-2 text-xs`}><span>{githubLabel} · {github?.serverId ?? "未配置服务"}</span><Credential configured={credentials?.github} /></div>
                      )}
                      {disclosure?.available ? <div className={`${detail} space-y-2 text-xs`}>
                        <h5 className="font-semibold">将所选范围内的内容发送给模型</h5>
                        <p className="break-all">{disclosure.modelId} · {disclosure.baseUrl}</p>
                        {disclosure.granted ? <p>已授权</p> :
                          <label className="flex items-start gap-2">
                            <input type="checkbox" checked={confirmDisclosure} onChange={(event) => setConfirmDisclosure(event.target.checked)} />
                            我同意将这里授权读取的内容发给上述模型。
                          </label>}
                        <Button hierarchy="tertiary" type="button" className={action} disabled={busy || (!disclosure.granted && !confirmDisclosure)} onClick={() => void updateDisclosure()}>
                          {disclosure.granted ? "撤销送模授权" : "授权送模"}
                        </Button>
                      </div> : <p className="text-xs text-muted">读取授权只适用于所选范围。把来源内容发送给模型需要独立授权。</p>}
                    </section>
                  </>
                )}
                {settings && <details className={card}>
                  <summary className="cursor-pointer text-sm font-semibold">高级连接器</summary>
                  <div className="mt-3 space-y-3 text-xs">
                    <div className={detail}><strong>Gmail SMTP · 逐次审批</strong><p className="my-2 break-words text-muted">{gmail?.smtpHost ?? "未配置"} · {gmail?.smtpTlsMode ?? "—"}</p><Credential configured={credentials?.gmailSmtp} /></div>
                    <div className={`${detail} space-y-2`}>
                      <strong>GitHub Write</strong>
                      <p className="text-muted">当前写入 {settings.active.githubWritesEnabled ? "按宿主白名单开放" : "关闭"}，允许目标 {github?.writeAllowlistCount ?? 0} 项。</p>
                      {github?.writeAllowlistSummary.map((entry, index) => (
                        <div key={`${entry.repoId}-${index}`} className="break-words"><strong>{entry.repoId}</strong><p className="text-muted">{entry.operations.join("、")} · {entry.allowedRefs.join("、")} · {entry.allowedPaths.join("、")}</p></div>
                      ))}
                      {settings.githubWritesAvailable && <>
                        <label className="flex items-center gap-2 font-medium"><input type="checkbox" data-setting="github-writes" checked={githubWrites} onChange={(event) => setGithubWrites(event.target.checked)} />允许申请写入已配置的仓库，每次写入均需审批</label>
                        <Button hierarchy="tertiary" type="button" disabled={busy || githubWrites === settings.saved.githubWritesEnabled} onClick={() => void save({ githubWritesEnabled: githubWrites })} className={primary}>保存 GitHub 设置</Button>
                      </>}
                    </div>
                    <div className={detail}><strong>两阶段无网 Docker 沙箱</strong><p className="mt-2 text-muted">{state?.sandboxConfigured ? "宿主已配置沙箱模板" : "宿主未配置沙箱模板"}</p></div>
                  </div>
                </details>}
              </div>
            )}
        </div>
      )}
    </div>
  );
  if (phone) {
    return <Sheet title={sectionIndex ? "设置" : sectionLabel} open onClose={closeSettings} closeLabel="关闭设置"
      leading={!sectionIndex && <Button hierarchy="tertiary" className="panel-close" aria-label="返回设置分类"
        onClick={() => setSectionIndex(true)}><ArrowBackIcon /></Button>}>
      {body}
    </Sheet>;
  }
  return (
    <Modal.Root open onOpenChange={(open) => { if (!open) closeSettings(); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="settings-popup" aria-modal="true">
            <header className="panel-heading">
              <Modal.Title>设置</Modal.Title>
              <Modal.Close className="panel-close" aria-label="关闭设置"><CloseIcon /></Modal.Close>
            </header>
            {body}
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}
