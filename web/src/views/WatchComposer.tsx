import { SelectField } from "../components/SelectField";
import { useMoney } from "../client/money";
import { localInput, localTime } from "./workbenchFormat";
import { Button, Modal } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { subscribeAppEvents } from "../client/events";
import { watchApi, watchError, type Choice, type Intent, type Options, type Rule, type WatchDetail,
  type WatchDraft, type WatchOrigin } from "../client/watch";
import { adviser, Basis, condition, operators, scheduleNote, scopeOf } from "./WatchLabels";

type Props = { draft: WatchDraft; onClose: () => void; onOpened: (id?: string) => void };
class ScopeError extends Error {}
type Prepared = { choices: Choice[] } | (Choice & { options: Options; previous?: WatchDetail });

// Reset only the panel. Keep the opener context visible when it fits,
// but never focus a control behind the fixed footer on a short screen.
function focusInPanel(control: HTMLElement | null) {
  if (!control) return;
  control.focus({ preventScroll: true });
  const pane = control.closest<HTMLElement>(".research-scroll");
  if (!pane || document.activeElement !== control) return;
  pane.scrollTop = 0;
  const excess = control.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom;
  if (excess > 0) pane.scrollTop = Math.ceil(excess) + 8;
}

async function prepare(draft: WatchDraft, picked: WatchOrigin | undefined, signal: AbortSignal): Promise<Prepared> {
  const { data: options } = await watchApi.options(signal);
  if (!options.ok) throw new ScopeError(watchError(options.error));
  if (draft.kind === "revision") {
    const { data } = await watchApi.detail(draft.watchId, undefined, signal);
    if (!data.ok) throw new ScopeError(watchError(data.error));
    const { watch } = data;
    if (!watch.active || !watch.canRevise || watch.ruleVersion !== draft.ruleVersion) throw new ScopeError(watchError("watch_stale"));
    return { previous: watch, options, origin: watch.origin, decision: watch.decision };
  }
  if (draft.kind === "proposal" && !picked) {
    const { data } = await watchApi.choices(draft.proposalId, signal);
    if (!data.ok) throw new ScopeError(watchError(data.error));
    return { choices: data.choices };
  }
  const origin = draft.kind === "research" ? draft : picked!;
  const { data } = await watchApi.preview(origin, signal);
  if (!data.ok) throw new ScopeError(watchError(data.error));
  return { options, origin, decision: data.decision };
}

// Preserve typed input only while the exact source, terms and target are
// still authorized. The shared SSE is only a hint; a silent revocation also
// needs a scoped re-read. No URL, title, snippet or form goes into storage.
function identity(value: Prepared) {
  if ("choices" in value) return JSON.stringify(value.choices);
  return JSON.stringify([value.origin, value.decision, value.previous?.ruleVersion,
    value.previous ? value.previous.quoteTarget : value.options.target]);
}

export function WatchComposer({ draft, onClose, onOpened }: Props) {
  const [picked, setPicked] = useState<WatchOrigin>();
  const [ready, setReady] = useState<Prepared>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const committing = useRef(false);
  const close = () => { if (!busy) onClose(); };
  const deny = useCallback((reason: string) => {
    committing.current = false;
    setReady(undefined);
    setBusy(false);
    setError(reason);
  }, []);
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    let initial: string | undefined;
    let pending: AbortController | undefined;
    let retired = false;
    const clear = () => {
      retired = true;
      pending?.abort();
    };
    const invalidate = () => {
      clear();
      deny("页面或连接中断，已收起原信息。若刚才提交过，请先在工作台核对，不要重复提交。");
    };
    const hidden = () => { if (document.hidden) invalidate(); };
    setReady(undefined);
    setError("");
    const check = async () => {
      if (retired || committing.current) return;
      if (document.hidden || !navigator.onLine) return invalidate();
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      try {
        const live = await prepare(draft, picked, signal);
        if (signal.aborted || committing.current) return;
        const key = identity(live);
        if (initial !== undefined && initial !== key) {
          clear();
          return deny(watchError("watch_stale"));
        }
        if (initial === undefined) {
          initial = key;
          setReady(live);
        }
      } catch (e) {
        if (signal.aborted || committing.current) return;
        clear();
        deny(e instanceof ScopeError ? e.message : "无法连接本机服务，未能核对关注范围。");
      } finally {
        if (pending?.signal === signal) pending = undefined;
      }
    };
    const stop = subscribeAppEvents(["cognitive_snapshot", "wiki_proposal_updated", "research_updated", "watch_updated",
      "open"], () => void check());
    // A successful revision publishes its own change before its HTTP reply.
    // Do not confuse that event with a stale parent while committing.
    const periodic = window.setInterval(() => { if (!pending || pending.signal.aborted) void check(); }, 5000);
    window.addEventListener("offline", invalidate);
    window.addEventListener("pagehide", invalidate);
    document.addEventListener("visibilitychange", hidden);
    void check();
    return () => {
      clear();
      window.clearInterval(periodic);
      stop();
      window.removeEventListener("offline", invalidate);
      window.removeEventListener("pagehide", invalidate);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [draft, picked, retry, deny]);
  useEffect(() => { focusInPanel(first.current); }, [ready, error]);
  const editing = draft.kind === "revision";
  return (
    <Modal.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="research-dialog watch-dialog" data-watch-composer>
            <header>
              <div>
                <Modal.Title>{editing ? "修改条件" : "关注一个前提"}</Modal.Title>
                <Modal.Description>只在有新影响时提醒，不会改写原决定。</Modal.Description>
              </div>
              <Button type="button" hierarchy="tertiary" aria-label="关闭关注设置" disabled={busy} onClick={close}>关闭</Button>
            </header>
            {!ready ? (
              <div className="research-scroll">
                {error ? <>
                  <p role="alert">{error}</p>
                  <div className="research-actions">
                    <Button hierarchy="tertiary" ref={first} onClick={close}>返回来源</Button>
                    <Button hierarchy="tertiary" onClick={() => setRetry((n) => n + 1)}>重新核对权限</Button>
                  </div>
                </> : <p role="status">核对当前授权和原始依据…</p>}
              </div>
            ) : "choices" in ready ? (
              <div className="research-scroll custom-scroll" data-watch-choices>
                {ready.choices.length ? <>
                  <p>选择已采纳的具体结论。选择后仍需核对来源和条件。</p>
                  {ready.choices.map(({ origin, decision }, index) =>
                    <section key={index} className="watch-option">
                      <Basis decision={decision} gap={false} />
                      <Button type="button" hierarchy="secondary" className="btn-framed"
                        ref={index === 0 ? first : undefined} data-action="select-watch-claim"
                        aria-label={"选择第 " + (index + 1) + " 项 · " + scopeOf(decision)}
                        onClick={() => setPicked(origin)}>选择第 {index + 1} 项</Button>
                    </section>)}
                </> : <p>已落盘不代表能自动复查。此页没有可单独绑定的明确结论。请用产品和版本发起研究，仅在原文限定平台时填写平台，再从待复验项指定检查网页。</p>}
              </div>
            ) : (
              <RuleForm setup={ready} busy={busy} setBusy={(value) => { committing.current = value; setBusy(value); }} onDenied={deny}
                back={picked ? () => setPicked(undefined) : onClose} onOpened={onOpened} />
            )}
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}

// Do not approve a threshold whose displayed decimal would be silently
// rounded to another quantity by the JSON number representation.
function decimal(value: string) {
  if (!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,6})?$/u.test(value)) return;
  const exact = value.includes(".") ? value.replace(/0+$/u, "").replace(/\.$/u, "") : value;
  const n = Number(value);
  if (String(n) === exact && n <= Number.MAX_SAFE_INTEGER) return n;
}

function checkedUrl(input: string) {
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || input.includes("#") || url.username || url.password ||
      /[\s\\]/u.test(input) || new TextEncoder().encode(url.href).length > 2048) return;
    if ([...url.searchParams.keys()].some(key =>
      /auth|secret|credential|session|token|signature|password|(?:^|[-_])(?:key|sig)(?:$|[-_])/iu.test(key))) return;
    return url.href;
  } catch { return; }
}

function RuleForm({ setup, busy, setBusy, onDenied, onOpened, back }: {
  setup: Exclude<Prepared, { choices: Choice[] }>; busy: boolean; setBusy: (value: boolean) => void;
  onDenied: (reason: string) => void; onOpened: Props["onOpened"]; back: () => void;
}) {
  const mu = useMoney().format;
  const { decision, options, origin, previous } = setup;
  const [url, setUrl] = useState(previous?.url ?? "");
  const [documentSubject, setDocumentSubject] = useState(previous?.rule.documentSubject ?? "");
  const dependency = origin.kind === "research" && /^([\p{L}][\p{L}\p{N}_+.-]*) v?\d+(?:\.\d+){0,4}$/iu.exec(decision.subject)?.[1];
  const [scope, setScope] = useState(previous?.rule.scope ?? decision.scope);
  const [metric, setMetric] = useState(previous?.rule.metric ?? "");
  const [operator, setOperator] = useState<Rule["operator"]>(previous?.rule.operator ?? "gte");
  const [threshold, setThreshold] = useState(previous?.rule.threshold.toString() ?? "");
  const [unit, setUnit] = useState(previous?.rule.unit ?? "");
  const [interval, setInterval] = useState(String(previous?.intervalMinutes ?? 1440));
  const [review, setReview] = useState(localInput(previous?.reviewAt || null));
  const [advice, setAdvice] = useState(false);
  const [intent, setIntent] = useState<Intent>();
  const [message, setMessage] = useState("");
  const [receipt, setReceipt] = useState<string>();
  const submitting = useRef(false);
  const active = useRef(true);
  const initial = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    focusInPanel(intent ? reviewHeading.current : initial.current);
  }, [intent]);

  const check = async () => {
    if (submitting.current) return;
    const source = checkedUrl(url.trim());
    if (!source) return setMessage("请指定一个不含登录信息、签名参数或片段的 HTTP(S) 网页，最多 2048 字节。");
    const n = unit.trim() === "版" && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){1,2}$/u.test(threshold.trim()) ? threshold.trim() : decimal(threshold.trim());
    if (n === undefined) return setMessage("请输入可精确记录的非负阈值，最多六位小数。");
    if (!metric.trim() || !unit.trim()) return setMessage("请填写指标和单位。");
    const label = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_+.-]*(?: [\p{L}\p{N}][\p{L}\p{M}\p{N}_+.-]*)*$/u;
    if (!metric.trim().split("/").every(part => label.test(part))) {
      document.querySelector<HTMLInputElement>("[data-watch-metric]")?.focus();
      return setMessage("指标须以文字或数字开头，可用空格、点、加号、短横线、下划线和单个斜杠分隔。");
    }
    if (scope.trim() && !label.test(scope.trim())) return setMessage("适用范围须以文字或数字开头，不能含斜杠或连续空格。");
    if (!/^[\p{L}%°][\p{L}\p{N}°%/²³]{0,15}$/u.test(unit.trim())) return setMessage("单位须以文字、% 或 ° 开头，最多 16 个字符。");
    if (metric.trim() === "主版本" && (!Number.isInteger(n) || !scope.trim() || unit.trim() !== "版")) {
      return setMessage("主版本须指定平台，使用整数阈值和单位「版」。");
    }
    const reviewAt = review ? previous?.reviewAt && review === localInput(previous.reviewAt)
      ? previous.reviewAt : new Date(review).getTime() : null;
    if (reviewAt !== null && (!Number.isSafeInteger(reviewAt) || reviewAt <= options.now)) {
      return setMessage("复验日期应晚于本机服务当前时间，也可以留空。");
    }
    const intervalMinutes = Number(interval);
    if (!Number.isInteger(intervalMinutes) || intervalMinutes < 1 || intervalMinutes > 1440) {
      return setMessage("检查间隔应为 1 至 1440 的整数分钟数。");
    }
    if (documentSubject.trim() && (!dependency || metric.trim().toLowerCase() !== dependency.toLowerCase() || typeof n !== "string")) {
      return setMessage("指定文档主体时，指标须为原依赖名，单位填「版」，阈值填完整版本号。");
    }
    const rule = { subject: decision.subject, ...(documentSubject.trim() ? { documentSubject: documentSubject.trim() } : {}), scope: scope.trim(), metric: metric.trim(), operator, threshold: n, unit: unit.trim() };
    setMessage("");
    if (!previous) {
      submitting.current = true;
      setBusy(true);
      try {
        const { data } = await watchApi.preview(origin, undefined, source);
        if (!active.current) return;
        if (!data.ok) return setMessage(watchError(data.error));
      } catch {
        if (active.current) setMessage("无法核对关注来源，请稍后重试。");
        return;
      } finally {
        submitting.current = false;
        if (active.current) setBusy(false);
      }
    }
    setIntent({ origin, url: source, rule, intervalMinutes, reviewAt,
      quoteTarget: previous ? previous.quoteTarget : advice ? options.target : null });
  };

  const send = async () => {
    if (!intent || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (previous) {
        const { data } = await watchApi.revise(previous, intent);
        if (!active.current) return;
        if (data.ok) return onOpened(data.watch.watchId);
        if (data.error === "watch_invalid") return setMessage(watchError(data.error));
        return onDenied(watchError(data.error));
      }
      const id = receipt ?? crypto.randomUUID();
      if (!receipt) {
        const result = await watchApi.create(intent, id).catch(() => undefined);
        if (!active.current) return;
        if (result?.data.ok) return onOpened(result.data.watch.watchId);
        if (result && result.status >= 400 && result.status < 500 && !result.data.ok) {
          if (result.data.error === "watch_invalid") return setMessage(watchError(result.data.error));
          return onDenied(watchError(result.data.error));
        }
        setReceipt(id);
      }
      // A lost acknowledgement is not consent to issue a second watch.
      const { data } = await watchApi.receipt(id);
      if (!active.current) return;
      if (data.ok) return onOpened(data.watch.watchId);
      if (data.error !== "watch_not_found") return onDenied(watchError(data.error));
      setMessage("尚未查到回执。请在工作台核对，不要重复创建。");
    } catch {
      if (active.current) {
        if (previous) onDenied("未确认修改结果，请先回到工作台核对当前规则。");
        else setMessage("连接中断，请核对原回执，不要重复创建。");
      }
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  };

  return <form autoComplete="off" onSubmit={(event) => { event.preventDefault(); if (!intent) void check(); }}>
    {intent ? (
      <div className="research-scroll custom-scroll" data-watch-review>
        <h3 tabIndex={-1} ref={reviewHeading}>确认{previous ? "修改" : "关注"}范围</h3>
        <Basis decision={decision} gap={origin.kind === "research"} />
        <dl className="research-summary">
          <div><dt>仅此网页</dt><dd dir="ltr">{intent.url}</dd></div>
          <div><dt>适用范围</dt><dd>{scopeOf(intent.rule)}</dd></div>
          {previous && <div><dt>原条件</dt><dd>{condition(previous.rule)} · 规则 {previous.ruleVersion}</dd></div>}
          <div><dt>复查条件</dt><dd>{condition(intent.rule)}</dd></div>
          <div><dt>检查间隔</dt><dd>{intent.intervalMinutes} 分钟，{scheduleNote}</dd></div>
          <div><dt>复验时间</dt><dd>{intent.reviewAt ? localTime(intent.reviewAt) + "（本地）" : "不指定"}</dd></div>
          <div><dt>引文建议</dt><dd>{adviser(mu, intent.quoteTarget)}</dd></div>
        </dl>
        {intent.quoteTarget && <p className="research-caution">每次可将获准的网页正文交给上述模型建议引文。不会发送原问题、决定或条件。费用逐次核算，单次预留不是总上限。</p>}
        <p className="research-note">确认后允许本机按间隔读取指定网页，直到取消。{previous
          ? "仅更改判定条件时，可在相同正文上立即复查一次。" : "此时不抓取，首次有效检查只建立基线。"}
          复查不会写入 Wiki 或记忆。</p>
      </div>
    ) : (
      <div className="research-scroll custom-scroll" inert={busy} data-watch-fields>
        <Basis decision={decision} gap={origin.kind === "research"} />
        {previous ? <p>仅复查：<bdi>{url}</bdi></p> : <label>仅允许读取这个网页
          <input ref={initial} type="url" data-watch-url required maxLength={2048} value={url} placeholder="https://…"
            onChange={(e) => setUrl(e.target.value)} spellCheck={false} dir="ltr" />
          <span className="research-note">只填公开网页，不含账号、签名或跟踪参数。</span>
        </label>}
        {dependency && <label>文档主体（可选）
          <input data-watch-document-subject maxLength={96} value={documentSubject} placeholder="例如 Atlas"
            onChange={e => setDocumentSubject(e.target.value)} />
          <span className="research-note">核对其他产品对 {dependency} 的最低版本要求时，填写网页标题中的产品名。指标填 {dependency}，单位填「版」。原研究范围保持不变。</span>
        </label>}
        {!decision.scope && <label>限定适用范围{metric.trim() === "主版本" ? "（必填）" : "（可选）"}
          <input data-watch-scope maxLength={128} value={scope} onChange={(e) => setScope(e.target.value)} /></label>}
        <fieldset>
          <legend>哪些变化值得复验？</legend>
          <p className="research-note">例如原句「{decision.subject} {scope} CPU: 4 核。」可用 CPU、至少、4、核。
            关注明确声明支持的新版本，可用「主版本」「大于」和单位「版」。</p>
          <div className="research-grid">
            <label>指标<input ref={previous ? initial : undefined} data-watch-metric required maxLength={48}
              value={metric} onChange={(e) => setMetric(e.target.value)} placeholder="CPU" /></label>
            <label>比较方式<SelectField className="review-select" data-watch-operator value={operator}
              onChange={(e) => setOperator(e.target.value as Rule["operator"])}>
              {Object.entries(operators).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </SelectField></label>
            <label>阈值<input data-watch-threshold required inputMode="decimal" maxLength={23}
              value={threshold} onChange={(e) => setThreshold(e.target.value)} placeholder="4" /></label>
            <label>单位<input data-watch-unit required maxLength={16} value={unit}
              onChange={(e) => setUnit(e.target.value)} placeholder="核" /></label>
          </div>
        </fieldset>
        <div className="research-grid">
          <label>检查间隔（分钟）<input type="number" data-watch-interval min="1" max="1440" step="1" required
            value={interval} onChange={(e) => setInterval(e.target.value)} /></label>
          <label>复验时间（本地，可选）<input type="datetime-local" data-watch-review-at
            value={review} onChange={(e) => setReview(e.target.value)} /></label>
        </div>
        {previous ? <p className="research-note">{adviser(mu, previous.quoteTarget)}。如需换来源或目标，请另建关注。</p> :
          options.target ? <label className="research-check">
            <input type="checkbox" data-watch-advice checked={advice} onChange={(e) => setAdvice(e.target.checked)} />
            <span>允许将该网页正文交给 {adviser(mu, options.target)}（可选）</span>
          </label> : <p className="research-note">仅本机规则核对，当前没有可用的引文模型。</p>}
        <p className="research-note">阈值和单位由本机核验。默认不调用模型，不会增加权限。</p>
      </div>
    )}
    {message && <p role="alert">{message}</p>}
    <footer>
      <Button type="button" hierarchy="tertiary" disabled={busy} onClick={() => {
        if (receipt) onOpened();
        else if (intent) { setIntent(undefined); setMessage(""); }
        else back();
      }}>{receipt ? "去工作台核对" : intent ? "返回修改" : "返回"}</Button>
      {intent ? <Button key="commit" type="button" hierarchy="primary" disabled={busy}
        data-action={receipt ? "reconcile-watch" : "confirm-watch"} onClick={() => void send()}>
        {busy ? "核对中…" : receipt ? "核对回执" : previous ? "确认修改" : "确认关注"}</Button> :
        <Button key="review" type="submit" disabled={busy} hierarchy="primary" data-action="review-watch">核对范围与条件</Button>}
    </footer>
  </form>;
}
