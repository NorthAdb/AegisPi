import { SelectField } from "../components/SelectField";
import { Money, useMoney } from "../client/money";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button, Layout, Menu, Sidebar, SideNavigation } from "@earendil-works/elanor-react";
import { AddIcon, BookIcon, ChatBubbleIcon, FolderIcon, HistoryIcon, InboxIcon, LeftPanelCloseIcon,
  LeftPanelOpenIcon, LogoutIcon, MenuIcon, SettingsIcon } from "@earendil-works/elanor-icons-react";
import { MoreHorizIcon } from "@earendil-works/elanor-icons-react/more-horiz";
import { api, type ConversationItem } from "../client/api";
import { setTheme, themes, useTheme, type Theme } from "../theme";
import { SearchIcon } from "@earendil-works/elanor-icons-react/search";
import { RecentProjects } from "../views/FirstChat";
import { BrandMark } from "./BrandMark";

export const views = [
  { id: "chat", label: "对话", Icon: ChatBubbleIcon },
  { id: "approvals", label: "等你处理", Icon: InboxIcon },
  { id: "workspace", label: "工作台", Icon: FolderIcon },
  { id: "memory", label: "记忆与成本", Icon: BookIcon },
] as const;
export type ViewId = typeof views[number]["id"];

export function ThemeSelect({ compact = false }: { compact?: boolean }) {
  const theme = useTheme();
  if (compact) {
    const symbols = { system: "◐", light: "☀", dark: "☾" };
    const next = { system: "light", light: "dark", dark: "system" } as const;
    return <button type="button" className="btn-framed theme-toggle flex size-8 items-center justify-center rounded-md border border-line"
      aria-label={`颜色主题：${themes[theme]}。切换至${themes[next[theme]]}`} title={themes[theme]} onClick={() => setTheme(next[theme])}>
      <span aria-hidden="true">{symbols[theme]}</span>
    </button>;
  }
  return (
    <div className="theme-row">
      <span className="theme-row-label" aria-hidden="true">◐ 主题</span>
      <SelectField aria-label="颜色主题" value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
        {Object.entries(themes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>
    </div>
  );
}

interface Props {
  onStart: () => void;
  onProject: (id:string) => void;
  activeView: ViewId;
  onView: (view: ViewId) => void;
  inboxCount: number;
  conversations: ConversationItem[];
  selectedId: string | null;
  onConversation: (id: string) => void;
  conversationManagement: boolean;
  onManageConversation: (item: ConversationItem, action: "rename" | "archive" | "delete") => void;
  onCreate: () => void;
  onSettings?: () => void;
  onWorkspaceSettings?: () => void;
  workspaceWarning?: boolean;
  onAudit: () => void;
  onCommands: () => void;
  onLogout: () => void;
  chargedMu: number;
  boundMu: number;
  heldMu: number;
  limitMu: number;
  children: ReactNode;
}

export function ConsoleShell(props: Props) {
  const money = useMoney();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [activeMenu, setActiveMenu] = useState<string>();
  const [showArchived, setShowArchived] = useState(false);
  const [width, setWidth] = useState(224);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  // Move focus only after the committed drawer is visible. A backgrounded
  // or rescaled tab may not deliver the next animation frame promptly.
  const previousDrawer = useRef(drawer);
  useLayoutEffect(() => {
    if (previousDrawer.current === drawer) return;
    previousDrawer.current = drawer;
    const target = drawer ? closer.current : opener.current;
    target?.focus({ preventScroll: true });
    // A transitioning drawer can ignore a focus request at commit. Retry
    // once when the rail rests, never after the user chooses another control.
    const onTrigger = () => document.activeElement === opener.current || document.activeElement === document.body;
    if (!drawer || !target || !document.hasFocus() || !onTrigger()) return;
    const controller = new AbortController();
    const { signal } = controller;
    const frame = requestAnimationFrame(async () => {
      const slide = target.closest(".console-rail")?.getAnimations().find(animation =>
        "transitionProperty" in animation && animation.transitionProperty === "transform");
      if (slide) await slide.finished.catch(() => undefined);
      if (signal.aborted) return;
      controller.abort();
      if (target.isConnected && !target.disabled && document.hasFocus() && onTrigger()) {
        target.focus({ preventScroll: true });
      }
    });
    function stop() {
      cancelAnimationFrame(frame);
      controller.abort();
    }
    document.addEventListener("focusin", stop, { capture: true, signal });
    window.addEventListener("blur", stop, { signal });
    return stop;
  }, [drawer]);
  const visible = props.conversations.filter((item) => Boolean(item.archived) === showArchived &&
    (item.conversationId === props.selectedId || !item.scopeId.startsWith("scope:model-test:")));
  const usedMu = props.chargedMu + props.heldMu + props.boundMu;
  const pct = props.limitMu > 0 ? Math.round((usedMu / props.limitMu) * 100) : 0;

  function dismiss() {
    setActiveMenu(undefined);
    setDrawer(false);
  }
  function resize(next: number) {
    setWidth(Math.min(420, Math.max(216, next)));
  }
  return (
    <Layout.Root className="console-shell">
      <Layout.Body className="console-body">
        {drawer && <div className="nav-scrim" onClick={dismiss} aria-hidden="true" />}
        <Layout.Aside
          id="console-navigation"
          aria-label="控制台侧栏"
          className="console-rail"
          data-mobile-drawer={drawer ? "threads" : undefined}
          data-drawer={drawer || undefined}
          data-compact={collapsed || undefined}
          style={{ width }}
          onKeyDown={(event) => { if (event.key === "Escape") dismiss(); }}
        >
          <Sidebar.Root className="console-sidebar" collapsed={collapsed} onCollapsedChange={setCollapsed}>
            <Sidebar.Header className="console-brand">
              <span className="console-mark"><BrandMark size={22} /></span>
              <strong>AegisPi</strong>
              <Sidebar.Trigger className="desktop-collapse" aria-label={collapsed ? "展开侧栏" : "收起侧栏"}>
                {collapsed ? <LeftPanelOpenIcon /> : <LeftPanelCloseIcon />}
              </Sidebar.Trigger>
              <Button hierarchy="tertiary" ref={closer} className="mobile-close" aria-label="关闭会话列表" data-close-drawer="threads" onClick={dismiss}>
                <LeftPanelCloseIcon />
              </Button>
            </Sidebar.Header>
            <div className="console-navigation-content">
              <Button hierarchy="tertiary" className="command-trigger" aria-label="搜索命令或会话"
                onClick={() => { dismiss(); props.onCommands(); }}>
                <SearchIcon /><span>搜索</span><kbd>Ctrl K</kbd>
              </Button>
              <SideNavigation.Root aria-label="四视图切换">
                <SideNavigation.List>
                  {views.map(({ id, label, Icon }) => (
                    <SideNavigation.Item key={id}>
                      <SideNavigation.Link className="console-nav-link" href="/" active={id === props.activeView}
                        data-nav-view={id} aria-label={label} iconStart={<Icon />}
                        onClick={(event) => { event.preventDefault(); dismiss(); props.onView(id); }}>
                        <span className="nav-label">{label}</span>
                        {id === "approvals" && props.inboxCount > 0 &&
                          <span className="inbox-count" data-nav-approval-badge aria-label={`待处理 ${props.inboxCount >= 100 ? "超过 99" : props.inboxCount} 项`}>{props.inboxCount >= 100 ? "99+" : props.inboxCount}</span>}
                      </SideNavigation.Link>
                    </SideNavigation.Item>
                  ))}
                </SideNavigation.List>
              </SideNavigation.Root>
              <div className="console-threads">
                <div className="thread-list-heading">
                  <h2>{showArchived ? "已归档会话" : "最近会话"}</h2>
                  <div className="thread-list-actions">
                    {props.conversationManagement && <Button hierarchy="tertiary" data-action="toggle-archived"
                      aria-pressed={showArchived} onClick={() => setShowArchived(!showArchived)}>
                      {showArchived ? "最近" : "已归档"}
                    </Button>}
                    <Button hierarchy="tertiary" className="new-conversation" data-action="new-conversation" aria-label="新建对话" title="新建对话"
                      onClick={() => { dismiss(); props.onCreate(); }}>
                      <AddIcon />
                    </Button>
                  </div>
                </div>
                <div className="console-thread-scroll custom-scroll" data-thread-list>
                {!showArchived && <>
                  <button type="button" className="thread-link" data-open-start onClick={()=>{dismiss();props.onStart()}}>
                    <span>起始页与打开偏好</span>
                  </button>
                  <RecentProjects compact open={id=>{dismiss();props.onProject(id)}} />
                </>}
                {!visible.length && <p>{showArchived ? "暂无归档" : "暂无会话"}</p>}
                {[...visible].reverse().map((item) => {
                  const probe = item.scopeId.startsWith("scope:model-test:");
                  const label = probe ? "模型连接测试" : item.title || `会话 #${item.conversationId}`;
                  return <div className="thread-row" data-active-thread={props.activeView === "chat" && item.conversationId === props.selectedId ? "true" : undefined} key={`${item.runtimeEpoch}:${item.conversationId}`}>
                    <button type="button" className="thread-link" data-conversation-item={item.conversationId}
                      aria-current={item.conversationId === props.selectedId ? "true" : undefined}
                      onClick={() => { dismiss(); props.onConversation(item.conversationId); }}>
                      <span title={label}>{label}</span>
                      {!item.isActiveEpoch && <small>旧代际</small>}
                    </button>
                    {props.conversationManagement && item.isActiveEpoch && !probe && <Menu.Root
                      open={activeMenu === item.conversationId}
                      onOpenChange={(open) => setActiveMenu((current) =>
                        open ? item.conversationId : current === item.conversationId ? undefined : current)}>
                      <Menu.Trigger className="thread-more" aria-label={`会话操作 ${label}`} data-thread-menu={item.conversationId}>
                        <MoreHorizIcon />
                      </Menu.Trigger>
                      <Menu.Portal>
                        <Menu.Positioner align="end" side="bottom" sideOffset={5} className="thread-menu-position">
                          <Menu.Popup className="thread-menu" data-thread-popup={item.conversationId}>
                            <Menu.Item data-thread-action="rename" onClick={() => {
                              dismiss(); props.onManageConversation(item, "rename");
                            }}>重命名</Menu.Item>
                            <Menu.Item data-thread-action="archive" onClick={() => {
                              setActiveMenu(undefined); props.onManageConversation(item, "archive");
                            }}>
                              {item.archived ? "还原" : "归档"}
                            </Menu.Item>
                            <Menu.Item data-thread-action="export" onClick={() => {
                              const link = document.createElement("a");
                              link.href = api.conversationExportUrl(item);
                              link.download = `aegispi-conversation-${item.conversationId}.md`;
                              document.body.append(link);
                              link.click();
                              link.remove();
                              setActiveMenu(undefined);
                            }}>导出 Markdown</Menu.Item>
                            <Menu.Item data-thread-action="delete" onClick={() => {
                              dismiss(); props.onManageConversation(item, "delete");
                            }}>删除</Menu.Item>
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.Root>}
                  </div>;
                })}
                </div>
              </div>
            </div>
            <Sidebar.Footer className="console-footer">
              <div className="console-budget" title="按本实例的宿主费率估算。未返回用量时按上限占用，不代表供应商扣款。">
                <div className="console-budget-head">
                  <span>今日预算{money.currency === "CNY" ? " · 参考折算" : ""}</span>
                  <span className="console-budget-pct">{usedMu > props.limitMu ? "超出限额" : `占用 ${pct}%`}</span>
                </div>
                <progress aria-label="今日预算占用" value={usedMu} max={Math.max(1, props.limitMu)} />
                <strong>已结算 <Money mu={props.chargedMu} compact /> / <Money mu={props.limitMu} compact /></strong>
                <div className="console-budget-row">
                  <span>临时预留</span>
                  <span><Money mu={props.heldMu} compact /></span>
                </div>
                {props.boundMu > 0 && (
                  <div className="console-budget-row console-budget-bound" data-sidebar-bound-mu>
                    <span>保守占用</span>
                    <span><Money mu={props.boundMu} compact /></span>
                  </div>
                )}
              </div>
              <ThemeSelect compact={collapsed} />
              <div className="console-footer-actions">
                <Button hierarchy="tertiary" aria-label="操作记录" data-action="open-audit-log" onClick={() => { dismiss(); props.onAudit(); }}>
                  <HistoryIcon /><span>操作记录</span>
                </Button>
                {props.onSettings && <Button hierarchy="tertiary" aria-label="设置" data-action="open-settings"
                  onClick={() => { dismiss(); props.onSettings?.(); }}><SettingsIcon /><span>设置</span></Button>}

                <Button hierarchy="tertiary" aria-label="注销" data-action="logout" onClick={props.onLogout}><LogoutIcon /><span>注销</span></Button>
              </div>
            </Sidebar.Footer>
          </Sidebar.Root>
          {!collapsed && <div className="console-resize" role="separator" aria-orientation="vertical" aria-label="调整侧栏宽度"
            aria-valuenow={width} aria-valuemin={216} aria-valuemax={420} tabIndex={0}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              drag.current = { x: event.clientX, width };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => { if (drag.current) resize(drag.current.width + event.clientX - drag.current.x); }}
            onLostPointerCapture={() => { drag.current = null; }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              resize(width + (event.key === "ArrowLeft" ? -16 : 16));
            }} />}
        </Layout.Aside>
        <Layout.Main className="console-main">
          <Layout.Header className="mobile-header">
            <Button hierarchy="tertiary" ref={opener} data-open-drawer="threads" aria-label="打开导航" aria-controls="console-navigation"
              aria-expanded={drawer} onClick={() => setDrawer(true)}>
              <MenuIcon />
            </Button>
            <span>{views.find((view) => view.id === props.activeView)?.label}</span>
            <Button hierarchy="tertiary" className="mobile-search" aria-label="搜索命令或会话" onClick={props.onCommands}><SearchIcon /></Button>
          </Layout.Header>
          {props.workspaceWarning && (
            <div className="workspace-warning" role="status">
              <span>原工作区目录已失效。请重新绑定目录以恢复工作区访问。</span>
              <Button hierarchy="secondary" onClick={props.onWorkspaceSettings}>工作区设置</Button>
            </div>
          )}
          <div className="console-viewport">{props.children}</div>
        </Layout.Main>
      </Layout.Body>
    </Layout.Root>
  );
}
