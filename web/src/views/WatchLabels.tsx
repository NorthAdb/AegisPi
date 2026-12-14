import type { Decision, QuoteTarget, Rule, WatchCheck } from "../client/watch";

export const scheduleNote = "受限频约束。网页检查不受 Wiki 巡检时段限制，夜间也可能执行。";
export const operators = { gte: "至少", gt: "大于", lte: "至多", lt: "小于", eq: "等于" };
export const condition = (rule: Rule) => rule.metric + " " + operators[rule.operator] + " " + rule.threshold + " " + rule.unit;
export const scopeOf = (rule: Pick<Rule, "subject" | "scope">) =>
  rule.subject + " · " + (rule.scope || "未限定平台");
export const localTime = (value: number) => new Date(value).toLocaleString("zh-CN", { hour12: false });
export const mu = (value: number) => value.toLocaleString("zh-CN");
export const adviser = (target: QuoteTarget | null) => target
  ? "Router · " + target.provider + " / " + target.modelId + " 提供引文建议，单次预留 " + mu(target.reserveMu) + " 微美元"
  : "仅本机规则核对，不调用模型";
const stateLabels = {
  edited: "原页已手改。旧决定仅供追溯，请核对当前页面，不要沿用旧批准。",
  missing: "本地原始证据缺失，无法核对原话。请从原来源重新查证。",
  expired: "原决定已到复验时间。到期不代表决定错误，仍需重新核对。",
};
export function Basis({ decision, gap }: { decision: Decision; gap: boolean }) {
  return <section data-watch-basis>
    <h3>{gap ? "报告建议 · 尚未验证" : "当时采纳的结论"}</h3>
    <p>{decision.text}</p>
    <p className="research-note">{scopeOf(decision)} · 核对于 {localTime(decision.checkedAt)}</p>
    {decision.reason && <p>{gap ? "原问题" : "当时理由"}：{decision.reason}</p>}
    {decision.condition && <p>适用条件：{decision.condition}</p>}
    {decision.reviewAt !== null && <p className="research-note">原决定复验时间：{localTime(decision.reviewAt)}</p>}
    {decision.state !== "current" && <p className="research-caution">{stateLabels[decision.state]}</p>}
    {decision.state !== "missing" && (decision.quotes.length ?
      <details data-watch-basis-quotes>
        <summary>当时原话 · {decision.quotes.length} 处</summary>
        {decision.quotes.map((quote, index) => <blockquote key={index}>{quote}</blockquote>)}
      </details> : <p className="research-note">没有可定位的原话。建议不是已证结论。</p>)}
  </section>;
}

const outcomes = {
  baseline: "首次建立基线", unchanged: "无相关变化", met: "条件满足", unmet: "条件未满足",
  unknown: "无法判断", interrupted: "检查中断",
};
export function outcomeOf(check: WatchCheck | null) {
  if (!check) return "尚未检查";
  if (check.status === "running") return "检查中";
  if (check.status === "interrupted") return outcomes.interrupted;
  if (check.missing) return "本地快照缺失";
  return check.outcome ? outcomes[check.outcome] : "无法判断";
}
