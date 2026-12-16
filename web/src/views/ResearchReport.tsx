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
  scope_incomplete: "仅供定位，请核对完整段落和例外条件",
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

export function ResearchReport({ question, report, task, onDenied, onWatch }: {
  question: string; report: Report; task: TaskRef; onDenied: () => void; onWatch?: (gapIndex: number) => void;
}) {
  const { checked, unchecked, claims, differences, gaps, nextChecks } = report;
  const order = new Map(claims.map((claim, index) => [claim.claimId, index + 1]));
  const label = (claim: Report["claims"][number]) => claim.gaps.includes("scope_incomplete") ? "长文检索线索 · 未核对全文限制" : claim.origin === "external_claim" &&
    checked.some(row => row.kind === "item" && row.coverage === "complete" && row.versionId === claim.anchors[0]?.versionId)
    ? "手动粘贴 · 未作项目验证" : origins[claim.origin];
  const uses = new Map<string, number[]>();
  claims.forEach((claim, i) => claim.quotes?.slice(1).forEach(quote => {
    const ids = uses.get(quote) ?? [];
    if (!ids.includes(i)) ids.push(i);
    uses.set(quote, ids);
  }));
  const shared = [...uses].filter(([quote, ids]) => ids.length > 1 && !/\b(?:the|a|of|at|for|or|and|to)$/iu.test(quote)
    && !/sign up|sponsor|advertis|read the docs|推广|赞助/iu.test(quote));
  const common = new Set(shared.map(([quote]) => quote));
  const verified = claims.filter(c => c.origin === "project_verified" && c.assessment.support === "supported" && !c.gaps.length);
  const answer = report.answer;
  const primary = claims.map(c => c.quotes?.length > 1 ? c.quotes[0]! : c.text);
  const comparison = /比较|对比|顺序|选型|先后|权衡/u.test(question);
  const sourceRows = new Map<string, number[]>();
  for (const [i, claim] of claims.entries()) {
    const version = claim.anchors[0]?.versionId;
    if (!version) continue;
    const rows = sourceRows.get(version) ?? [];
    rows.push(i);
    sourceRows.set(version, rows);
  }
  const complete = (i: number) => !!primary[i] && primary[i]!.length >= 14 && /[。.!！]$/u.test(primary[i]!) &&
    !/sponsor|contributing|advertis|sign up|read the docs|备忘录[。.]?$/iu.test(primary[i]!);
  const capabilities = answer?.capabilities.filter(id => complete(order.get(id)! - 1)) ?? [];
  const platforms = new Set(question.match(/\b(?:windows|linux|macos|android|ios)\b/giu) ?? []);
  const relevantPlatform = primary.findIndex(text => [...platforms].some(p => text.toLowerCase().includes(p.toLowerCase())));
  const trial = /试跑|试用|是否值得|是否适合|选型/u.test(question);
  const citationNote = (i: number) => claims[i]!.gaps.includes("qualifier_needs_review") ?
    "涉及限制或更正，须连同下方依据核对" : support[claims[i]!.assessment.support];
  const pending = nextChecks.filter(check => check.startsWith("待复验：")).map(check => check.slice(4));

  const reference = (i: number) => <button key={i} type="button" className="text-accent"
    onClick={() => document.getElementById("evidence-" + i)?.focus()}>[{i + 1}]</button>;
  return <section data-research-report className="research-report">
    <h2>只读报告</h2>
    <section className="research-claim" data-report-summary>
      <h3>结论摘要</h3>
      <p>{pending.length ? "以下范围仍缺少对应的项目实测依据：" + pending.join("、") + "。" :
        verified.length ? "有项目记录可核对，结论仅适用于记录中的版本与环境。" :
        "现有依据不足以确认项目已验证，相关判断仍需复验。"}本次未执行项目命令。</p>
      {comparison && sourceRows.size > 1 && <section>
        <h4>按来源对照</h4>
        {capabilities.length < 2 && <p>建议验证顺序　先核对各来源的运行条件，再用相同输入逐项验证能力。证据不足时暂不排序。</p>}
        {[...sourceRows.values()].map((rows, index) => {
          const eligible = rows.filter(complete);
          const requirement = eligible.find(i => /requires?|under \d|dependencies|runtime|依赖|需要|限制|环境|不支持/iu.test(primary[i]!));
          const main = eligible.find(i => answer?.capabilities.includes(claims[i]!.claimId)) ??
            eligible.find(i => i !== requirement && /framework|validation|format|linter|支持|用于|能力/iu.test(primary[i]!)) ?? eligible[0];
          return <div key={index}><strong>来源 {index + 1}</strong>
            {main === undefined ? <p>未找到可独立引用的完整陈述。</p> : <p>能力依据　{label(claims[main]!)} · {primary[main]} {reference(main)}</p>}
            {requirement === undefined ? <p>运行条件待核对。</p> :
              requirement !== main && <p>前提与限制　{primary[requirement]} {reference(requirement)}</p>}
          </div>;
        })}
      </section>}
      {!answer && trial && gaps.length > 0 && <p>选型建议：暂缓正式采用。
        {relevantPlatform < 0 ? "先补齐目标环境的兼容性说明，再决定是否试跑。" :
          <>先核对 {Array.from(platforms).join("、")} 的适用条件 {reference(relevantPlatform)}，
            满足条件后再安排隔离试跑，记录成功标准与结果。</>}</p>}
      {answer ? <>
        <p><strong>{answer.verdict === "trial" ? "建议先做隔离试跑" : "建议暂缓采用，先核对限制"}</strong>{" "}
          {[...answer.capabilities, ...answer.limitations].map(id => reference(order.get(id)! - 1))}</p>
        {capabilities.length > 1 && comparison && <p>建议验证顺序　{capabilities.map((id,i) => {
          const k = order.get(id)! - 1;
          return <span key={id}>{i ? " → " : ""}{primary[k]} {reference(k)}</span>;
        })}。逐项核对依赖和限制，前一项通过最小样例后再试下一项。</p>}
        {([["能力依据", capabilities], ["限制与缺口", answer.limitations]] as const).map(([title, ids]) =>
          <div key={title}><strong>{title}</strong>
            {!ids.length && <p>还缺少可核对的资料。</p>}
            {ids.map(id => {
              const i = order.get(id)! - 1;
              return <p key={id}>{label(claims[i]!)} · {primary[i]} {reference(i)}</p>;
            })}
          </div>)}
        {answer.lines?.filter(line => /^(需核对|建议)/u.test(line.text)).map(({text, claimId}, index) => <p key={index}>{text} {reference(order.get(claimId)! - 1)}</p>)}
        {!answer.lines?.some(line => /^(需核对|建议)/u.test(line.text)) && <p>下一步 · {relevantPlatform >= 0 && <>先核对 {primary[relevantPlatform]} {reference(relevantPlatform)}。</>}{({ compatibility: "将目标系统和运行时版本逐项对照原文的兼容条件，记录不符合项。",
          installation: "在隔离目录按文档核对依赖和安装步骤，记录版本和首个失败步骤。",
          cost: "用同一小任务记录实际用量与耗时，对比现有方案。",
          reproduction: "选一条关键能力，用最小样例对照预期输出并保存结果。" })[answer.next]}</p>}
      </> : primary.flatMap((text, i) => comparison && !complete(i) || common.has(text) || !claims[i]?.anchors.length || /备忘录[。.]?$/u.test(text)
        ? [] : [<p key={i}>{label(claims[i]!)} · {citationNote(i)}　{text} {reference(i)}</p>]).slice(0, 3)}
      {shared.length > 0 && <details open={shared.length <= 4}><summary>共同前提与限制（{shared.length}）</summary>
        {shared.map(([quote, ids], j) => <p key={quote}>{j + 1}. {quote} {ids.slice(0, 3).map(reference)}</p>)}</details>}
    </section>
    {gaps.length > 0 && <ul className="research-caution">{gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
    {!claims.length && <p>暂无可定位的结论。缺少证据不代表已证伪。</p>}
    {claims.map((claim, index) => {
      if (/备忘录[。.]?$/u.test(primary[index]!)) return null;
      const scope = claim.appliesTo;
      const conditions = [scope.version, scope.platform, scope.environment, scope.condition === claim.text ? null : scope.condition, scope.quantity]
        .filter((value) => value && value !== claim.text);
      return <section id={"evidence-" + index} tabIndex={-1} key={claim.claimId} className="research-claim" data-research-claim>
        <div className="research-actions">
          <span className="research-tag">{index + 1} · {label(claim) ?? "未分类"}</span>
          <span className={claim.assessment.support === "supported" ? "research-note" : "research-warning"}>
            {support[claim.assessment.support] ?? "依据待核实"}
          </span>
          {claim.origin === "project_verified" && scope.project &&
            <span className="research-note">项目 {scope.project}</span>}
          {conditions.length > 0 && <span className="research-note">{conditions.join(" · ")}</span>}
        </div>
        {!common.has(primary[index]!) && <p>{primary[index]}</p>}
        {claim.quotes?.some(q => common.has(q)) && <p className="research-warning">
          同时适用上方共同限制 {shared.flatMap(([q], j) => claim.quotes.includes(q) ? [j + 1] : []).join("、")}
        </p>}
        {(claim.quotes?.length ?? 0) > 5
          ? <details><summary>展开上下文与限定条件</summary>{claim.quotes.slice(1).filter(q => !common.has(q)).map((q, i) => <p key={i}>{q}</p>)}</details>
          : claim.quotes?.slice(1).map((q, i) => common.has(q) ? null : <p key={i}>{q}</p>)}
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
    {differences.some(d => d.relation !== "unclear") && <section>
      <h3>差异与反证</h3>
      <ul>{differences.filter(d => d.relation !== "unclear").map(({ left, right, relation }, i) =>
        <li key={i}>{relations[relation] ?? "请核对范围"}　{primary[(order.get(left) ?? 1)-1]} [{order.get(left)}] 与 {primary[(order.get(right) ?? 1)-1]} [{order.get(right)}]</li>)}</ul>
    </section>}
    {nextChecks.length > 0 && <section>
      <h3>建议复验 · 尚未执行</h3>
      <ul>{nextChecks.map((value, index) => <li key={value}>
        <span>{value.startsWith("请在目标项目") && claims.length ?
          <>请按{pending.length ? "「" + pending.join("」「") + "」" : "本次问题中的版本与平台"}分别复验，记录项目提交、输入指纹、命令、时间、退出码和结果。
            {primary.map((text, i) => ({text, i})).filter(({text}) => /windows|linux|macos|node\b|要求|最低|版本/iu.test(text ?? ""))
              .slice(0, 3).map(({text, i}) => <span className="block" key={i}>{/要求|最低|版本|node\b/iu.test(text!) ? "核对实际安装版本与要求" : "核对平台兼容性"} {reference(i)}</span>)}
          </> : value}</span>
        {gaps.length > 0 && onWatch && !report.watchable?.[index] &&
          <p className="research-note">这项建议缺少唯一可核对的对象和范围。请在新委托中指定一个产品、版本和平台。</p>}
        {gaps.length > 0 && onWatch && report.watchable?.[index] && <Button hierarchy="tertiary" type="button" className="btn-framed"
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
