import { useRef, useState, type ReactNode } from "react";
import { Button, Layout, Sidebar, SideNavigation } from "@earendil-works/elanor-react";
import { AddIcon, BookIcon, ChatBubbleIcon, FolderIcon, HistoryIcon, InboxIcon, LeftPanelCloseIcon,
  LeftPanelOpenIcon, LogoutIcon, MenuIcon, SettingsIcon } from "@earendil-works/elanor-icons-react";
import type { ConversationItem } from "../client/api";
import { setTheme, themes, useTheme, type Theme } from "../theme";
import { SearchIcon } from "@earendil-works/elanor-icons-react/search";

export const views = [
  { id: "chat", label: "对话", Icon: ChatBubbleIcon },
  { id: "approvals", label: "等你处理", Icon: InboxIcon },
  { id: "workspace", label: "工作台", Icon: FolderIcon },
  { id: "memory", label: "记忆与成本", Icon: BookIcon },
] as const;
export type ViewId = typeof views[number]["id"];

export function ThemeSelect() {
  const theme = useTheme();
  return <select aria-label="颜色主题" value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
    {Object.entries(themes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
  </select>;
}

interface Props {
  activeView: ViewId;
  onView: (view: ViewId) => void;
  inboxCount: number;
  conversations: ConversationItem[];
  selectedId: string | null;
  onConversation: (id: string) => void;
  onCreate: () => void;
  onSettings?: () => void;
  onWorkspaceSettings?: () => void;
  workspaceWarning?: boolean;
  onAudit: () => void;
  onCommands: () => void;
  onLogout: () => void;
  chargedMu: number;
  limitMu: number;
  children: ReactNode;
}

export function ConsoleShell(props: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [width, setWidth] = useState(264);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const visible = props.conversations.filter((item) =>
    item.conversationId === props.selectedId || !item.scopeId.startsWith("scope:model-test:"));
  function dismiss() {
    if (drawer) opener.current?.focus();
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
              <span className="console-mark" aria-hidden="true">π</span>
              <strong>AegisPi</strong>
              <Sidebar.Trigger className="desktop-collapse" aria-label={collapsed ? "展开侧栏" : "收起侧栏"}>
                {collapsed ? <LeftPanelOpenIcon /> : <LeftPanelCloseIcon />}
              </Sidebar.Trigger>
              <Button hierarchy="tertiary" ref={closer} className="mobile-close" aria-label="关闭会话列表" data-close-drawer="threads" onClick={dismiss}>
                <LeftPanelCloseIcon />
              </Button>
            </Sidebar.Header>
            <Sidebar.Content className="console-navigation-content">
              <Button hierarchy="tertiary" className="command-trigger" aria-label="搜索命令或会话"
                onClick={() => { dismiss(); props.onCommands(); }}>
                <SearchIcon /><span>搜索</span><kbd>Ctrl K</kbd>
              </Button>
              <Button hierarchy="secondary" className="new-conversation" data-action="new-conversation" aria-label="新建对话"
                onClick={() => { dismiss(); props.onCreate(); }}>
                <AddIcon /><span>新建对话</span>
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
                          <span className="inbox-count" data-nav-approval-badge aria-label={`等你处理 ${props.inboxCount} 项`}>{props.inboxCount}</span>}
                      </SideNavigation.Link>
                    </SideNavigation.Item>
                  ))}
                </SideNavigation.List>
              </SideNavigation.Root>
              <div className="console-threads" data-thread-list>
                <h2>最近会话</h2>
                {!visible.length && <p>暂无会话</p>}
                {[...visible].reverse().map((item) => {
                  const label = item.scopeId.startsWith("scope:model-test:") ? "模型连接测试" : `会话 #${item.conversationId}`;
                  return <button key={`${item.runtimeEpoch}:${item.conversationId}`} type="button"
                    data-conversation-item={item.conversationId} aria-current={item.conversationId === props.selectedId ? "true" : undefined}
                    onClick={() => { dismiss(); props.onConversation(item.conversationId); }}>
                    <span title={label}>{label}</span>
                    {!item.isActiveEpoch && <small>旧代际</small>}
                  </button>;
                })}
              </div>
            </Sidebar.Content>
            <Sidebar.Footer className="console-footer">
              <div className="console-budget" title="今日预算">
                <span>今日预算 · μUSD</span><strong>{props.chargedMu.toLocaleString()} / {props.limitMu.toLocaleString()}</strong>
                <progress aria-label="今日预算" value={props.chargedMu} max={Math.max(1, props.limitMu)} />
              </div>
              <ThemeSelect />
              {props.onSettings && <Button hierarchy="tertiary" aria-label="设置" data-action="open-settings"
                onClick={() => { dismiss(); props.onSettings?.(); }}><SettingsIcon /><span>设置</span></Button>}
              {props.onWorkspaceSettings && <Button hierarchy="tertiary" aria-label="工作区设置" data-action="open-workspace-settings"
                onClick={() => { dismiss(); props.onWorkspaceSettings?.(); }}><FolderIcon /><span>工作区设置</span></Button>}
              <Button hierarchy="tertiary" aria-label="操作记录" data-action="open-audit-log" onClick={() => { dismiss(); props.onAudit(); }}>
                <HistoryIcon /><span>操作记录</span>
              </Button>
              <Button hierarchy="tertiary" aria-label="注销" data-action="logout" onClick={props.onLogout}><LogoutIcon /><span>注销</span></Button>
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
              aria-expanded={drawer} onClick={() => { setDrawer(true); requestAnimationFrame(() => closer.current?.focus()); }}>
              <MenuIcon />
            </Button>
            <span>{views.find((view) => view.id === props.activeView)?.label}</span>
            {props.inboxCount > 0 && <span className="inbox-count" aria-label={`等你处理 ${props.inboxCount} 项`}>{props.inboxCount}</span>}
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
