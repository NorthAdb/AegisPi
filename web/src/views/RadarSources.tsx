import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { radarApi, type RadarKind, type RadarSourceForm, type RadarSourceView } from "../client/api";

const kindLabels: Record<RadarKind, string> = {
  rss: "RSS / Atom", search_query: "搜索词", grok_imap: "Grok 只读 IMAP", web_sentinel: "网页哨兵",
};
const blank: RadarSourceForm = { kind: "rss", name: "", target: "", watchRule: "", intervalMinutes: 60 };
const fieldClass = "w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-sm";

export function RadarSources({ onToast }: { onToast: (message: string) => void }) {
  const [sources, setSources] = useState<RadarSourceView[] | null>(null);
  const [form, setForm] = useState(blank);
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState("");
  async function refresh() {
    const { data } = await radarApi.sources();
    if (data.ok) setSources(data.sources);
  }
  useEffect(() => { void refresh().catch(() => undefined); }, []);
  async function run(action: () => Promise<string>) {
    setBusy(true);
    try { onToast(await action()); }
    catch { onToast("操作未完成，请检查连接。"); }
    finally { setBusy(false); }
  }
  function clear() { setEditing(undefined); setForm(blank); }
  if (!sources) return null;
  return (
    <Card className="border border-line p-4 space-y-4" data-radar-sources>
      <h2 className="font-semibold">雷达与网页哨兵</h2>
      <form className="grid gap-3 md:grid-cols-2" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const { data } = await radarApi.save(form, editing);
          if (!data.ok) return "无法保存雷达源，请检查配置与 Vault 权限。";
          clear();
          await refresh();
          return "雷达源已保存。";
        });
      }}>
        <label className="text-xs">类型<select className={fieldClass} value={form.kind} onChange={(event) =>
          setForm({ ...form, kind: event.target.value as RadarKind })}>{Object.entries(kindLabels).map(([kind, label]) =>
          <option value={kind} key={kind}>{label}</option>)}</select></label>
        <label className="text-xs">名称<input className={fieldClass} required maxLength={100} value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        {form.kind !== "grok_imap" && <label className="text-xs">{form.kind === "search_query" ? "搜索词" : "源网址"}
          <input className={fieldClass} type={form.kind === "search_query" ? "text" : "url"} required value={form.target}
            onChange={(event) => setForm({ ...form, target: event.target.value })} /></label>}
        {form.kind === "web_sentinel" && <label className="text-xs">匹配规则<textarea className={fieldClass} required maxLength={1000}
          value={form.watchRule} onChange={(event) => setForm({ ...form, watchRule: event.target.value })} /></label>}
        <label className="text-xs">拉取间隔（分钟）<input className={fieldClass} type="number" min={1} max={1440} required
          value={form.intervalMinutes} onChange={(event) => setForm({ ...form, intervalMinutes: Number(event.target.value) })} /></label>
        <div className="flex items-end gap-2"><Button hierarchy="primary" type="submit" disabled={busy}>{editing ? "保存源" : "添加源"}</Button>
          {editing && <Button hierarchy="tertiary" type="button" onClick={clear}>取消</Button>}</div>
      </form>
      {sources.map((source) => <article key={source.source_id} className="border-t border-line pt-3 space-y-2">
        <div className="text-sm font-medium break-words">{source.name} · {kindLabels[source.kind]}
          {source.consecutive_failures > 0 && <span className="text-critical"> · 连续失败 {source.consecutive_failures} 次</span>}</div>
        {source.url_or_query && <p className="text-xs text-muted break-all">{source.url_or_query}</p>}
        {source.watch_rule && <p className="text-xs break-words">{source.watch_rule}</p>}
        <div className="flex flex-wrap gap-2">
          <Button hierarchy="tertiary" type="button" disabled={busy} onClick={() => {
            setEditing(source.source_id); setForm({ kind: source.kind, name: source.name, target: source.url_or_query,
              watchRule: source.watch_rule ?? "", intervalMinutes: source.interval_minutes });
          }}>编辑</Button>
          <Button hierarchy="tertiary" type="button" disabled={busy} onClick={() => void run(async () => {
            const { data } = await radarApi.save({ enabled: !source.enabled }, source.source_id);
            await refresh();
            return data.ok ? (source.enabled ? "雷达源已停用。" : "雷达源已启用。") : "无法修改源状态。";
          })}>{source.enabled ? "停用" : "启用"}</Button>
          <Button hierarchy="tertiary" type="button" disabled={busy || !source.enabled} onClick={() => void run(async () => {
            const { data } = await radarApi.pull(source.source_id);
            await refresh();
            return data.ok ? (data.state === "unchanged" ? "源内容无变化。" : "拉取已完成。") : "拉取失败，请检查来源配置。";
          })}>立即拉取</Button>
          <Button hierarchy="tertiary" type="button" disabled={busy} onClick={() => void run(async () => {
            const { data } = await radarApi.remove(source.source_id);
            if (editing === source.source_id) clear();
            await refresh();
            return data.ok ? "雷达源已删除。" : "无法删除源。";
          })}>删除</Button>
        </div>
      </article>)}
      <div className="border-t border-line pt-3 space-y-2">
        <h3 className="text-sm font-semibold">Grok 早报联动</h3>
        <p className="text-xs text-muted">配置只读 IMAP 接收 [Grok-Briefing]，或将 Grok 早报粘贴到收件箱。</p>
        <Button hierarchy="tertiary" type="button" disabled={busy} onClick={() => void run(async () => {
          const { data } = await radarApi.focus();
          if (!data.ok || !data.prompt) return "无法读取 Grok 关注焦点。";
          setFocus(data.prompt);
          try { await navigator.clipboard.writeText(data.prompt); return "已复制五行 Grok 关注焦点。"; }
          catch { return "可在下方选中文字并复制。"; }
        })}>复制五行 Grok 关注焦点</Button>
        {focus && <textarea className={fieldClass} aria-label="Grok 关注焦点" rows={5} value={focus} readOnly />}
      </div>
    </Card>
  );
}
