import { SelectField } from "../components/SelectField";
import { Button } from "@earendil-works/elanor-react";
import { useState } from "react";
import { api, type OperatorSettingsResponse } from "../client/api";

type Status = NonNullable<OperatorSettingsResponse["webSearch"]>;
const labels = { brave: "Brave Search", tavily: "Tavily", searxng: "SearXNG", "": "关闭" };
const field = "mt-1 w-full min-w-0 rounded-lg border border-line bg-canvas px-3 py-2 text-sm";

export function WebSearchSettings({ initial }: { initial: Status }) {
  const [active, setActive] = useState(initial);
  const [provider, setProvider] = useState(initial.provider ?? "");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState("");
  const testConnection = () => {
    if (!active.provider || busy || testing) return;
    setTesting(true);
    setMessage("");
    void api.testWebSearch().then(({ data }) => {
      if (data.ok) {
        const name = labels[(data.provider as keyof typeof labels) ?? ""] || data.provider || "搜索服务";
        setMessage(`搜索连接正常（${name}）：返回 ${data.resultCount ?? 0} 条结果。`);
      } else {
        setMessage(`搜索连接测试失败：${data.error === "web_address_blocked" ? "端点地址被私网策略拦截" : data.error ?? "请检查端点与凭据"}。`);
      }
    }).catch(() => setMessage("无法连接控制台执行搜索测试。")).finally(() => setTesting(false));
  };
  return (
    <form data-web-search-settings className="space-y-3 rounded-xl border border-line bg-canvas p-4" onSubmit={(event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      const secret = form.elements.namedItem("secret") as HTMLInputElement | null;
      if (secret) secret.value = "";
      setBusy(true);
      setMessage("");
      void api.updateWebSearch({
        provider: provider || null, authorize: fields.get("authorize") === "on",
        ...(provider === "searxng" ? { endpoint: fields.get("endpoint"), allowPrivate: fields.get("private") === "on" } :
          provider ? { secret: fields.get("secret") } : {}),
      }).then(({ data }) => {
        if (data.ok && data.webSearch) {
          setActive(data.webSearch);
          setMessage("网络检索设置已保存。");
        } else setMessage(data.error === "invalid_search_endpoint" ? "请输入有效的 HTTP(S) 搜索端点。" : "无法保存网络检索设置，请检查选项与凭据。");
      }).catch(() => setMessage("无法连接控制台以保存设置。")).finally(() => setBusy(false));
    }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold">网络检索</h4>
        <span className="text-xs text-muted">{labels[active.provider ?? ""]}</span>
      </div>
      <label className="block text-xs font-medium">搜索提供方
        <SelectField className={field} value={provider} disabled={busy} onChange={(event) => setProvider(event.target.value as keyof typeof labels)}>
          {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </SelectField>
      </label>
      {provider === "searxng" && <>
        <label className="block text-xs font-medium">SearXNG JSON 搜索端点
          <input type="url" name="endpoint" className={field} maxLength={1024} required defaultValue={active.endpoint} />
        </label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="private" defaultChecked={active.allowPrivate} />允许此端点访问本机或私网</label>
      </>}
      {(provider === "brave" || provider === "tavily") && <label className="block text-xs font-medium">API Key
        <input key={provider} type="password" name="secret" className={field} autoComplete="new-password" spellCheck={false} maxLength={512} required />
      </label>}
      {provider && <label className="flex items-start gap-2 text-xs">
        <input key={provider} type="checkbox" name="authorize" required />授权向所选服务发送搜索词。
      </label>}
      <div className="flex flex-wrap gap-2">
        <Button hierarchy="secondary" type="submit" disabled={busy || testing || (!provider && !active.provider)} className="min-h-11 btn-framed">
          {busy ? "保存中…" : "保存网络检索设置"}
        </Button>
        {active.provider && (
          <Button hierarchy="secondary" type="button" data-action="test-web-search" disabled={busy || testing}
            onClick={testConnection} className="min-h-11 btn-framed">
            {testing ? "测试中…" : "测试搜索连接"}
          </Button>
        )}
      </div>
      {message && <p role="status" className="text-xs text-muted">{message}</p>}
    </form>
  );
}
