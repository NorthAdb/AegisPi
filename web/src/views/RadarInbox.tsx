import { subscribeAppEvents } from "../client/events";
import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi, radarApi } from "../client/api";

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
  return (
    <>
      {inbox.alerts.length > 0 && <section aria-label="网页哨兵告警" className="space-y-2" data-sentinel-alerts>
        <h2 className="text-sm font-semibold text-critical">网页哨兵告警</h2>
        {inbox.alerts.map((alert) => <Card key={alert.itemId} className="border border-line bg-critical-surface p-3">
          <a className="font-semibold underline" href={alert.url} target="_blank" rel="noreferrer">{alert.title}</a>
          <p className="text-sm break-words">{alert.reason}</p>
          <blockquote className="text-xs text-muted break-words">{alert.evidence}</blockquote>
          <time className="text-xs text-muted" dateTime={new Date(alert.at).toISOString()}>{new Date(alert.at).toLocaleString()}</time>
        </Card>)}
      </section>}
      <Card className="border border-line p-4 space-y-3" data-radar-briefing>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">今日定制早报</h2>
          <Button type="button" hierarchy="tertiary" className="btn-framed" disabled={refreshing} onClick={async () => {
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
        </div>
        {!inbox.briefing ? <p className="text-sm text-muted">今日暂无早报。</p> : <>
          <time className="text-xs text-muted" dateTime={inbox.briefing.date}>{inbox.briefing.date}</time>
          {inbox.briefing.highlights.map((item) => <article key={item.itemId} className="border-t border-line pt-3 space-y-2">
            <h3 className="text-sm font-semibold break-words">{item.url
              ? <a href={item.url} target="_blank" rel="noreferrer" className="underline">{item.title}</a> : item.title}</h3>
            <p className="text-sm break-words">{item.summary}</p>
            {item.topics.length > 0 && <p className="text-xs text-muted">{item.topics.join(" · ")}</p>}
            <Button type="button" hierarchy="tertiary" disabled={compiling !== null} onClick={() => void compile(item.itemId)}>编译进 Wiki</Button>
          </article>)}
        </>}
      </Card>
    </>
  );
}
