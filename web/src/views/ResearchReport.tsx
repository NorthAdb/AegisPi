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
    {result && !result.quote.trim() && <p role="status">该位置没有可读正文，请核对来源与位置。</p>}
    {result && <blockquote data-research-quote>
      {result.quote.trim() && <p>{result.quote}</p>}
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
  const replacement = /替代|替换|取代|互换|replace|substitut|interchangeable/iu.test(question);
  const comparison = replacement || /比较|对比|顺序|选型|先后|权衡|互补|compare|alternative/iu.test(question);
  const quantities = comparison && /样本|页数|次数|等待时间|耗时|延迟|吞吐|时长|latency|throughput|sample size/iu.test(question);
  const inScope = new Set(report.comparisonClaims);
  const relevant = (i: number) => !comparison || !report.comparisonClaims || inScope.has(claims[i]!.claimId);
  const platforms = new Set(question.match(/\b(?:windows|linux|macos|android|ios)\b/giu) ?? []);
  const sourceRows = new Map<string, number[]>();
  for (const [i, claim] of claims.entries()) {
    const version = claim.anchors[0]?.versionId;
    if (!version || !relevant(i)) continue;
    const rows = sourceRows.get(version) ?? [];
    rows.push(i);
    sourceRows.set(version, rows);
  }
  const complete = (i: number) => !!primary[i] && primary[i]!.length >= 14 && /[。.!！]$/u.test(primary[i]!) &&
    !/sponsor|contributing|advertis|sign up|read the docs|备忘录[。.]?$/iu.test(primary[i]!);
  const limits = (i: number) => claims[i]!.origin === "personal_judgment" ||
    claims[i]!.appliesTo.polarity === "no" || claims[i]!.assessment.support === "refuted" ||
    (claims[i]!.assessment.support === "needs_review" && !claims[i]!.gaps.includes("scope_incomplete")) ||
    claims[i]!.gaps.some(g => g !== "scope_incomplete") ||
    /requires?|minimum|>=|under \d|dependencies|runtime|依赖|需要|最低|限制|环境|不能|无法|不支持|不兼容|\b(?:not|unsupported|never|cannot)\b/iu.test(primary[i]!);
  const capabilities = answer?.capabilities.filter(id => {
    const index = order.get(id)! - 1;
    return relevant(index) && complete(index) && !limits(index);
  }) ?? [];
  const conflicts = differences.filter(d => d.relation === "contradicts" &&
    relevant(order.get(d.left)! - 1) && relevant(order.get(d.right)! - 1));
  const conflictIds = new Set(conflicts.flatMap(d => [d.left, d.right]));
  const evidence = [...sourceRows.values()].map(rows => {
    const eligible = rows.filter(complete);
    const main = eligible.find(i => capabilities.includes(claims[i]!.claimId) && !conflictIds.has(claims[i]!.claimId)) ??
      eligible.find(i => !limits(i) && !conflictIds.has(claims[i]!.claimId));
    const constraint = eligible.find(i => answer?.limitations.includes(claims[i]!.claimId)) ?? eligible.find(limits);
    // Present quoted measurements even when qualified. They never enter
    // the capability set or justify a trial/replacement verdict.
    const figures = quantities ? eligible.filter(i =>
      /\d\s*(?:毫秒|秒|分钟|次|页|条|个样本|ms\b|seconds?\b|requests?\b)/iu.test(primary[i]!)
    ).slice(0, 3) : [];
    return { main, constraint, figures };
  });
  // Compare like-for-like platform statements only. Never turn project
  // records, document leads, or a missing assertion into a denial.
  const byPlatform = new Map<string, { yes: number[]; no: number[] }>();
  claims.forEach((claim, i) => {
    const { polarity, platform, version, condition } = claim.appliesTo;
    if (!relevant(i) || conflictIds.has(claim.claimId) || !platform || !version || !claim.subject || condition || claim.gaps.length ||
        platforms.size && ![...platforms].some(p => p.toLowerCase() === String(platform).toLowerCase()) ||
        claim.origin !== "external_claim" || claim.assessment.support !== "supported" ||
        (polarity !== "yes" && polarity !== "no")) return;
    const key = String(platform);
    const group = byPlatform.get(key) ?? { yes: [] as number[], no: [] as number[] };
    if (!group[polarity].some(index => claims[index]!.subject === claim.subject &&
        claims[index]!.appliesTo.version === version)) group[polarity].push(i);
    byPlatform.set(key, group);
  });
  const dimensions = [...byPlatform].filter(([, group]) =>
    new Set([...group.yes, ...group.no].map(i => claims[i]!.subject)).size > 1);
  const platformMismatch = dimensions.find(([, group]) => group.yes.length && group.no.length)?.[1];
  const important = new Set([...conflictIds, ...(answer?.capabilities ?? []), ...(answer?.limitations ?? [])]);
  const secondary = (i: number) => claims.length > 12 && i >= 6 && !important.has(claims[i]!.claimId) &&
    claims[i]!.origin !== "project_verified" && claims[i]!.origin !== "personal_judgment";
  const relevantPlatform = primary.findIndex((text, i) => relevant(i) && [...platforms].some(p => text.toLowerCase().includes(p.toLowerCase())));
  const trial = /试跑|试用|是否值得|是否适合|选型/u.test(question);
  const citationNote = (i: number) => claims[i]!.gaps.includes("qualifier_needs_review") ?
    "涉及限制或更正，须连同下方依据核对" : support[claims[i]!.assessment.support];
  const pending = nextChecks.filter(check => check.startsWith("待复验：")).map(check => check.slice(4));

  const reference = (i: number) => <button key={i} type="button" className="text-accent"
    onClick={event => {
      const target = event.currentTarget.closest("[data-research-report]")?.querySelector<HTMLElement>("#evidence-" + i);
      const group = target?.closest("details");
      if (group) group.open = true;
      target?.focus();
    }}>[{i + 1}]</button>;
  function card(index: number) {
    const claim = claims[index]!;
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
      <p>{primary[index]?.trim() || claim.text.trim() || "该条引文暂无可读正文，请定位原文核对。"}</p>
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
      <div className="flex flex-wrap gap-2">{claim.anchors.map((anchor, i) => <OriginalQuote key={anchor.versionId + ":" + i}
        task={task} claimId={claim.claimId} index={i} onDenied={onDenied} />)}</div>
    </section>;
  }
  return <section data-research-report className="research-report">
    <h2>只读报告</h2>
    <section className="research-claim" data-report-summary>
      <h3>结论摘要</h3>
      <p>{pending.length ? "以下范围仍缺少对应的项目实测依据：" + pending.join("、") + "。" :
        verified.length ? "有项目记录可核对，结论仅适用于记录中的版本与环境。" :
        "现有依据不足以确认项目已验证，相关判断仍需复验。"}本次未执行项目命令。</p>
      {conflicts.length > 0 && <p className="research-warning">同一范围内有相反证据，先核对冲突双方的原文和时间。
        {[...conflictIds].slice(0, 6).map(id => reference(order.get(id)! - 1))}</p>}
      {comparison && dimensions.map(([platform, group]) => <p key={platform}>
        <strong>{platform} 平台声明</strong>　{(["yes", "no"] as const).map(direction =>
          group[direction].length > 0 && <span key={direction}>{direction === "yes" ? "明确支持" : "明确不支持"}
            {group[direction].map(i => <span key={i}> {claims[i]!.subject} {claims[i]!.appliesTo.version} {reference(i)}</span>)}。
          </span>)}
        {group.yes.length && group.no.length ? "若必须支持该平台，不能直接互换。" : "平台声明相同，仍需比较功能和运行条件。"}
      </p>)}
      {replacement && <p data-replacement><strong>替代判断</strong>　{conflicts.length
        ? "存在尚未解决的冲突，暂缓替换。"
        : platformMismatch
          ? "存在明确的平台差异，先排除不满足目标环境的版本。"
        : unchecked.length || evidence.filter(row => row.main !== undefined).length < 2
          ? "可对照的完整依据不足，无法确认可以相互替代。"
          : "分别列出能力仍不足以证明等价。先以同一输入核对输出、失败处理和运行条件，再决定能否替换。"}
        {!conflicts.length && platformMismatch && [...platformMismatch.yes, ...platformMismatch.no].map(reference)}</p>}
      {comparison && sourceRows.size > 1 && <section>
        <h4>按来源对照</h4>
        {evidence.map(({ main, constraint, figures }, index) =>
          <div key={index}><strong>来源 {index + 1}</strong>
            {figures.map(i => <p key={i} data-quoted-measurement>
              {label(claims[i]!)} · {primary[i]} {reference(i)}
              <small> · {citationNote(i)}</small>
              {claims[i]!.quotes.slice(1).map((q, n) => <span key={n}>　附带条件或更正　{q} </span>)}
            </p>)}
            {figures.length ? null : main === undefined ? <p>缺少可单独核对的能力说明。</p> :
              <p>能力线索　{label(claims[main]!)} · {primary[main]} {reference(main)}</p>}
            {constraint === undefined ? (figures.length ? null : <p>运行条件待核对。</p>) :
              figures.includes(constraint) || figures.some(i => claims[i]!.quotes.slice(1).includes(primary[constraint]!)) ? null :
              <p>前提与限制　{primary[constraint]} {reference(constraint)}
                {claims[constraint]!.gaps.length > 0 && <small> · {citationNote(constraint)}</small>}</p>}
          </div>)}
      </section>}
      {!answer && trial && gaps.length > 0 && <p>选型建议：暂缓正式采用。
        {relevantPlatform < 0 ? "先补齐目标环境的兼容性说明，再决定是否试跑。" :
          <>先核对 {Array.from(platforms).join("、")} 的适用条件 {reference(relevantPlatform)}，
            满足条件后再安排隔离试跑，记录成功标准与结果。</>}</p>}
      {answer && !(sourceRows.size > 1 && !trial && !replacement && evidence.every(row => row.figures.length)) ? <>
        <p><strong>{answer.verdict === "trial" && !conflicts.length && !platformMismatch && capabilities.length ? "建议先做隔离试跑" : "建议暂缓采用，先核对限制"}</strong>{" "}
          {[...capabilities, ...answer.limitations].map(id => order.get(id)! - 1).filter(relevant).map(reference)}</p>
        {capabilities.length > 1 && comparison && !conflicts.length && <p>建议验证顺序　{capabilities.map(id =>
          reference(order.get(id)! - 1))}。先核对依赖，再用相同样例逐项比对。</p>}
        {([["能力依据", capabilities], ["限制与缺口", answer.limitations]] as const).map(([title, ids]) =>
          <div key={title}>{(!comparison || sourceRows.size < 2) && <strong>{title}</strong>}
            {!ids.length && !comparison && <p>还缺少可核对的资料。</p>}
            {ids.filter(id => relevant(order.get(id)! - 1) && (!comparison || sourceRows.size < 2 || !evidence.some(row =>
              [row.main, row.constraint].includes(order.get(id)! - 1)))).map(id => {
              const i = order.get(id)! - 1;
              return <p key={id}>{label(claims[i]!)} · {primary[i]} {reference(i)}</p>;
            })}
          </div>)}
        {answer.lines?.filter(line => relevant(order.get(line.claimId)! - 1) && /^(需核对|建议)/u.test(line.text)).map(({text, claimId}, index) => <p key={index}>{text} {reference(order.get(claimId)! - 1)}</p>)}
        {!answer.lines?.some(line => relevant(order.get(line.claimId)! - 1) && /^(需核对|建议)/u.test(line.text)) && <p>下一步 · {relevantPlatform >= 0 && <>先核对 {primary[relevantPlatform]} {reference(relevantPlatform)}。</>}{({ compatibility: "将目标系统和运行时版本逐项对照原文的兼容条件，记录不符合项。",
          installation: "在隔离目录按文档核对依赖和安装步骤，记录版本和首个失败步骤。",
          cost: "用同一小任务记录实际用量与耗时，对比现有方案。",
          reproduction: "选一条关键能力，用最小样例对照预期输出并保存结果。" })[answer.next]}</p>}
      </> : comparison && sourceRows.size > 1 ? null : primary.flatMap((text, i) => !relevant(i) || comparison && !complete(i) || common.has(text) || !claims[i]?.anchors.length || /备忘录[。.]?$/u.test(text)
        ? [] : [<p key={i}>{label(claims[i]!)} · {citationNote(i)}　{text} {reference(i)}</p>]).slice(0, 3)}
      {shared.length > 0 && <details open={shared.length <= 4}><summary>共同前提与限制（{shared.length}）</summary>
        {shared.map(([quote, ids], j) => <p key={quote}>{j + 1}. {quote} {ids.slice(0, 3).map(reference)}</p>)}</details>}
    </section>
    {gaps.length > 0 && <ul className="research-caution">{gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>}
    {!claims.length && <p>暂无可定位的结论。缺少证据不代表已证伪。</p>}
    {claims.map((_, i) => secondary(i) ? null : card(i))}
    {claims.some((_, i) => secondary(i)) && <details>
      <summary>展开其余依据（{claims.filter((_, i) => secondary(i)).length}）</summary>
      {claims.map((_, i) => secondary(i) ? card(i) : null)}
    </details>}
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
