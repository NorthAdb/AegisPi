import { Button } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import { researchApi, type LocatedQuote, type Report, type TaskRef } from "../client/research";

const origins = {
  external_claim: "外部声明", personal_judgment: "个人判断", project_verified: "项目实测记录", unclassified: "未分类",
};
const support = { supported: "有依据", unknown: "依据不足", needs_review: "需核查", refuted: "存在反证" };
const relations = {
  supports: "相互支持", repeats: "重复陈述", contradicts: "同一范围说法相反",
  different_scope: "适用范围不同", unrelated: "主题不同", unclear: "关系待核实",
};
const caveats: Record<string, string> = {
  qualifier_needs_review: "请连同更正或限制核对", provenance_missing: "出处待核实",
  incomplete_record: "实测或决定记录不完整", record_origin_unverified: "无法确认原始记录",
  result_not_confirmed: "记录不足以证明已执行测试并取得所述结果",
  record_time_invalid: "实测时间无效或晚于核查时间",
  review_due: "已到复查时间", non_statement: "无法独立核对", compound_claim: "需分条核对",
};
const sources = { item: "归档", wiki: "Wiki", web: "网页" };
const coverage = { complete: "完整获准输入", extracted: "已提取正文", truncated: "已截断", unknown: "覆盖不明" };
const fields = [
  ["project", "项目"], ["environment", "环境"], ["commit", "提交"], ["inputSha256", "输入指纹"],
  ["command", "记录中的命令"], ["time", "时间"], ["exitCode", "退出码"], ["resultSha256", "结果指纹"],
] as const;

function OriginalQuote({ task, claimId, index, onDenied }: {
  task: TaskRef; claimId: string; index: number; onDenied: () => void;
}) {
  const [result, setResult] = useState<LocatedQuote>();
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const locate = async () => {
    if (result) return setResult(undefined);
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    const { signal } = controller;
    setPending(true);
    setIssue(false);
    try {
      const { data } = await researchApi.locate(task, claimId, index, signal);
      if (signal.aborted) return;
      if (!data.ok) return onDenied();
      setResult(data);
    } catch {
      if (!signal.aborted) setIssue(true);
    } finally {
      if (!signal.aborted) setPending(false);
    }
  };
  return <div>
    <Button hierarchy="tertiary" type="button" data-action="research-locate" disabled={pending}
      aria-expanded={Boolean(result)} onClick={() => void locate()}>
      {pending ? "核对原文…" : result ? "收起原文" : "定位原文"} {index + 1}
    </Button>
    {issue && <p className="research-caution" role="alert">连接中断，尚未取得原文，请重试。</p>}
    {result && <blockquote data-research-quote>
      <p>{result.quote}</p>
      <details>
        <summary>来源与位置</summary>
        <p className="research-note">来源 {result.anchor.sourceId} · 版本 {result.anchor.versionId}</p>
        <p className="research-note">冻结快照 · UTF-8 字节 [{result.anchor.startByte}, {result.anchor.endByte})</p>
        <p className="research-note">SHA-256 · {result.anchor.contentSha256}</p>
      </details>
    </blockquote>}
  </div>;
}

export function ResearchReport({ report, task, onDenied, onWatch }: {
  report: Report; task: TaskRef; onDenied: () => void; onWatch?: (gapIndex: number) => void;
}) {
  const { checked, unchecked, claims, differences, gaps, nextChecks } = report;
  const order = new Map(claims.map((claim, index) => [claim.claimId, index + 1]));
  return <section data-research-report className="research-report">
    <h2>只读报告</h2>
    {gaps.length > 0 && <ul className="research-caution">{gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
    {!claims.length && <p>暂无可定位的结论。缺少证据不代表已证伪。</p>}
    {claims.map((claim, index) => {
      const scope = claim.appliesTo;
      const conditions = [scope.version, scope.platform, scope.environment, scope.condition, scope.quantity]
        .filter((value) => value && value !== claim.text);
      return <section key={claim.claimId} className="research-claim" data-research-claim>
        <div className="research-actions">
          <span className="research-tag">{index + 1} · {origins[claim.origin] ?? "未分类"}</span>
          <span className={claim.assessment.support === "supported" ? "research-note" : "research-warning"}>
            {support[claim.assessment.support] ?? "依据待核实"}
          </span>
          {claim.origin === "project_verified" && scope.project &&
            <span className="research-note">项目 {scope.project}</span>}
          {conditions.length > 0 && <span className="research-note">{conditions.join(" · ")}</span>}
        </div>
        <p>{claim.text}</p>
        {claim.gaps.length > 0 && <p className="research-warning">{claim.gaps.map((gap) => caveats[gap] ?? "缺少可核对的依据").join(" · ")}</p>}
        {claim.origin === "project_verified" && (
          <details>
            <summary>核对项目记录 · 非本次执行</summary>
            <dl className="research-summary">{fields.map(([field, label]) => (
              <div key={field}><dt>{label}</dt><dd>{scope[field] ?? "未记录"}</dd></div>
            ))}</dl>
          </details>
        )}
        {claim.anchors.length === 0 && <p className="research-warning">缺少可定位的原文。</p>}
        {claim.anchors.map((anchor, i) => <OriginalQuote key={anchor.versionId + ":" + i}
          task={task} claimId={claim.claimId} index={i} onDenied={onDenied} />)}
      </section>;
    })}
    {differences.length > 0 && <section>
      <h3>差异与反证</h3>
      <ul>{differences.map(({ left, right, relation }, i) =>
        <li key={i}>第 {order.get(left)} 条与第 {order.get(right)} 条：{relations[relation] ?? "待核实"}</li>)}</ul>
    </section>}
    {nextChecks.length > 0 && <section>
      <h3>建议复验 · 尚未执行</h3>
      <ul>{nextChecks.map((value, index) => <li key={value}>
        <span>{value}</span>
        {gaps.length > 0 && onWatch && <Button hierarchy="tertiary" type="button" className="btn-framed"
          data-watch-gap={index} aria-label={"关注第 " + (index + 1) + " 项待复验建议"}
          onClick={() => onWatch(index)}>关注此项</Button>}
      </li>)}</ul>
    </section>}
    <details data-research-coverage>
      <summary>来源范围 · 已查 {checked.length}，未查或未查全 {unchecked.length}</summary>
      <ul>{checked.map((row, i) => <li key={i}>{sources[row.kind]} · {row.id}
        <span className="research-note">　{coverage[row.coverage]} · 版本 {row.versionId}</span></li>)}</ul>
      {unchecked.length > 0 && <ul className="research-warning">{unchecked.map((value) =>
        <li key={value}>未查或未查全 · {value}</li>)}</ul>}
    </details>
  </section>;
}
