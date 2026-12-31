import { currentSession, retireSession } from "./client/request";
import { projectPost, projectsChanged, searchSources, sourceRef } from "./client/projects";
import { forwardAppEvents, subscribeAppEvents } from "./client/events";
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, cognitiveApi, type ConversationItem, type ConversationThinking, type PersonalTodoView } from "./client/api";
import { AUTH_CHANNEL, AUTH_ENDED, clearAllDrafts, clearConversationDrafts,
  clearDraft, clearLegacyChatRetries, draftKey, readDraft, writeDraft } from "./client/tab-drafts";
import { Button, Card, Input } from "@earendil-works/elanor-react";
import { ConsoleShell, ThemeSelect, views, type ViewId } from "./components/ConsoleShell";
import { BrandMark } from "./components/BrandMark";
import { CommandPalette, type Command } from "./components/CommandPalette";
import { ConversationDialog } from "./components/ConversationDialog";
import { setTheme, themes, type Theme } from "./theme";
import type { InboxTab } from "./views/ApprovalsView";
import type { SettingsTarget } from "./views/SettingsPanel";
import type { WatchDraft } from "./client/watch";
import type { WatchTarget } from "./views/WatchPanel";
import { researchApi, taskRef, type ResearchOrigin, type TaskRef } from "./client/research";

function LoadFailed({ onClose }: { onClose?: () => void }) {
  return <div role="alert">页面加载失败，请保存草稿后刷新。
    {onClose && <button onClick={onClose}>关闭</button>}
  </div>;
}

const ChatView = React.lazy(() => import("./views/ChatView")
  .then(module => ({ default: module.ChatView })).catch(() => ({ default: () => <LoadFailed /> })));
const ApprovalsView = React.lazy(() => import("./views/ApprovalsView")
  .then(module => ({ default: module.ApprovalsView })).catch(() => ({ default: () => <LoadFailed /> })));
const AuditLogDrawer = React.lazy(() => import("./components/AuditLogDrawer")
  .then(module => ({ default: module.AuditLogDrawer })).catch(() => ({ default: LoadFailed })));
const ResearchComposer = React.lazy(() => import("./views/ResearchComposer")
  .then(module => ({ default: module.ResearchComposer })).catch(() => ({ default: LoadFailed })));
const WatchComposer = React.lazy(() => import("./views/WatchComposer")
  .then(module => ({ default: module.WatchComposer })).catch(() => ({ default: LoadFailed })));
const WorkspaceView = React.lazy(() => import("./views/WorkspaceView")
  .then(module => ({ default: module.WorkspaceView })).catch(() => ({ default: () => <LoadFailed /> })));
const SettingsPanel = React.lazy(() => import("./views/SettingsPanel")
  .then(module => ({ default: module.SettingsPanel })).catch(() => ({ default: LoadFailed })));
const MemoryView = React.lazy(() => import("./views/MemoryView")
  .then(module => ({ default: module.MemoryView })).catch(() => ({ default: () => <LoadFailed /> })));

const startKey = "aegispi:open-mode";
function readStart(): "resume" | "home" | "blank" {
  try {
    const mode = localStorage.getItem(startKey);
    if (mode === "home" || mode === "blank") return mode;
  } catch {}
  return "resume";
}

function readNavigation(principalId: string, epoch: string): { view?: ViewId; conversationId?: string | null } {
  try {
    const saved = JSON.parse(sessionStorage.getItem(`aegispi:v2:navigation:${principalId}`) ?? "{}");
    return epoch && saved?.epoch === epoch ? saved : {};
  } catch {
    return {};
  }
}

export const App: React.FC = () => {
  const [version, setVersion] = useState(currentSession);
  useEffect(() => {
    // Only the sending BroadcastChannel is excluded from delivery, not its whole page.
    const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(AUTH_CHANNEL);
    const fromPeer = new Event(AUTH_ENDED);
    const expire = (event: Event) => {
      clearAllDrafts();
      history.replaceState(null, "", location.pathname + location.search);
      setVersion(retireSession());
      if (event !== fromPeer) channel?.postMessage(AUTH_ENDED);
    };
    window.addEventListener(AUTH_ENDED, expire);
    if (channel) channel.onmessage = (event) => { if (event.data === AUTH_ENDED) window.dispatchEvent(fromPeer); };
    return () => {
      window.removeEventListener(AUTH_ENDED, expire);
      channel?.close();
    };
  }, []);

  // Retire the entire console, including drafts in component state and pending dialogs.
  return <ConsoleSession key={version} version={version} />;
};

function ConsoleSession({ version }: { version: number }) {
  const retired = () => version !== currentSession();
  const [principalId, setPrincipalId] = useState<string | null>(null);
  const [activeRuntimeEpoch, setActiveRuntimeEpoch] = useState<string>("");
  const [authChecked, setAuthChecked] = useState(version !== 0);
  const [tokenInput, setTokenInput] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [canManageSettings, setCanManageSettings] = useState(false);
  const [canManageWorkspace, setCanManageWorkspace] = useState(false);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [workspaceWarning, setWorkspaceWarning] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsTarget | null>(null);
  const [auditLogOpen, setAuditLogOpen] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [pinRequest, setPinRequest] = useState(0);
  const [vaultPath, setVaultPath] = useState<string>();
  const [projectId, setProjectId] = useState<string>();
  const returnLink = useRef<{projectId:string; linkId:string; top:number} | undefined>(undefined);
  const [inboxTab, setInboxTab] = useState<InboxTab>("items");
  const [proposalId, setProposalId] = useState<string>();
  const navigateInbox = (tab: InboxTab, id?: string) => {
    setCaptureRequest(0);
    setInboxTab(tab);
    setProposalId(tab === "proposals" ? id : undefined);
    setCognitiveItemId(tab === "items" ? id : undefined);
  };
  const [cognitiveItemId, setCognitiveItemId] = useState<string>();
  const [captureRequest, setCaptureRequest] = useState(0);
  // Only transient host identities cross views. Reports and drafts never enter navigation storage.
  const [vaultAccess, setVaultAccess] = useState<"capture" | "read" | "none">("none");
  const [focusSearch, setFocusSearch] = useState(0);
  const [canCapture, setCanCapture] = useState(false);
  const [probeResearch, setProbeResearch] = useState(false);
  const [canResearch, setCanResearch] = useState(false);
  const [researchDraft, setResearchDraft] = useState<ResearchOrigin>();
  const [researchTarget, setResearchTarget] = useState<TaskRef | "list">();
  const [watchDraft, setWatchDraft] = useState<WatchDraft>();
  const [watchTarget, setWatchTarget] = useState<WatchTarget>();
  const keepWatchProposal = useCallback((id?: string) => {
    setWatchDraft((draft) => draft?.kind === "proposal" && draft.proposalId !== id ? undefined : draft);
  }, []);
  const retireWatchRevision = useCallback((id: string) => {
    setWatchDraft((draft) => draft?.kind === "revision" && draft.watchId === id ? undefined : draft);
  }, []);
  const retireResearchRevision = useCallback((key: TaskRef) => {
    setWatchDraft((draft) => draft?.kind === "research" && draft.taskId === key.taskId && draft.revision === key.revision
      ? undefined : draft);
    setResearchDraft((draft) => draft?.parent?.taskId === key.taskId && draft.parent.revision === key.revision
      ? undefined : draft);
  }, []);
  const [chatThinking, setChatThinking] = useState<{ conversationId: string; runtimeEpoch: string; thinking: ConversationThinking } | null>(null);
  const [modelChoices, setModelChoices] = useState<string[]>([]);
  const switchingModel = useRef(false);
  const [auditTarget, setAuditTarget] = useState<{ runId?: string; triggerId?: string }>();
  const [runTarget, setRunTarget] = useState<{ runId?: string; triggerId?: string; entryId?: number }>();

  const [activeView, setActiveView] = useState<ViewId>("chat");
  const [startMode,setStartMode] = useState(readStart);
  const [blank,setBlank] = useState(() => !location.hash && startMode==="blank");
  const atStart = useRef(!location.hash && startMode!=="resume");
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [conversationManagement, setConversationManagement] = useState(false);
  const [conversationDialog, setConversationDialog] = useState<{ item: ConversationItem; action: "rename" | "delete" }>();
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [, updateDraftView] = useState(0);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [todoReminders, setTodoReminders] = useState<PersonalTodoView[]>([]);
  const [pendingWikiCount, setPendingWikiCount] = useState(0);
  const inboxCount = pendingApprovalCount + pendingWikiCount + todoReminders.length;
  const [todayHeldMu, setTodayHeldMu] = useState(0);
  const [todayBoundMu, setTodayBoundMu] = useState(0);
  const [todayChargedMu, setTodayChargedMu] = useState(0);
  const [todayLimitMu, setTodayLimitMu] = useState(5_000_000);
  const [toast, setToast] = useState<string | null>(null);

  // A form is transient and belongs to exactly one host, view and selection.
  // Successful refreshes of the same target leave edits untouched.
  useLayoutEffect(() => {
    setResearchDraft(undefined);
    setWatchDraft(undefined);
  }, [principalId, activeRuntimeEpoch, activeView, researchTarget, watchTarget, canResearch, settingsSection]);

  useEffect(() => {
    if (!principalId || settingsSection || !probeResearch) { setCanResearch(false); return; }
    const controller = new AbortController();
    void researchApi.options(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) setCanResearch(Boolean(data.ok));
    }).catch(() => {});
    return () => controller.abort();
  }, [principalId, activeRuntimeEpoch, settingsSection, probeResearch]);

  const refreshSeqRef = useRef(0);
  const selectionSeqRef = useRef(0);
  const selectedIdRef = useRef<string | null>(null);
  const creatingConversationRef = useRef(false);
  const [creatingConversation, setCreatingConversation] = useState(false);

  const changeDraft = (key: string, content: string, expected?: string, persist = true) => {
    if (retired()) return;
    if (expected !== undefined && (readDraft<string>(key) ?? "") !== expected) return;
    if (content) writeDraft(key, content, persist);
    else clearDraft(key);
    updateDraftView((value) => value + 1);
  };

  useEffect(() => {
    setWorkspaceWarning(false);
    if (!principalId || !canManageWorkspace) return;
    let current = true;
    void api.getOperatorSettings().then(({ data }) => {
      if (current) setWorkspaceWarning(data.workspaceWarning === "invalid_workspace_root");
    }).catch(() => {});
    return () => { current = false; };
  }, [principalId, canManageWorkspace, workspaceRevision]);

  useEffect(() => {
    if (!commandsOpen || !canManageSettings) return;
    let active = true;
    void api.getOperatorSettings().then(({ data }) => {
      if (active) setModelChoices(data.settings?.modelChoices.filter((model) => model !== data.settings?.active.routerModelId) ?? []);
    }).catch(() => { if (active) setModelChoices([]); });
    return () => { active = false; };
  }, [commandsOpen, canManageSettings]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  // Budget-only invalidations must not reload the conversation list, change
  // selection, or let an older day summary win a race with a checkpoint.
  const budgetSeq = useRef(0);
  const heldBudget = useRef(0);
  const refreshBudget = useCallback(async () => {
    const seq = ++budgetSeq.current;
    const { status, data } = await api.getBudgetSummary();
    if (seq !== budgetSeq.current || status !== 200 || !data.ok) return;
    const prod = data.poolTotals?.find((pool) => pool.pool === "prod");
    setTodayChargedMu(prod?.settledMu ?? data.totals.settledMu);
    setTodayBoundMu(prod?.chargedBoundMu ?? data.totals.chargedBoundMu);
    heldBudget.current = data.dayAccount.heldMu;
    setTodayHeldMu(heldBudget.current);
    setTodayLimitMu(data.dayAccount.limitMu);
  }, []);

  // Research continues when its panel is unmounted. Coalesce shared event
  // hints, and let an intervening authoritative panel refresh do the work.
  // A final charge can follow cancellation; only recheck while funds are held.
  useEffect(() => {
    if (!principalId || !canResearch) return;
    let timer = 0;
    let epoch = 0;
    const invalidate = () => {
      window.clearTimeout(timer);
      const ticket = ++epoch;
      const atHint = budgetSeq.current;
      // Match the default HELD timeout in runtime/models.ts and governance/budget.ts.
      // Read the account once more after that window; never infer a settlement.
      const defaultHoldTimeoutMs = 300_000;
      const delays = [1_500, 5_000, 15_000, defaultHoldTimeoutMs];
      const check = async (round: number) => {
        if (ticket !== epoch || document.hidden || !navigator.onLine) return;
        if (round === delays.length && !heldBudget.current) return;
        if (round || atHint === budgetSeq.current) await refreshBudget().catch(() => {});
        if (ticket !== epoch || !heldBudget.current || round >= delays.length) return;
        timer = window.setTimeout(() => void check(round + 1), delays[round]);
      };
      timer = window.setTimeout(() => void check(0), 150);
    };
    const stop = subscribeAppEvents(["research_updated", "watch_updated", "open"], invalidate);
    window.addEventListener("online", invalidate);
    window.addEventListener("pageshow", invalidate);
    document.addEventListener("visibilitychange", invalidate);
    return () => {
      epoch++;
      window.clearTimeout(timer);
      stop();
      window.removeEventListener("online", invalidate);
      window.removeEventListener("pageshow", invalidate);
      document.removeEventListener("visibilitychange", invalidate);
    };
  }, [principalId, canResearch, refreshBudget]);

  const refreshGlobalData = useCallback(async (restoreFor?: string) => {
    if (retired()) return;
    const myRefreshSeq = ++refreshSeqRef.current;
    const selSeqAtStart = selectionSeqRef.current;
    const [cRes, aRes, dRes] = await Promise.all([
      api.listConversations(),
      api.listApprovals(),
      api.listDecisions({ onlyPending: true }),

      refreshBudget(),
    ]);
    if (retired() || myRefreshSeq !== refreshSeqRef.current) return;
    const access = cRes.data.cognitiveAccess;
    const wiki = cRes.status !== 200 || access === "none" ? null : await cognitiveApi.proposals().catch(() => null);
    if (retired() || myRefreshSeq !== refreshSeqRef.current) return;
    setVaultAccess(cRes.status === 200 ? access ?? "read" : "none");
    // Older consoles omit cognitiveAccess. Let the research endpoint
    // advertise its own capability, without exposing an unbound capture form.
    setProbeResearch(cRes.status === 200 && (access === undefined || access === "capture"));
    setCanCapture(cRes.status === 200 && access === "capture" && !!wiki?.data.ok);
    if (cRes.status === 200 && cRes.data.conversations) {
      const incoming = cRes.data.conversations;
      setConversationManagement(Boolean(cRes.data.conversationManagement));
      const selectionChangedInFlight = selectionSeqRef.current !== selSeqAtStart;
      setConversations((current) => {
        const pinnedId = selectionChangedInFlight ? selectedIdRef.current : null;
        if (pinnedId && !incoming.some((x) => x.conversationId === pinnedId)) {
          const optimistic = current.find((x) => x.conversationId === pinnedId);
          if (optimistic) return [...incoming, optimistic];
        }
        return incoming;
      });
      setActiveRuntimeEpoch(cRes.data.activeRuntimeEpoch);
      // Creation can succeed before the first message does. Keep its editor
      // reachable on refresh until sent, cleared or explicitly navigated away.
      const owner = restoreFor ?? principalId;
      const firstDraft = owner && readDraft<string>(draftKey(owner, cRes.data.activeRuntimeEpoch, "new", "chat"));
      setSelectedConversationId((prev) => {
        if (!prev && (firstDraft || atStart.current)) {
          atStart.current=true;
          selectedIdRef.current=null;
          return null;
        }
        if (selectionChangedInFlight && prev) {
          selectedIdRef.current = prev;
          return prev;
        }
        const wanted = restoreFor && !prev ? readNavigation(restoreFor, cRes.data.activeRuntimeEpoch).conversationId : prev;
        const eligible = (item:ConversationItem) => item.isActiveEpoch && !item.archived && !item.scopeId.startsWith("scope:model-test:");
        const next = wanted && incoming.some(x=>x.conversationId===wanted && (!restoreFor || eligible(x)))
          ? wanted : wanted === undefined && restoreFor ? incoming.filter(eligible).at(-1)?.conversationId ?? null : null;
        atStart.current = !next;
        selectedIdRef.current = next;
        return next;
      });
    }
    const pendingApr =
      aRes.status === 200 && aRes.data.ok
        ? aRes.data.approvals.filter((p) => p.approvalState === "PENDING" && !p.expired).length
        : 0;
    const pendingDec = dRes.status === 200 && dRes.data.ok ? dRes.data.decisions.length : 0;
    setPendingApprovalCount(pendingApr + pendingDec);
    setPendingWikiCount(wiki?.data.pendingCount ?? 0);
  }, [refreshBudget, principalId]);

  function workspaceSaved(vaultChanged: boolean) {
    if (retired()) return;
    setWorkspaceRevision(value => value + 1);
    if (!vaultChanged) return;
    // Invalidate even capture -> capture when the root changed. Keep the
    // view mounted so unrelated project and conversation drafts survive.
    setVaultAccess("none");
    setVaultPath(undefined);
    setCanCapture(false);
    setProbeResearch(false);
    setPendingWikiCount(0);
    projectsChanged();
    void refreshGlobalData().catch(() => showToast("设置已保存，权限刷新失败，请重新打开当前视图。"));
  }

  const restoreNavigation = (owner: string, allowPrivacy = false, epoch = activeRuntimeEpoch) => {
    setRunTarget(target => target?.entryId === undefined ? target : undefined);
    if (allowPrivacy && (location.hash === "#workspace/privacy-worker" || location.hash === "#workspace/privacy-router")) {
      setSettingsSection(location.hash.endsWith("-worker") ? "privacy-worker" : "privacy-router");
    }
    const { view } = atStart.current && !location.hash ? {} : readNavigation(owner, epoch);
    setActiveView(views.find(item => item.id === location.hash.slice(1).split("/")[0])?.id ??
      views.find(item => item.id === view)?.id ?? "chat");
    const saved = epoch && history.state?.epoch === epoch && history.state.owner === owner ? history.state : undefined;
    const section = location.hash.split("/")[1];
    setPinRequest(section === "advanced" ? 1 : 0);
    setProjectId(section === "projects" ? saved?.project : undefined);
    setResearchTarget(section === "research" ? saved?.research ?? "list" : undefined);
    setWatchTarget(section === "watch" ? saved?.watch ?? "list" : undefined);
    const tab = section && ["proposals", "todos", "briefing", "rules", "approvals"].includes(section)
      ? section as InboxTab : "items";
    navigateInbox(tab, tab === "proposals" ? saved?.proposal : saved?.item);
    if (location.hash==="#chat" && saved && conversations.length) {
      const id = conversations.find(c=>c.conversationId===saved.chat && c.isActiveEpoch && !c.archived &&
        !c.scopeId.startsWith("scope:model-test:"))?.conversationId ?? null;
      selectionSeqRef.current++;
      selectedIdRef.current=id;
      atStart.current=!id;
      setSelectedConversationId(id);
    }
  };

  // Only view names enter URLs. Identifiers stay in this tab's history.
  useEffect(() => {
    if (!principalId) return;
    const navigate = () => {
      restoreNavigation(principalId);
    };
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [principalId, activeRuntimeEpoch, conversations]);

  useEffect(() => {
    if (!principalId || !activeRuntimeEpoch) return;
    const research = activeView === "workspace" ? researchTarget : undefined;
    const watch = activeView === "workspace" ? watchTarget : undefined;
    const item = activeView === "approvals" ? cognitiveItemId : undefined;
    const chat = activeView === "chat" ? selectedConversationId : undefined;
    const tab = activeView === "approvals" ? inboxTab : undefined;
    const proposal = tab === "proposals" ? proposalId : undefined;
    const project = activeView === "workspace" && !research && !watch && !pinRequest ? projectId : undefined;
    const section = research ? "/research" : watch ? "/watch" : project ? "/projects" : activeView === "workspace" && pinRequest ? "/advanced"
      : item ? "/item" : tab && tab !== "items" ? "/" + tab : "";
    const hash = "#" + activeView + section;
    const state = { owner: principalId, epoch: activeRuntimeEpoch, research, watch, item, chat, tab, proposal, project };
    if (history.state?.epoch !== activeRuntimeEpoch || history.state.owner !== principalId) history.replaceState(state, "", hash);
    else if (location.hash !== hash || JSON.stringify(history.state) !== JSON.stringify(state)) history.pushState(state, "", hash);
  }, [principalId, activeRuntimeEpoch, activeView, researchTarget, watchTarget, cognitiveItemId, selectedConversationId, pinRequest, inboxTab, proposalId, projectId]);

  const rememberNavigation = (view: ViewId, conversationId: string | null) => {
    if (retired() || !principalId) return;
    try {
      sessionStorage.setItem(`aegispi:v2:navigation:${principalId}`, JSON.stringify({ view, conversationId, epoch: activeRuntimeEpoch }));
    } catch {}
  };

  const changeView = (view: ViewId) => {
    setRunTarget(target => target?.entryId === undefined ? target : undefined);
    setProjectId(undefined);
    if (view !== "workspace") setFocusSearch(0);
    setPinRequest(0);
    setResearchTarget(undefined);
    setWatchTarget(undefined);
    setActiveView(view);
    rememberNavigation(view, selectedConversationId);
    void refreshGlobalData().catch(() => showToast("连接未恢复，稍后可重试。"));
  };

  const openConversation = (id: string, target?: { runId?: string; triggerId?: string; entryId?: number }) => {
    selectionSeqRef.current += 1;
    atStart.current = false;
    selectedIdRef.current = id;
    setRunTarget(target);
    setSelectedConversationId(id);
    setActiveView("chat");
    rememberNavigation("chat", id);
  };

  const saveConversation = async (item: ConversationItem, patch: { title?: string; archived?: boolean }) => {
    const { data } = await api.updateConversation(item, patch);
    if (!data.ok) return "无法更新会话，请刷新后重试。";
    setConversations((current) => current.map((entry) => entry.conversationId === item.conversationId &&
      entry.runtimeEpoch === item.runtimeEpoch ? { ...entry, title: data.title, archived: data.archived } : entry));
    return undefined;
  };

  const deleteConversation = async (item: ConversationItem) => {
    const { data } = await api.deleteConversation(item);
    if (retired()) return;
    if (!data.ok) return data.code === "conversation_busy" ? "会话仍有运行或待处理事项，完成后可删除。" : "无法删除会话，请刷新后重试。";
    if (principalId) clearConversationDrafts(principalId, item.runtimeEpoch, item.conversationId);
    setConversations((current) => current.filter((entry) => entry.conversationId !== item.conversationId || entry.runtimeEpoch !== item.runtimeEpoch));
    if (selectedIdRef.current === item.conversationId) {
      selectionSeqRef.current++;
      selectedIdRef.current = null;
      setSelectedConversationId(null);
    }
    void refreshGlobalData().catch(() => {});
    showToast("会话已删除。");
    return undefined;
  };

  const openAuditLog = (target?: { runId?: string; triggerId?: string }) => {
    setAuditTarget(target);
    setAuditLogOpen(true);
  };

  useEffect(() => {
    if (version !== 0) return;
    clearLegacyChatRetries();
    void (async () => {
      try {
        const me = await api.me();
        if (retired() || me.status !== 200 || !me.data.ok || !me.data.principalId) return;
        setPrincipalId(me.data.principalId);
        setCanManageSettings(Boolean(me.data.canManageSettings));
        setCanManageWorkspace(Boolean(me.data.canManageWorkspace));
        setActiveRuntimeEpoch(me.data.activeRuntimeEpoch ?? "");
        restoreNavigation(me.data.principalId, Boolean(me.data.canManageWorkspace), me.data.activeRuntimeEpoch);
        await refreshGlobalData(me.data.principalId);
      } catch {
        setLoginError("无法连接本机控制台，请确认服务已启动后重试。");
      } finally {
        setAuthChecked(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!principalId) return;
    const source = new EventSource("/api/events");
    forwardAppEvents(source);
    source.addEventListener("todo_snapshot", (event: MessageEvent<string>) => {
      const { reminders } = JSON.parse(event.data) as { reminders: PersonalTodoView[] };
      setTodoReminders(reminders);
    });
    source.addEventListener("todo_reminder", (event: MessageEvent<string>) => {
      const { upsert, remove } = JSON.parse(event.data) as { upsert: PersonalTodoView[]; remove: string[] };
      setTodoReminders((previous) => {
        const active = new Map(previous.map((todo) => [todo.todoId, todo]));
        for (const id of remove) active.delete(id);
        for (const todo of upsert) active.set(todo.todoId, todo);
        return [...active.values()].sort((a, b) => (a.remindAt ?? 0) - (b.remindAt ?? 0));
      });
    });
    source.addEventListener("routine_failure", (event: MessageEvent<string>) => {
      const { name, code } = JSON.parse(event.data) as { name: string; code: string };
      showToast(`例程「${name}」执行失败 · ${code}`);
    });
    let checking = false;
    const verifySession = () => {
      if (checking) return;
      checking = true;
      void api.me().catch(() => {}).finally(() => { checking = false; });
    };
    const onVisible = () => { if (document.visibilityState === "visible") verifySession(); };
    source.onerror = () => { setTodoReminders([]); verifySession(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", verifySession);
    return () => {
      source.close();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", verifySession);
    };
  }, [principalId]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError(null);
    try {
      const res = await api.login(tokenInput);
      if (retired()) return;
      if (res.status !== 200 || !res.data.ok || !res.data.principalId) {
        setLoginError(res.status === 429 ? "尝试过于频繁，请稍后再试。" : "口令错误，请核对本机控制台口令。");
        return;
      }
      setPrincipalId(res.data.principalId);
      setCanManageSettings(Boolean(res.data.canManageSettings));
      setCanManageWorkspace(Boolean(res.data.canManageWorkspace));
      setTokenInput("");
      restoreNavigation(res.data.principalId, Boolean(res.data.canManageWorkspace));
      await refreshGlobalData(res.data.principalId);
    } catch {
      setLoginError("无法连接本机控制台，请稍后重试。");
    }
  };

  const handleLogout = async () => {
    try {
      const result = await api.logout();
      if (retired()) return;
      if (!result.data.ok && result.status !== 401) throw new Error("logout");
    } catch {
      showToast("未能注销，请在连接恢复后重试。");
      return;
    }
    window.dispatchEvent(new Event(AUTH_ENDED));
  };

  const [retry, setRetry] = useState<{ key: string; paths: string[] }>();
  const handleCreateConversation = async (draft?: string, title?: string, paths?: string[],
    project?:{projectId:string;revision:number;fromLinkId?:string;linkOnly?:boolean;analysis?:boolean}) => {
    if (creatingConversationRef.current) return;
    creatingConversationRef.current = true;
    setCreatingConversation(true);
    try {
      const res = await api.createConversation("router", title);
      if (retired()) return;
      if (res.data.ok && res.data.conversationId) {
        const id = res.data.conversationId;
        const epoch = res.data.runtimeEpoch || activeRuntimeEpoch;
        if (project?.analysis) {
          const access = await api.workspaceAccess(id,epoch,undefined,true);
          if (retired()) return;
          if (!access.data.ok || !access.data.analysis) {
            showToast("未能核实仅分析权限，保留原对话与草稿。");
            return;
          }
        }
        if (project) {
          try {
            const source = (await searchSources({kind:"conversation",exactId:id})).sources[0];
            if (retired()) return;
            if (!source || epoch!==activeRuntimeEpoch) throw 409;
            const linked = await projectPost<{revision:number}>("save",{action:"link",receipt:crypto.randomUUID(),projectId:project.projectId,
              expectedRevision:project.revision,source:sourceRef(source),fromLinkId:project.fromLinkId});
            projectsChanged();
            if (retired()) return;
            if (!project.linkOnly) {
              const identity = {conversationId:id,runtimeEpoch:epoch};
              const {context} = await projectPost<{context:null|{projectId:string;revision:number;continuation?:{permission?:unknown}}}>("context",identity);
              if (context?.projectId===project.projectId && context.revision===linked.revision &&
                  context.continuation?.permission && !retired()) {
                await projectPost("context",{...identity,selection:{mode:"reuse",projectId:project.projectId,revision:linked.revision}});
              }
            }
          } catch {
            if (!retired()) showToast("已创建对话，未能确认项目背景状态，请在顶部核对。");
          }
          if (retired()) return;
        }
        setRetry(paths && principalId ? { key: draftKey(principalId, epoch, id, "chat"), paths } : undefined);
        if (draft && principalId) changeDraft(draftKey(principalId, epoch, id, "chat"), draft);
        setConversations((current) =>
          current.some((item) => item.conversationId === id && item.runtimeEpoch === epoch)
            ? current
            : [
                ...current,
                {
                  conversationId: id,
                  scopeId: "scope:default",
                  principalId: principalId ?? "",
                  runtimeEpoch: epoch,
                  isActiveEpoch: true,
                  createdAt: Date.now(),
                  title,
                },
              ],
        );
        openConversation(id);
        void refreshBudget().catch(() => {});
      } else if (res.status === 409 && canManageSettings) {
        setSettingsSection("models");
      } else {
        showToast(res.status === 409 ? "请联系设备所有者配置模型。" : "无法新建对话，请稍后重试。");
      }
    } catch {
      showToast("无法连接本机，创建结果请在会话列表中确认。");
    } finally {
      creatingConversationRef.current = false;
      setCreatingConversation(false);
    }
  };

  const handleFollowUpTodo = async (todoId: string) => {
    const res = await api.followUpTodo(todoId);
    if (retired()) return;
    if (!res.data.ok || !res.data.conversationId) {
      showToast(res.data.error ?? "无法发起待办跟进。");
      return;
    }
    openConversation(res.data.conversationId);
    await refreshGlobalData();
  };

  if (!authChecked) return <div className="login-screen" role="status">正在校验本机会话…</div>;
  if (!principalId && location.protocol==="https:" && /^ap-[a-f0-9]{24}\.localhost$/.test(location.hostname))
    return <main className="login-screen"><Card className="login-card">
      <h1>AegisPi · 桌面会话已结束</h1>
      <p>请关闭此窗口，从本机快捷方式重新打开。主动注销或移除登记后，需要本机口令重新确认。</p>
    </Card></main>;
  if (!principalId) return (
    <div className="login-screen">
      <Card className="login-card">
        <header>
          <span className="console-mark"><BrandMark size={26} /></span>
          <h1>AegisPi</h1>
          <ThemeSelect />
        </header>
        <p className="login-subtitle">本机个人认知与治理工作台。输入控制台口令以继续。</p>
        <details className="text-xs text-muted"><summary>如何获取本机口令？</summary>
          Windows 下在仓库运行 <code>.\scripts\manage-local.ps1 <span className="whitespace-nowrap">-Action copy-token</span></code>。使用独立数据目录时附上启动时的 <code className="whitespace-nowrap">-DataDir</code>。</details>
        <form onSubmit={(event) => void handleLogin(event)}>
          <label htmlFor="stage2-token-input">本机控制台口令</label>
          <Input id="stage2-token-input" data-login-token type="password" autoComplete="current-password"
            placeholder="输入本机口令…"
            value={tokenInput} onChange={(event) => setTokenInput(event.target.value)} />
          {loginError && <div role="alert">{loginError}</div>}
          <Button type="submit" data-action="login" disabled={!tokenInput.trim()} hierarchy="primary">登录控制台</Button>
        </form>
      </Card>
    </div>
  );

  const draftEpoch = conversations.find((item) => item.conversationId === selectedConversationId)?.runtimeEpoch ?? activeRuntimeEpoch;
  const chatDraftKey = draftKey(principalId, draftEpoch, selectedConversationId ?? "new", "chat");
  const chatDraft = readDraft<unknown>(chatDraftKey);
  const openVaultFile = (file: string) => { setVaultPath(file); changeView("workspace"); };
  const openCognitiveItem = (id: string) => { navigateInbox("items", id); changeView("approvals"); };
  const commands: Command[] = [
    ...views.map(({ id, label }) => ({ id: `view-${id}`, title: label, group: "视图", keywords: id, run: () => changeView(id) })),
    ...(canCapture ? [{ id: "capture", title: "投递资料", group: "知识库", keywords: "capture", run: () => {
      navigateInbox("items"); setCaptureRequest(v => v + 1); changeView("approvals");
    } }] : []),
    ...(canManageWorkspace && vaultAccess === "capture" ? [{ id: "wiki-search", title: "检索知识库正文", group: "知识库", keywords: "wiki search 搜索", run: () => {
      setVaultPath(undefined); setFocusSearch(v => v + 1); changeView("workspace");
    } }] : []),
    { id: "new-chat", title: "新建对话", group: "会话", keywords: "new chat", run: () => void handleCreateConversation() },
    { id: "audit", title: "操作记录", group: "控制台", keywords: "审计 audit", run: () => openAuditLog() },
    ...(canManageSettings ? [{ id: "settings", title: "打开设置", group: "控制台", keywords: "settings", run: () => setSettingsSection("models") }] : []),
    ...Object.entries(themes).map(([theme, label]) => ({
      id: `theme-${theme}`, title: label, group: "主题", keywords: theme, run: () => setTheme(theme as Theme),
    })),
    ...conversations.filter((item) => !item.archived &&
      (item.conversationId === selectedConversationId || !item.scopeId.startsWith("scope:model-test:")))
      .reverse().map((item) => ({
        id: `conversation-${item.runtimeEpoch}-${item.conversationId}`, title: item.title || `会话 #${item.conversationId}`,
        group: item.isActiveEpoch ? "会话" : "旧代际会话", keywords: item.scopeId, run: () => openConversation(item.conversationId),
      })),
  ];
  if (activeView === "chat" && chatThinking?.conversationId === selectedConversationId) {
    const { conversationId, runtimeEpoch, thinking } = chatThinking;
    for (const level of thinking.supported) {
      commands.push({ id: `thinking-${level}`, title: level, group: "思考档位", keywords: "thinking", run: () => {
        void api.setThinkingLevel(conversationId, runtimeEpoch, level).then(({ data }) => {
          showToast(data.ok ? `思考档位已切换为 ${level}` : "无法切换思考档位，请重试。");
        }).catch(() => showToast("无法切换思考档位，请重试。"));
      } });
    }
  }
  if (canManageSettings) {
    for (const modelId of modelChoices) {
      commands.push({ id: `model-${modelId}`, title: `新对话使用 ${modelId}`, group: "模型", keywords: "router model", run: () => {
        if (switchingModel.current) return;
        switchingModel.current = true;
        void api.updateOperatorSettings({ routerModelId: modelId }).then(({ data }) => {
          if (!data.ok) showToast("无法切换模型，请在设置中核对可用选项。");
          else if (data.settings?.pendingRestart) setSettingsSection("models");
          else showToast(`新对话将使用 ${modelId}`);
        }).catch(() => showToast("无法切换模型，请在设置中核对可用选项。"))
          .finally(() => { switchingModel.current = false; });
      } });
    }
  }
  return (
    <>
      {toast && (
        <div
          data-toast
          className="console-toast" role="status"
        >
          {toast}
        </div>
      )}

      <ConsoleShell onStart={()=>{
          selectionSeqRef.current++;
          atStart.current=true;
          setBlank(false);
          selectedIdRef.current=null;
          setSelectedConversationId(null);
          changeView("chat");
          rememberNavigation("chat",null);
        }} onProject={id=>{changeView("workspace");setProjectId(id)}}
        activeView={activeView} onView={changeView} inboxCount={inboxCount}
        conversations={conversations} selectedId={selectedConversationId} onConversation={openConversation}
        conversationManagement={conversationManagement} onManageConversation={(item, action) => {
          if (action !== "archive") setConversationDialog({ item, action });
          else void saveConversation(item, { archived: !item.archived }).then((issue) => {
            showToast(issue ?? (item.archived ? "会话已还原。" : "会话已归档。"));
          }).catch(() => showToast("本机连接中断，请重试。"));
        }}
        onCreate={() => void handleCreateConversation()} chargedMu={todayChargedMu} boundMu={todayBoundMu} heldMu={todayHeldMu} limitMu={todayLimitMu}
        onSettings={canManageSettings ? () => setSettingsSection("models") : undefined}
        workspaceWarning={workspaceWarning}
        onWorkspaceSettings={canManageWorkspace ? () => setSettingsSection("workspace") : undefined}
        onAudit={() => openAuditLog()} onCommands={() => setCommandsOpen(true)} onLogout={() => void handleLogout()}>
        {activeView === "chat" && (
          <React.Suspense fallback={<span role="status">正在加载对话…</span>}>
            <ChatView start={{mode:startMode,blank,inboxCount,reminders:todoReminders.length,
                inbox:()=>{navigateInbox("items");changeView("approvals")},
                choose:mode=>{
                  setStartMode(mode);
                  try {localStorage.setItem(startKey,mode)}
                  catch {showToast("浏览器无法保存打开偏好。")}
                }}}
              settingsOpen={!!settingsSection}
              onProject={id => { changeView("workspace"); setProjectId(id); }}
              key={chatDraftKey} initialPaths={retry?.key === chatDraftKey ? retry.paths : undefined} onConsumePaths={() => setRetry(undefined)}
              principalId={principalId}
              activeRuntimeEpoch={activeRuntimeEpoch}
              conversations={conversations}
              selectedConversationId={selectedConversationId}
              draft={typeof chatDraft === "string" ? chatDraft : ""}
              onDraftChange={(content, expected) => changeDraft(chatDraftKey, content, expected, selectedConversationId !== null)}
              onCreateConversation={handleCreateConversation}
              onBranchCreated={(from, id) => {
                if (selectedIdRef.current === from) openConversation(id);
                void refreshGlobalData().catch(() => showToast("会话已创建，列表稍后刷新。"));
              }}
              onToast={showToast}
              onOpenWorkspaceSettings={canManageWorkspace ? reference => setSettingsSection(reference ? { reference } : "workspace") : undefined}
              onOpenMemory={() => changeView("memory")}
              onResearch={canResearch ? () => setResearchDraft({}) : undefined}
              onOpenCapture={canCapture ? () => { navigateInbox("items"); setCaptureRequest((v) => v + 1); changeView("approvals"); } : undefined}
              onOpenConnectors={canManageSettings ? () => setSettingsSection("connectors") : undefined}
              onOpenModelSettings={canManageSettings ? () => setSettingsSection("models") : undefined}
              onThinking={setChatThinking}
              onOpenAuditLog={openAuditLog}
              runTarget={runTarget}
              creatingConversation={creatingConversation}
              onSubmitted={async (id, epoch) => {
                const { data } = await api.listConversations(id);
                if (retired() || data.activeRuntimeEpoch !== epoch || data.principalId !== principalId) return;
                const item = data.conversations?.find(c => c.conversationId === id && c.runtimeEpoch === epoch);
                if (item) setConversations(current => current.map(c =>
                  c.conversationId === id && c.runtimeEpoch === epoch ? item : c));
              }}
              onBudgetRefresh={refreshBudget}
              onGlobalRefresh={refreshGlobalData}
            />
          </React.Suspense>
        )}
        {activeView === "workspace" && (
          <React.Suspense fallback={<span role="status">正在加载…</span>}>
            <WorkspaceView vaultAccess={vaultAccess} focusSearch={focusSearch} key={activeRuntimeEpoch} principalId={principalId} runtimeEpoch={activeRuntimeEpoch} vaultPath={vaultPath} pinRequest={pinRequest}
              projectId={projectId} onProject={setProjectId} returnLink={returnLink}
              continueProject={(projectId,revision)=>void handleCreateConversation(undefined,undefined,undefined,{projectId,revision})}
              openSource={source => {
                switch (source.kind) {
                  case "material": openCognitiveItem(source.id); break;
                  case "conversation": {
                    const entryId = Number(source.version.split(":")[0]);
                    openConversation(source.id, Number.isSafeInteger(entryId) ? { entryId } : undefined);
                    break;
                  }
                  case "wiki": openVaultFile(source.id); break;
                  case "research": setResearchTarget({ taskId: source.id, revision: Number(source.version) }); break;
                  case "watch": setWatchTarget({ watchId: source.id }); break;
                }
              }}
              onToast={showToast}
              onJumpToConversation={openConversation}
              research={canResearch ? {
                target: researchTarget,
                onTarget: setResearchTarget,
                onNew: () => setResearchDraft({}),
                onRevise: (parent) => setResearchDraft({ parent: taskRef(parent) }),
                onUnavailable: retireResearchRevision,
                onWatch: setWatchDraft,
                refreshBudget,
              } : undefined}
              watch={canResearch ? {
                target: watchTarget,
                onTarget: setWatchTarget,
                onDraft: setWatchDraft,
                onStart: source => {
                  if (source === "wiki") { navigateInbox("proposals"); changeView("approvals"); }
                  else { setWatchTarget(undefined); setResearchTarget("list"); }
                },
                onUnavailable: retireWatchRevision,
                refreshBudget,
              } : undefined}
              onOpenAuditLog={openAuditLog}
              onOpenWorkspaceSettings={canManageWorkspace ? () => setSettingsSection("workspace") : undefined}
              settingsOpen={Boolean(settingsSection)}
            />
          </React.Suspense>
        )}
        {activeView === "approvals" && (
          <React.Suspense fallback={<span role="status">正在加载…</span>}>
            <ApprovalsView vaultEnabled={vaultAccess !== "none"}
              principalId={principalId}
              onOpenVaultFile={openVaultFile}
              onResearch={canResearch ? (itemId) => setResearchDraft({ itemId }) : undefined}
              onWatch={canResearch ? (proposalId) => setWatchDraft({ kind: "proposal", proposalId }) : undefined}
              onWatchParent={keepWatchProposal}
              onPendingWiki={setPendingWikiCount}
              inboxTab={inboxTab} proposalId={proposalId} onNavigate={navigateInbox}
              cognitiveItemId={cognitiveItemId}
              captureRequest={captureRequest}
              settingsOpen={Boolean(settingsSection)}
              reminders={todoReminders}
              onFollowUpTodo={handleFollowUpTodo}
              onJumpToConversation={openConversation}
              onCreateConversation={handleCreateConversation}
              onGlobalRefresh={refreshGlobalData}
              onToast={showToast}
            />
          </React.Suspense>
        )}
        {activeView === "memory" && <React.Suspense fallback={<span role="status">正在加载…</span>}>
          <MemoryView selectedId={selectedConversationId} selectedEpoch={draftEpoch} vaultEnabled={vaultAccess !== "none"} key={activeRuntimeEpoch} principalId={principalId} runtimeEpoch={activeRuntimeEpoch} onToast={showToast} />
        </React.Suspense>}
      </ConsoleShell>
      {researchDraft && (
        <React.Suspense fallback={<span role="status">正在加载…</span>}>
          <ResearchComposer origin={researchDraft}
            key={researchDraft.parent ? JSON.stringify(researchDraft.parent) : researchDraft.itemId ?? "chat"}
            onClose={() => setResearchDraft(undefined)}
            onOpened={(key) => {
              setResearchDraft(undefined);
              changeView("workspace");
              setResearchTarget(key ? taskRef(key) : "list");
            }} />
        </React.Suspense>
      )}
      {watchDraft && (
        <React.Suspense fallback={<span role="status">正在加载…</span>}>
          <WatchComposer draft={watchDraft}
            onClose={() => setWatchDraft(undefined)}
            onOpened={(watchId) => {
              setWatchDraft(undefined);
              changeView("workspace");
              setWatchTarget(watchId ? { watchId } : "list");
            }} />
        </React.Suspense>
      )}
      <CommandPalette vaultEnabled={vaultAccess !== "none"} commands={commands} open={commandsOpen} onOpenChange={researchDraft || watchDraft ? () => {} : setCommandsOpen}
        conversationSearch={conversationManagement} onConversation={openConversation}
        onVaultFile={openVaultFile} onCognitiveItem={openCognitiveItem} />
      {conversationDialog && <ConversationDialog {...conversationDialog} onClose={() => setConversationDialog(undefined)}
        onSave={(title) => title === undefined ? deleteConversation(conversationDialog.item) :
          saveConversation(conversationDialog.item, { title })} />}
      {auditLogOpen && (
        <React.Suspense fallback={<span role="status">正在加载…</span>}>
          <AuditLogDrawer
            target={auditTarget}
            onClose={() => setAuditLogOpen(false)}
            onJumpToConversation={(id, runId) => {
              setAuditLogOpen(false);
              openConversation(id, { runId });
            }}
          />
        </React.Suspense>
      )}
      {settingsSection && (
        <React.Suspense fallback={<span role="status">正在加载…</span>}>
          <SettingsPanel onWorkspaceSaved={workspaceSaved} onBudgetRefresh={refreshBudget} initialSection={settingsSection} onClose={() => setSettingsSection(null)} dayLimitMu={todayLimitMu}
            onOpenConversation={(id) => {
              setSettingsSection(null);
              openConversation(id);
              void refreshGlobalData();
            }}
            onOpenPins={() => { setSettingsSection(null); changeView("workspace"); setPinRequest(1); }}
          />
        </React.Suspense>
      )}
    </>
  );
}
