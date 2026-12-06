import { Button, Card } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi, radarApi } from "../client/api";

type Inbox = Awaited<ReturnType<typeof radarApi.inbox>>["data"];

export function RadarInbox({ onToast }: { onToast: (message: string) => void }) {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [compiling, setCompiling] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let source: EventSource | undefined;
    const refresh = async () => {
      const { data } = await radarApi.inbox();
      if (active && data.ok) setInbox(data);
      return data.ok;
    };
    const load = () => { void refresh().catch(() => undefined); };
    void refresh().then((ok) => {
      if (!active || !ok) return;
      source = new EventSource("/api/v3/cognitive/events");
      for (const event of ["cognitive_snapshot", "radar_briefing_updated", "sentinel_alert"]) source.addEventListener(event, load);
    }).catch(() => undefined);
    return () => { active = false; source?.close(); };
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
        <h2 className="font-semibold">今日定制早报</h2>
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
