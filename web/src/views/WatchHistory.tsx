import { useMoney } from "../client/money";
import { localTime } from "./workbenchFormat";
import { Button } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import { watchApi, type Location, type WatchCheck, type WatchDetail } from "../client/watch";
import { adviser, Basis, condition, outcomeOf, scheduleNote, scopeOf } from "./WatchLabels";

const reasons: Record<string, string> = {
  invalid_source: "原文不完整或不可用", ambiguous_candidate: "引文建议有歧义，不能据此判定",
  qualified_source: "原文带有限定、更正或不确定说明", ambiguous_source: "原文有歧义，请核对数值与单位",
  no_scoped_observation: "找不到与主体、范围、指标和单位对应的完整原句", quote_mismatch: "建议的引文与原句不符",
  url_unavailable: "本次无法读取指定网页。此前的合法快照仍可从历史核对。", truncated: "正文被截断",
  suggestion_unavailable: "未能获得引文建议", suggestion_invalid: "引文建议无效",
  billing_unconfirmed: "费用尚未核清", check_blocked: "检查中断，请核对资料权限和当前模型设置",
  web_timeout: "网页读取超时，请稍后重试", web_redirect_blocked: "网页发生跳转，请核对并授权最终地址",
  watch_http_error: "网页未返回正常响应，请检查公开访问权限和链接",
  watch_document_unsafe: "网页正文触发安全扫描，未建立基线",
  watch_document_incomplete: "未取到完整网页正文，请核对链接和网页大小",
  research_evidence_blocked: "网页包含受限内容或未通过安全检查",
  rule_changed: "检查期间规则已修改", cancelled: "检查期间已取消关注", interrupted: "未取得完整结果",
};

function observation(check: WatchCheck) {
  if (check.missing) return "本地冻结快照无法回读，不能用当前网页补作原话。";
  if (check.status === "running") return "正在核对获准的来源。";
  const result = check.assessment;
  if (result && result.status !== "unknown" && result.value !== null) {
    const bound = result.quote?.includes(" is under ") ? " < " : typeof result.value === "string" ? " ≥ " : " ";
    return check.rule.metric + bound + result.value + " " + check.rule.unit + " · " +
      (result.status === "met" ? "满足" : "不满足") + "该次条件";
  }
  return reasons[check.reason ?? ""] ?? reasons[result?.reason ?? ""] ??
    (check.status === "interrupted" ? "上次检查中断，没有确认结果。" :
      check.coverage ? "现有证据不足以判断。" : "本次未取得可核对的网页，历史原话仍按各次快照显示。");
}

function Locate({ watchId, check, onDenied }: { watchId: string; check: WatchCheck; onDenied: () => void }) {
  const [quote, setQuote] = useState<Location>();
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => request.current?.abort(), []);
  const read = async () => {
    if (quote) return setQuote(undefined);
    if (request.current) return;
    request.current = new AbortController();
    const { signal } = request.current;
    setPending(true);
    try {
      const { data } = await watchApi.locate(watchId, check.checkId, signal);
      if (signal.aborted) return;
      if (!data.ok || data.versionId !== check.versionId || data.quote !== check.assessment?.quote || data.startByte !== check.assessment.startByte ||
        data.endByte !== check.assessment.endByte) return onDenied();
      setQuote(data);
    } catch {
      if (!signal.aborted) onDenied();
    } finally {
      request.current = undefined;
      if (!signal.aborted) setPending(false);
    }
  };
  return <div>
    <Button hierarchy="tertiary" type="button" data-action="watch-locate" disabled={pending}
      aria-expanded={Boolean(quote)} onClick={() => void read()}>
      {pending ? "核对中…" : quote ? "收起原文" : "定位原文"}
    </Button>
    {quote && <blockquote data-watch-quote>
      <p>{quote.quote}</p>
      <p className="research-note">冻结于 {localTime(quote.capturedAt)} · {quote.coverage === "truncated" ? "截断" : "已提取正文"}
        {" · UTF-8 字节 [" + quote.startByte + ", " + quote.endByte + ")"}</p>
    </blockquote>}
  </div>;
}

function RecordBody({ check, watchId, onDenied }: { check: WatchCheck; watchId: string; onDenied: () => void }) {
  const mu = useMoney().format;
  const cost = check.cost;
  return <div className="watch-record">
    <p>{observation(check)}</p>
    <p className="research-note">规则 {check.ruleVersion} · {scopeOf(check.rule)} · {condition(check.rule)}</p>
    <p className="research-note">{check.trigger === "manual" ? "主动复查" : "按计划检查"} · 开始 {localTime(check.startedAt)}
      {check.finishedAt !== null ? " · 结束 " + localTime(check.finishedAt) : ""}</p>
    {check.status !== "running" && <p className="research-note">
      {check.changed ? "已记录变化" : "未记录新变化"} · {check.notified ? "已生成复查待办" : "未新增待办"}
      {check.delivered && " · 提醒已触发"}
      {check.coverage && !check.missing && " · " + (check.coverage === "truncated" ? "仅有截断正文" : "已提取正文")}</p>}
    {!check.missing && check.versionId && <p className="research-note">
      本次版本 {check.versionId}{check.previousVersionId && <><br />上次版本 {check.previousVersionId}</>}</p>}
    {!check.missing && check.assessment?.quote &&
      <Locate watchId={watchId} check={check} onDenied={onDenied} />}
    <p className="research-note" data-watch-cost>模型 {cost.requests} 次 · 结算 {mu(cost.settledMu)}
      {cost.heldMu > 0 && " · 预留 " + mu(cost.heldMu)}
      {cost.conservativeMu > 0 && " · 保守计费 " + mu(cost.conservativeMu)}
      {cost.unresolved > 0 && " · 待核清 " + cost.unresolved + " 笔"}</p>
  </div>;
}

function Comparison({ label, check }: { label: string; check: WatchCheck }) {
  return <section>
    <p className="research-note">{label} · 第 {check.seq} 次 · 规则 {check.ruleVersion}</p>
    <p>{observation(check)}</p>
    {!check.missing && check.assessment?.quote && <blockquote>{check.assessment.quote}</blockquote>}
    <p className="research-note">{condition(check.rule)} · {localTime(check.startedAt)}</p>
  </section>;
}

function decisionImpact(first: WatchCheck | null, latest: WatchCheck) {
  if (!first || first.checkId === latest.checkId || latest.status !== "finished" || latest.missing) return;
  const a = first.assessment, b = latest.assessment;
  if (!b || b.status === "unknown") return "本次证据不足，保留先前判断。请核对原文中的版本、适用范围和例外。";
  if (!a || a.status === "unknown" || first.missing) return;
  if (condition(first.rule) !== condition(latest.rule) || scopeOf(first.rule) !== scopeOf(latest.rule)) {
    return "比较条件已修改。请分别按当时的规则核对，不能仅据结果变化判断来源有变。";
  }
  if (a.status !== b.status) return b.status === "met"
    ? "从未满足变为满足。请按原决策中的环境复验，再决定是否调整。"
    : "原条件已不再满足。请复查依赖这项条件的决定，核对是否需要保留旧版本。";
  if (a.value !== b.value) return "记录值有变化，阈值判断保持不变。请核对原方案是否仍满足运行前提。";
  return "两次可核对的记录值及判断一致。";
}

export function WatchHistory({ watch, history, onDenied }: {
  watch: WatchDetail; history: WatchCheck[]; onDenied: () => void;
}) {
  const mu = useMoney().format;
  const { latest, first, lastKnown, decision, origin } = watch;
  const gap = origin.kind === "research";
  const basis = latest && (latest.missing || latest.status !== "finished" || latest.outcome === "unknown") ? lastKnown : first;
  const impact = latest && decisionImpact(basis, latest);
  return <>
    <Basis decision={decision} gap={gap} />
    <section className="watch-section" data-watch-source>
      <h3>{watch.active ? "获准范围" : "原获准范围"}</h3>
      <p className="research-note">关注编号 {watch.watchId.slice(-8)}</p>
      <p dir="ltr">{watch.url}</p>
      <p>{watch.active ? <>每 {watch.intervalMinutes} 分钟检查一次，{scheduleNote}</> :
        <>原检查间隔：{watch.intervalMinutes} 分钟（已停止）</>}</p>
      <p className="research-note">{!watch.active && "原方式："}{adviser(mu, watch.quoteTarget)}</p>
      {watch.reviewAt !== null && <p className="research-note">{!watch.active && "原"}约定复验时间：{localTime(watch.reviewAt)}</p>}
      <p className="research-note">{gap ? "所选待复验项仅是研究建议，不代表项目已通过实测。" :
        "复查只读。若需修订知识，仍须根据合法原来源逐条核对并审批。"}</p>
    </section>
    {latest && <section className="watch-section" data-watch-comparison>
      <h3>当时与最近一次</h3>
      {impact && <p className="research-note">{impact}</p>}
      <div className="watch-comparison">
        {basis && basis.checkId !== latest.checkId &&
          <Comparison label={basis === first ? "最早记录" : "此前可核对的记录"} check={basis} />}
        <Comparison label="最近检查" check={latest} />
      </div>
    </section>}
    {history.length > 0 && <section className="watch-section" data-watch-history>
      <h3>检查历史</h3>
      <p className="research-note">每条按当时的条件和证据核对。时间均按本地时区显示。</p>
      {history.map(check => <details key={check.checkId} data-watch-seq={check.seq}>
        <summary>第 {check.seq} 次 · {outcomeOf(check)} · {localTime(check.startedAt)}
          {check.delivered ? " · 已触发提醒" : check.notified ? " · 已生成待办" : ""}</summary>
        <RecordBody check={check} watchId={watch.watchId} onDenied={onDenied} />
      </details>)}
    </section>}
  </>;
}
