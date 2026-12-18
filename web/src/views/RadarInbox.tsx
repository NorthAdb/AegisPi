import { subscribeAppEvents } from "../client/events";
import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { radarApi } from "../client/radar";
import { cognitiveApi } from "../client/api";

type Inbox = Awaited<ReturnType<typeof radarApi.inbox>>["data"];

export function RadarInbox({ onToast }: { onToast: (message: string) => void }) {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [compiling, setCompiling] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const { data } = await radarApi.inbox();
      if (active && data.ok) setInbox(data);
      return data.ok;
    };
    const load = () => { void refresh().catch(() => undefined); };
    load();
    const off = subscribeAppEvents(["open", "cognitive_snapshot", "radar_briefing_updated", "sentinel_alert"], load);
    return () => { active = false; off(); };
  }, []);
  async function compile(id: string) {
    setCompiling(id);
    try {
      const { data } = await cognitiveApi.compile(id);
      onToast(data.ok ? "已发起 Wiki 编译。" : "暂时无法编译该条目。");
    } catch { onToast("暂时无法编译该条目。"); }
    finally { setCompiling(null); }
  }
  if (!inbox) return null;

  const refreshBtn = (
    <Button type="button" hierarchy="tertiary" className="btn-framed px-3 py-1.5 rounded-lg text-xs" disabled={refreshing} onClick={async () => {
      setRefreshing(true);
      try {
        const { data } = await radarApi.refreshBriefing();
        if (!data.ok) throw new Error("briefing_refresh_failed");
        const next = await radarApi.inbox();
        if (next.data.ok) setInbox(next.data);
        onToast(next.data.briefing ? "已刷新今日早报。" : "暂无可汇入今日早报的条目。");
      } catch { onToast("早报刷新失败，请检查 Vault、预算和模型连接。"); }
      finally { setRefreshing(false); }
    }}>{refreshing ? "刷新中…" : "立即刷新早报"}</Button>
  );

  return (
    <div className="space-y-3">
      {inbox.alerts.length > 0 && <section aria-label="网页哨兵告警" className="space-y-2" data-sentinel-alerts>
        <h3 className="text-xs font-semibold text-critical">⚠ 网页哨兵告警 ({inbox.alerts.length})</h3>
        {inbox.alerts.map((alert) => <Card key={alert.itemId} className="rounded-xl border border-line bg-critical-surface p-3.5 space-y-1.5">
          <a className="text-sm font-semibold underline text-ink" href={alert.url} target="_blank" rel="noreferrer">{alert.title}</a>
          <p className="text-xs text-ink break-words">{alert.reason}</p>
          <blockquote className="text-xs text-muted break-words border-l-2 border-critical pl-2.5">{alert.evidence}</blockquote>
          <time className="block text-[11px] text-muted font-mono" dateTime={new Date(alert.at).toISOString()}>{new Date(alert.at).toLocaleString()}</time>
        </Card>)}
      </section>}

      {!!inbox.imports?.length && <section className="rounded-xl border border-line p-3 text-xs">
        <h3 className="font-semibold">今日导入（最近 20 条）</h3>
        <ul>{inbox.imports.map(item => <li key={item.id} className="break-words">
          {item.title} · {item.ready ? "已消化" : "请在资料页查看进度"}
        </li>)}</ul>
        <p>刷新早报会重新汇总已消化的资料，可能产生模型费用。</p>
      </section>}
      {!inbox.briefing ? (
        <details className="rounded-xl border border-line bg-surface px-4 py-3 text-xs" data-radar-briefing>
          <summary className="cursor-pointer flex items-center justify-between gap-2 font-medium text-muted">
            <span>今日定制早报 · 暂无新汇总</span>
          </summary>
          <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted">有新雷达或早报投递后可手动刷新汇总。</span>
            {refreshBtn}
          </div>
        </details>
      ) : (
        <Card className="rounded-xl border border-line bg-canvas p-4 space-y-3" data-radar-briefing>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-ink">今日定制早报</h3>
              <time className="text-[11px] text-muted font-mono" dateTime={inbox.briefing.date}>{inbox.briefing.date}</time>
            </div>
            {refreshBtn}
          </div>
          <div className="divide-y divide-line">
            {inbox.briefing.highlights.map((item) => <article key={item.itemId} className="py-3 first:pt-1 last:pb-0 space-y-2">
              <h4 className="text-sm font-semibold break-words text-ink">{item.url
                ? <a href={item.url} target="_blank" rel="noreferrer" className="underline text-accent">{item.title}</a> : item.title}</h4>
              <p className="text-xs text-muted leading-relaxed break-words">{item.summary}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {item.topics.length > 0 ? <span className="text-[11px] text-muted">{item.topics.join(" · ")}</span> : <span />}
                <Button type="button" hierarchy="tertiary" className="btn-framed px-2.5 py-1 rounded-md text-xs" disabled={compiling !== null}
                  onClick={() => void compile(item.itemId)}>编译进 Wiki</Button>
              </div>
            </article>)}
          </div>
        </Card>
      )}
    </div>
  );
}
