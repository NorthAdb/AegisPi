import { billLabel, hasBill } from "../client/billing";
import { useId, useState } from "react";
import type { BudgetSummary } from "../client/api";
import { exactMoney, useMoney } from "../client/money";
import { SortableTable } from "./SortableTable";

const poolLabels = { prod: "生产", shadow: "影子", summary: "摘要" };
const percent = (value: number | null) => value === null ? "—" : value.toFixed(1) + "%";
const columns = (labels: string[]) => labels.map((label) => ({ label }));

export function BudgetCharts({ budget }: { budget: BudgetSummary }) {
  const [details, setDetails] = useState(false);
  const poolId = useId();
  const cacheId = useId();
  const pools = budget.poolTotals ?? [];
  const money = useMoney();
  const mu = (value: number | null) => value === null ? "—" : money.format(value);
  const moneyCell = (value: number | null) => ({ value, content: mu(value), title: value === null ? undefined : exactMoney(value) });
  const byDate = new Map<string, { input: number; cached: number }>();
  const ledger = budget.reservations.map((row) => {
    const { chargeDay, inputTokens, cacheReadTokens, cacheWriteTokens } = row;
    let rate: number | null = null;
    if (hasBill(row) && inputTokens != null && cacheReadTokens != null && cacheWriteTokens != null) {
      const input = inputTokens + cacheReadTokens + cacheWriteTokens;
      if (input > 0) {
        const day = byDate.get(chargeDay) ?? { input: 0, cached: 0 };
        byDate.set(chargeDay, { input: day.input + input, cached: day.cached + cacheReadTokens });
        rate = cacheReadTokens / input * 100;
      }
    }
    return { id: row.requestId, cells: [{ value: chargeDay }, { value: row.purpose }, { value: billLabel(row) },
      moneyCell(row.upperMu), moneyCell(hasBill(row) ? row.actualMu : null),
      { value: rate, content: percent(rate) }] };
  });
  const days = [...byDate].sort(([a], [b]) => a.localeCompare(b)).slice(-7);
  return <section className="budget-analytics bg-canvas border border-line rounded-xl p-4 text-xs space-y-3" data-budget-analytics>
    <header className="flex flex-wrap justify-between items-center gap-2">
      <h3 className="font-semibold">预算占用与缓存</h3>
      <div className="budget-toggle" role="group" aria-label="预算显示方式">
        <button type="button" aria-pressed={!details} onClick={() => setDetails(false)}>图表视图</button>
        <button type="button" aria-pressed={details} onClick={() => setDetails(true)}>数据明细</button>
      </div>
    </header>
    {details ? <div className="space-y-3" data-budget-details>
      {pools.length > 0 && <SortableTable label="三池预算" columns={columns(["预算池", "已结算", "保守占用", "临时预留", "可用"])}
        rows={pools.map((pool) => ({ id: pool.pool, cells: [{ value: poolLabels[pool.pool] }, ...[
          pool.settledMu, pool.chargedBoundMu, pool.heldMu, pool.availableMu === null ? null : Math.max(0, pool.availableMu),
        ].map(moneyCell)] }))} />}
      {ledger.length > 0 ? <SortableTable className="budget-ledger-table" label="最近预留与结算流水" rows={ledger}
        columns={columns(["日期", "用途", "状态", "预留", "已结算", "缓存命中"])} /> : <p>暂无模型调用预留</p>}
    </div> : <div className="space-y-4" data-budget-charts>
      {pools.length > 0 && <figure>
        <figcaption>三池当日占用</figcaption>
        <svg viewBox={`0 0 300 ${44 * pools.length}`} role="img" aria-labelledby={poolId}>
          <title id={poolId}>{pools.map((pool) => `${poolLabels[pool.pool]}已结算 ${mu(pool.settledMu)}，保守占用 ${mu(pool.chargedBoundMu)}`).join("。")}</title>
          {pools.map((pool, index) => {
            const y = 44 * index;
            const portion = (value: number) => pool.limitMu ? Math.min(1, value / pool.limitMu) * 235 : 0;
            const settled = portion(pool.settledMu);
            const bound = Math.min(235 - settled, portion(pool.chargedBoundMu));
            const held = Math.min(235 - settled - bound, portion(pool.heldMu));
            const tooltip = `已结算 ${exactMoney(pool.settledMu)} · 保守占用 ${exactMoney(pool.chargedBoundMu)} · 临时预留 ${exactMoney(pool.heldMu)}`;
            return <g key={pool.pool}>
              <title>{tooltip}</title>
              <text x="3" y={y + 19}>{poolLabels[pool.pool]}</text>
              <rect className="budget-track" x="45" y={y + 8} width="235" height="15" rx="3" />
              <rect className="budget-spend" x="45" y={y + 8} width={settled} height="15" />
              <rect className="budget-bound" x={45 + settled} y={y + 8} width={bound} height="15" />
              <rect className="budget-held" x={45 + settled + bound} y={y + 8} width={held} height="15" />
              <text x="45" y={y + 38}>{mu(pool.settledMu + pool.chargedBoundMu + pool.heldMu)} / {mu(pool.limitMu)}</text>
            </g>;
          })}
        </svg>
        <div className="budget-legend"><span>已结算</span><span>保守占用</span><span>临时预留</span></div>
      </figure>}
      <figure>
        <figcaption>近期缓存命中率</figcaption>
        {!days.length ? <p className="text-muted">暂无已结算的缓存记录</p> :
          <svg viewBox="0 0 300 132" role="img" aria-labelledby={cacheId}>
            <title id={cacheId}>{days.map(([day, usage]) => `${day} 命中 ${percent(usage.cached / usage.input * 100)}`).join("。")}</title>
            <text x="0" y="26">100%</text><text x="12" y="105">0%</text>
            {days.map(([day, usage], index) => {
              const x = 40 + 256 / days.length * (index + .5);
              const height = 80 * usage.cached / usage.input;
              return <g key={day}>
                <title>{day}: {percent(usage.cached / usage.input * 100)}</title>
                <rect className="budget-track" x={x - 10} y="23" width="20" height="80" rx="3" />
                <rect className="budget-spend" x={x - 10} y={103 - height} width="20" height={height} />
                <text x={x} y={Math.max(12, 96 - height)} textAnchor="middle">{percent(usage.cached / usage.input * 100)}</text>
                <text x={x} y="122" textAnchor="middle">{day.slice(5)}</text>
              </g>;
            })}
          </svg>}
      </figure>
    </div>}
  </section>;
}
