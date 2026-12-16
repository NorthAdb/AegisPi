import { SelectField } from "../components/SelectField";
import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { api, type CustomMcpServer } from "../client/api";

const empty = { displayName: "", command: "", artifact: "", args: "", riskMode: "read_only" as CustomMcpServer["riskMode"], envKey: "", secret: "" };
const field = "mt-1 block w-full min-w-0 rounded-lg border border-line bg-canvas px-2.5 py-2 text-ink";
const labels: Record<string, string> = {
  mcp_binary_sha256_mismatch: "程序指纹已变化，连接被阻止。",
  mcp_env_invalid: "环境变量名或凭据格式无效。",
  mcp_wrapper_requires_pinned_node_script: "使用宿主 Node 启动时，首个参数须为固定脚本的绝对路径。",
  mcp_artifact_unavailable: "无法读取本机程序或脚本。",
  mcp_server_disabled: "服务器已停用。",
  mcp_secret_in_configuration: "请将凭据填写到独立的加密凭据字段。",
};

export function CustomMcpSettings({ onOpenPins }: { onOpenPins: () => void }) {
  const [servers, setServers] = useState<CustomMcpServer[]>([]);
  const [form, setForm] = useState<typeof empty>();
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const refresh = async () => {
    const { data } = await api.getCustomMcpServers();
    if (!data.ok) throw new Error();
    setServers(data.servers);
  };
  useEffect(() => { void refresh().catch(() => setIssue("无法读取自定义 MCP 设置。")); }, []);
  const enter = (server?: CustomMcpServer) => {
    setEditing(server?.serverId);
    setNotice("");
    setIssue("");
    setForm(server ? { ...empty, displayName: server.displayName, riskMode: server.riskMode } : empty);
  };
  const perform = async (operation: () => Promise<{ ok: boolean; error?: string; code?: string }>, success: string) => {
    setBusy(true);
    setIssue("");
    setNotice("");
    try {
      const result = await operation();
      if (result.ok) setNotice(success);
      else setIssue(labels[result.error ?? result.code ?? ""] ?? "无法完成操作，请核对本机程序和配置。");
      await refresh();
    } catch { setIssue("无法更新自定义 MCP 设置。"); }
    finally { setBusy(false); }
  };
  const cancel = () => { setForm(undefined); setEditing(undefined); };
  return <Card className="rounded-xl border border-line bg-canvas p-4 space-y-3" data-custom-mcp-settings>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold">自定义 MCP 服务器</h4>
      <Button hierarchy="tertiary" type="button" className="workspace-touch" data-custom-mcp-add disabled={busy} onClick={() => enter()}>添加服务器</Button>
    </div>
    {notice && <p role="status" className="text-xs text-positive">{notice}</p>}
    {issue && <p role="alert" className="text-xs text-critical">{issue}</p>}
    {form && <form className="space-y-3 text-xs" data-custom-mcp-form onSubmit={(event) => {
      event.preventDefault();
      if (Boolean(form.envKey.trim()) !== Boolean(form.secret)) { setIssue("请同时填写环境变量名和凭据。"); return; }
      const serverId = editing;
      const input = { displayName: form.displayName.trim(), riskMode: form.riskMode,
        ...(serverId ? {} : { command: form.command.trim(), pinnedArtifactPath: form.artifact.trim() || undefined,
          args: form.args.split(/\r?\n/).filter((arg) => arg.length > 0) }),
        ...(form.envKey && form.secret ? { credentialEnv: { [form.envKey.trim()]: form.secret } } : {}) };
      setForm({ ...form, secret: "" });
      void perform(async () => {
        const result = await api.saveCustomMcpServer(input, serverId);
        if (result.data.ok) cancel();
        return result.data;
      }, "连接器已保存。测试连接后可前往工作台核准工具。");
    }}>
      <label className="block">显示名称
        <input required maxLength={80} className={field} value={form.displayName}
          onChange={(event) => setForm({ ...form, displayName: event.target.value })} />
      </label>
      {!editing && <>
        <label className="block">可信本机程序的绝对路径
          <input required className={field} value={form.command} onChange={(event) => setForm({ ...form, command: event.target.value })} />
        </label>
        <label className="block">固定指纹的脚本绝对路径（使用宿主 Node 时必填）
          <input className={field} value={form.artifact} onChange={(event) => setForm({ ...form, artifact: event.target.value })} />
        </label>
        <label className="block">启动参数（每行一个参数）
          <textarea className={field} rows={3} value={form.args} onChange={(event) => setForm({ ...form, args: event.target.value })} />
        </label>
      </>}
      <label className="block">运行模式
        <SelectField className={field} value={form.riskMode} onChange={(event) => setForm({ ...form, riskMode: event.target.value as typeof form.riskMode })}>
          <option value="read_only">只读</option>
          <option value="approved_write">写入需审批</option>
        </SelectField>
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block min-w-0">凭据环境变量名（可选）
          <input className={field} value={form.envKey} autoComplete="off" onChange={(event) => setForm({ ...form, envKey: event.target.value })} />
        </label>
        <label className="block min-w-0">DPAPI 凭据
          <input type="password" className={field} value={form.secret} autoComplete="new-password"
            onChange={(event) => setForm({ ...form, secret: event.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" hierarchy="primary" className="workspace-touch" disabled={busy}>保存服务器</Button>
        <Button type="button" hierarchy="tertiary" className="workspace-touch" onClick={cancel} disabled={busy}>取消</Button>
      </div>
    </form>}
    {!form && !servers.length && !issue && <p className="text-xs text-muted">暂无自定义 MCP 服务器。</p>}
    {servers.map((server) => <div className="space-y-2 border-t border-line pt-3 text-xs" data-custom-mcp-server={server.serverId} key={server.serverId}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="break-all">{server.displayName}</strong>
        <span className={server.connected ? "text-positive" : "text-muted"}>{!server.enabled ? "已停用" : server.connected ? "已连接" : "未连接"}</span>
        <span className="text-muted">{server.riskMode === "read_only" ? "只读" : "写入需审批"}</span>
      </div>
      <div className="break-all text-muted">{server.command}</div>
      {!!server.envKeys.length && <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted">已配置凭据</span>
        {server.envKeys.map((key) => <Button key={key} type="button" hierarchy="tertiary" className="workspace-touch break-all" disabled={busy}
          onClick={() => {
            if (window.confirm("移除此环境变量的加密凭据？")) void perform(async () =>
              (await api.saveCustomMcpServer({ credentialEnv: { [key]: null } }, server.serverId)).data, "凭据已移除。");
          }}>{key} · 移除</Button>)}
      </div>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" hierarchy="secondary" className="workspace-touch btn-framed" disabled={busy || !server.enabled} data-custom-mcp-connect
          onClick={() => void perform(async () => (await api.connectCustomMcpServer(server.serverId)).data, "已刷新工具指纹。")}>测试连接</Button>
        <Button type="button" hierarchy="secondary" className="workspace-touch btn-framed" disabled={busy} onClick={() => enter(server)}>编辑</Button>
        <Button type="button" hierarchy="secondary" className="workspace-touch btn-framed" disabled={busy}
          onClick={() => void perform(async () => (await api.saveCustomMcpServer({ enabled: !server.enabled }, server.serverId)).data,
            server.enabled ? "服务器已停用。" : "服务器已启用，请测试连接。")}>{server.enabled ? "停用" : "启用"}</Button>
        <Button type="button" hierarchy="secondary" className="workspace-touch btn-danger-soft" disabled={busy} onClick={() => {
          if (window.confirm("移除这台 MCP 服务器并撤销其所有工具？")) void perform(async () =>
            (await api.deleteCustomMcpServer(server.serverId)).data, "服务器已移除。");
        }}>移除服务器</Button>
      </div>
    </div>)}
    {!!servers.length && <Button type="button" hierarchy="secondary" className="workspace-touch btn-framed" onClick={onOpenPins}>前往工作台管理工具</Button>}
  </Card>;
}
