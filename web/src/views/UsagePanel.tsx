import { useEffect, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { api, type UsageSummary, type UsageTotals } from "../client/api";

const count = new Intl.NumberFormat("zh-CN").format;

function UsageCard({ title, name, value }: { title: string; name: string; value: UsageTotals | null }) {
  const missing = value && !value.known && (value.pending + value.sentUnknown > 0);
  return <section data-usage={name} className="min-w-0 rounded-xl border border-line bg-canvas p-3 space-y-2 break-words">
    <h3 className="font-semibold text-ink">{title}</h3>
    {!value ? <p>未选择对话</p> : <>
      <strong className="block text-xl text-ink tabular-nums" data-tokens={missing ? "unknown" : value.total}>
        {missing ? "待回执" : count(value.total)}
      </strong>
      <p>已记录 {count(value.known)} 笔</p>
      {(value.pending + value.sentUnknown > 0) && <p className="font-medium text-ink">
        已发，用量未知 {value.sentUnknown} 笔<br />在途或发送未知 {value.pending} 笔
      </p>}
      <details>
        <summary className="cursor-pointer py-1">用量明细</summary>
        <dl className="space-y-1 pt-1">
          {([["输入",value.input],["输出",value.output],["缓存读取",value.cacheRead],["缓存写入",value.cacheWrite],
            ["生产池",value.pools.prod],["摘要池",value.pools.summary],["影子池",value.pools.shadow]] as const)
            .map(([label,n]) => <div key={label} className="flex flex-wrap justify-between gap-x-1">
              <dt>{label}</dt><dd>{missing ? "—" : count(n)}</dd></div>)}
        </dl>
        <p className="mt-2">独立或未分配 {value.independent} 笔 · 本地操作 {value.local} 次（不计入）</p>
      </details>
    </>}
  </section>;
}

export function UsagePanel({ id, epoch }: { id: string | null; epoch: string }) {
  const [data,setData] = useState<UsageSummary | null>(null);
  const [failure,setFailure] = useState("");
  const unavailable = "用量暂不可用，请检查连接和会话权限。";
  const [version,reload] = useState(0);
  useEffect(() => {
    let current = true;
    setFailure("");
    setData(null);
    void api.getUsage(id,epoch).then(({data,status}) => {
      if (current) {
        if (data.ok) setData(data);
        else setFailure(status === 422 ? "累计 Token 超出可精确显示的范围。" : unavailable);
      }
    }).catch(() => { if (current) setFailure(unavailable); });
    return () => { current = false; };
  },[id,epoch,version]);
  return <>
    <h2>Token 用量</h2>
    <div className="min-w-0 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span role="status">{failure || (data ? data.chargeDay + " · " + data.zone : "正在读取用量…")}</span>
        <Button disabled={!failure && !data} onClick={() => reload(n => n+1)}>刷新用量</Button>
      </div>
      {data && <div data-testid="usage-summary" className="grid gap-3 xl:grid-cols-3">
        <UsageCard name="current" title="当前对话" value={data.current} />
        <UsageCard name="today" title="今日" value={data.today} />
        <UsageCard name="lifetime" title="累计" value={data.lifetime} />
      </div>}
      {data && [data.current, data.today, data.lifetime].some(v => v && v.pending > 0) &&
        <p>缺少独立发送证明的请求计入「在途或发送未知」。「已发，用量未知」为零笔不代表回执齐全。</p>}
      <p>只合计已记录的 Token，缺失回执不计入。兼容端点的缺项可能由适配器归零。今日按预留时的记账日和时区统计，累计包含旧运行代次。</p>
    </div>
  </>;
}
