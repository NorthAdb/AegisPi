import { SelectField } from "../components/SelectField";
import { useMoney } from "../client/money";
import { localInput, localTime, toolNames } from "./workbenchFormat";
import { Button, Modal } from "@earendil-works/elanor-react";
import { useEffect, useRef, useState } from "react";
import { cognitiveApi } from "../client/api";
import { researchApi, researchError, taskRef, type ResearchIntent, type ResearchOptions,
  type ResearchOrigin, type TaskRef, type Tool } from "../client/research";
import { materialName, MaterialPicker, type Material } from "./ResearchMaterials";

type Props = { origin: ResearchOrigin; onClose: () => void; onOpened: (key?: TaskRef) => void };
type Setup = { options: ResearchOptions; materials: Material[]; question: string; entry: ResearchIntent["entry"] };

async function prepare({ itemId, parent }: ResearchOrigin, signal: AbortSignal): Promise<Setup | undefined> {
  const { data } = await researchApi.options(signal);
  if (!data.ok || !data.models.length || signal.aborted) return;
  const previous = parent ? (await researchApi.detail(parent, signal)).data : undefined;
  if (previous && !previous.ok) return;
  const task = previous?.task;
  const materials: Material[] = [];
  for (const id of task?.itemIds ?? (itemId ? [itemId] : [])) {
    if (signal.aborted) return;
    const result = await cognitiveApi.item(id);
    if (!result.data.ok || (result.data.item.status !== "READY" && !(result.data.item.status === "FAILED" && !result.data.item.injectionWarnings.length)) || !result.data.item.rawPath) return;
    materials.push({ kind: "item", value: id, label: result.data.item.title, archive: result.data.item.rawPath });
  }
  for (const value of task?.pages ?? []) materials.push({ kind: "page", value, label: value });
  for (const value of task?.extraPages ?? []) materials.push({ kind: "extra", value, label: value });
  return { options: data, materials, question: task?.question ?? "", entry: task?.entry ?? (itemId ? "selection" : "chat") };
}

export function ResearchComposer({ origin, onClose, onOpened }: Props) {
  const [setup, setSetup] = useState<Setup>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const close = () => { if (!busy) onClose(); };
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    setSetup(undefined);
    void prepare(origin, signal).then((value) => {
      if (signal.aborted) return;
      if (!value) setError("无法使用研究或原材料已变更。请核对读取权限、模型与 Vault 设置。");
      else setSetup(value);
    }).catch(() => { if (!signal.aborted) setError("无法连接本机服务，尚未提交。"); });
    const invalidate = () => {
      controller.abort();
      setSetup(undefined);
      setBusy(false);
      setError("页面或连接已中断。若刚才提交过，请先在工作台核对任务，不要重复提交。");
    };
    const visibility = () => { if (document.hidden) invalidate(); };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("offline", invalidate);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("offline", invalidate);
    };
  }, [origin, reload]);

  return (
    <Modal.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="research-dialog" data-research-composer>
            <header>
              <div>
                <Modal.Title>{origin.parent ? "新建研究修订" : "委托研究"}</Modal.Title>
                <Modal.Description>本机执行，报告只读，不改 Wiki 和记忆。</Modal.Description>
              </div>
              <Button type="button" hierarchy="tertiary" aria-label="关闭委托" disabled={busy} onClick={close}>关闭</Button>
            </header>
            {setup ? <IntentForm setup={setup} origin={origin} busy={busy} setBusy={setBusy} onOpened={onOpened}
              onClose={onClose} onDenied={(message) => { setSetup(undefined); setError(message); }} /> : (
              <div className="research-scroll">
                {error ? <>
                  <p role="alert">{error}</p>
                  <div className="research-actions">
                    <Button hierarchy="tertiary" onClick={() => onOpened()}>查看研究任务</Button>
                    <Button hierarchy="tertiary" onClick={() => setReload((n) => n + 1)}>重新核对权限</Button>
                  </div>
                </> : <p role="status">核对可用范围…</p>}
              </div>
            )}
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}

function IntentForm({ origin, setup, busy, setBusy, onOpened, onClose, onDenied }: Props & {
  setup: Setup; busy: boolean; setBusy: (value: boolean) => void; onDenied: (message: string) => void;
}) {
  const { models, limits, tools: available } = setup.options;
  const [question, setQuestion] = useState(setup.question);
  const [materials, setMaterials] = useState(setup.materials);
  const [model, setModel] = useState(0);
  const [tools, setTools] = useState<Tool[]>(available.filter((tool) => tool !== "web"));
  const [websites, setWebsites] = useState("");
  const money = useMoney();
  const [custom, setCustom] = useState<string>();
  const [toolCount, setToolCount] = useState(String(Math.min(4, limits.maxTools)));
  const modelLimit = Math.min(limits.maxModels, models[model]?.maxModels ?? limits.maxModels);
  const reserve = models[model]?.reserveMu;
  const minimum = reserve ?? 1;
  const suggested = money.input(Math.min(limits.maxCostMu, Math.max(50_000, Math.ceil(minimum * 1.5))));
  const rounded = Number(suggested).toFixed(2);
  const cost = custom ?? (money.toMu(rounded) >= minimum && money.toMu(rounded) <= limits.maxCostMu ? rounded : suggested);
  const amount = money.toMu(cost);
  const invalidCost = !(amount >= minimum && amount <= limits.maxCostMu);
  const [modelCount, setModelCount] = useState(String(Math.min(5, modelLimit)));
  const [deadline, setDeadline] = useState(() => localInput(Date.now() + Math.min(900_000, limits.maxDurationMs)));
  const [review, setReview] = useState<ResearchIntent>();
  const [error, setError] = useState("");
  const [pendingReceipt, setPendingReceipt] = useState<string>();
  const submitting = useRef(false);
  const active = useRef(true);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    const target = review ? reviewHeading.current : questionInput.current;
    target?.focus({ preventScroll: true });
    target?.closest(".research-scroll")?.scrollTo(0, 0);
  }, [review]);

  const check = () => {
    const urls = tools.includes("web") ? websites.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean) : [];
    if (tools.includes("web") && (!urls.length || urls.length > 4 || new Set(urls).size !== urls.length ||
      urls.some((line) => {
        try {
          const url = new URL(line);
          return line.length > 2048 || !["http:", "https:"].includes(url.protocol) || !!url.username || !!url.password || !!url.hash;
        } catch { return true; }
      }))) {
      return setError("请逐行填写 1 至 4 个不同的 HTTP(S) 网页地址，不含账号、口令或片段。每条至多 2048 字符。");
    }
    const deadlineAt = new Date(deadline).getTime();
    const now = Date.now();
    if (!Number.isFinite(deadlineAt) || deadlineAt <= now || deadlineAt > now + limits.maxDurationMs) {
      return setError("请选择未来 " + Math.floor(limits.maxDurationMs / 60_000) + " 分钟内的截止时间。");
    }
    const chosenModel = models[model];
    if (!question.trim() || !chosenModel) return setError("请填写研究问题并选择可用模型。");
    if (setup.entry === "selection" && !materials.some((row) => row.kind !== "extra")) {
      return setError("选材研究至少需要一份直接读取的归档资料或 Wiki 页。");
    }
    if (materials.some((row) => row.kind === "extra") && !tools.includes("locate")) {
      return setError("补查 Wiki 页需要开启原文定位，或移除补查范围。");
    }
    if (!Number(toolCount) && (urls.length || materials.some((row) => row.kind === "extra"))) {
      return setError("若要补查资料或读取网页，请允许工具调用。");
    }
    const select = (kind: Material["kind"]) => materials.filter((row) => row.kind === kind).map((row) => row.value);
    const { slotName, modelId, provider } = chosenModel;
    setError("");
    setReview({ question: question.trim(), entry: setup.entry, itemIds: select("item"), pages: select("page"),
      extraPages: select("extra"), urls, tools: Number(toolCount) ? tools : [], slotName, provider, modelId,
      maxTools: Number(toolCount), maxModels: Number(modelCount), maxCostMu: amount, deadlineAt,
      ...(origin.parent ? { parent: taskRef(origin.parent) } : {}) });
  };

  const send = async () => {
    if (submitting.current || !review || (!pendingReceipt && review.maxCostMu < minimum)) return;
    if (!pendingReceipt && review.deadlineAt <= Date.now()) return setError("截止时间已过，请返回调整。");
    submitting.current = true;
    setBusy(true);
    setError("");
    const receipt = pendingReceipt ?? crypto.randomUUID();
    try {
      if (!pendingReceipt) {
        const result = await researchApi.create(review, receipt).catch(() => undefined);
        if (!active.current) return;
        if (result?.data.ok) return onOpened(taskRef(result.data.task));
        if (result && result.status >= 400 && result.status < 500 && !result.data.ok) {
          if (result.data.error === "research_invalid") return setError(researchError(result.data.error));
          return onDenied(researchError(result.data.error));
        }
        setPendingReceipt(receipt);
      }
      // A lost response is ambiguous. Query the original receipt, never repeat create.
      const { data } = await researchApi.receipt(receipt);
      if (!active.current) return;
      if (data.ok) return onOpened(taskRef(data.task));
      if (data.error !== "research_not_found") return onDenied(researchError(data.error));
      setError("回执尚未查到。请稍后核对，或在工作台查看，不要重复提交。");
    } catch {
      if (active.current) setError("连接中断，无法确认回执。请先核对是否已受理。");
    } finally {
      submitting.current = false;
      if (active.current) setBusy(false);
    }
  };

  const back = () => {
    if (pendingReceipt) onOpened();
    else if (review) { setReview(undefined); setError(""); }
    else onClose();
  };
  return (
    <form autoComplete="off" onSubmit={(event) => {
      event.preventDefault();
      if (review) void send();
      else check();
    }}>
      {review ? (
        <div className="research-scroll custom-scroll" data-research-review>
          <h3 tabIndex={-1} ref={reviewHeading}>确认本次委托</h3>
          <p className="research-question">{review.question}</p>
          <dl className="research-summary">
            <div><dt>直接读取</dt><dd>{materials.filter((row) => row.kind !== "extra")
              .map((row) => row.kind === "item" ? materialName(row) : row.value).join("、") || "无"}</dd></div>
            <div><dt>按需补查</dt><dd>{review.extraPages.join("、") || "无"}</dd></div>
            <div><dt>联网</dt><dd>{review.urls.length ? review.urls.join("\n") : "关闭"}</dd></div>
            <div><dt>模型</dt><dd>{review.slotName} · {review.provider} / {review.modelId} · 最多 {review.maxModels} 次</dd></div>
            <div><dt>工具</dt><dd>{review.tools.map((tool) => toolNames[tool]).join("、") || "关闭"} · 最多 {review.maxTools} 次</dd></div>
            <div><dt>费用上限</dt><dd>{money.format(review.maxCostMu, true)}</dd></div>
            {reserve !== undefined && <div><dt>单次预留</dt><dd>{money.format(reserve)}，按实际用量结算</dd></div>}
            <div><dt>截止</dt><dd>{localTime(review.deadlineAt)}（本地时间）</dd></div>
          </dl>
          {reserve !== undefined && review.maxCostMu < reserve && <p className="research-caution">费用上限不足以预留一次模型调用。
            {reserve <= limits.maxCostMu && <button data-action="research-minimum" className="btn-framed" type="button" onClick={() => {
              setCustom(money.input(reserve));
              setReview({ ...review, maxCostMu: reserve });
            }}>设为建议最低额度</button>}</p>}
          {!materials.length && !review.urls.length && <p className="research-caution">未选来源。仅提交问题，不检索整库、不联网；报告可能只有缺口。</p>}
          <p className="research-note">仅本地资料不能发给模型。私密资料须事先授予所选模型对应的「资料分析（cognitive）」许可，本次委托不会新增授权。</p>
          <p className="research-note">提交时核对来源版本、权限和可用额度，按更严限制执行。关闭页面不会取消研究，可在工作台暂停或取消。</p>
        </div>
      ) : (
        <div className="research-scroll custom-scroll">
          <label>研究问题
            <textarea rows={2} maxLength={1000} ref={questionInput} data-research-question required
              value={question} placeholder="想核对什么？哪些条件下应该停止？" onChange={(event) => setQuestion(event.target.value)} />
          </label>
          {origin.parent && <p className="research-note">基于修订 {origin.parent.revision} 新建。不会复用旧联网许可，请重新核对范围和费用。</p>}
          <MaterialPicker slot={models[model]?.slotName} selected={materials} onChange={setMaterials} lockedId={origin.itemId} />
          <fieldset>
            <legend>可用工具</legend>
            <div className="research-actions">{available.map((tool) => <label key={tool} className="research-check">
              <input type="checkbox" data-research-tool={tool} checked={tools.includes(tool)}
                onChange={(event) => setTools(event.target.checked ? [...tools, tool] : tools.filter((id) => id !== tool))} />
              {toolNames[tool]}
            </label>)}</div>
            {tools.includes("web") ? <label>仅允许读取这些网页，一行一条，最多 4 条
              <textarea rows={2} data-research-urls value={websites} placeholder="https://…" required
                onChange={(event) => setWebsites(event.target.value)} />
            </label> : <p className="research-note">联网已关闭。补查不会扩展到其他页面。</p>}
          </fieldset>
          <label>目标模型
            <SelectField className="review-select" value={model} onChange={(event) => {
              const index = Number(event.target.value);
              setModel(index);
              setModelCount(String(Math.min(Number(modelCount), models[index]?.maxModels ?? limits.maxModels)));
            }} data-research-model>
              {models.map(({ slotName, modelId }, index) =>
                <option key={slotName} value={index}>{slotName} · {modelId}</option>)}
            </SelectField>
            <span className="research-note">{models[model]?.provider} / {models[model]?.modelId}
              {reserve !== undefined && " · 单次预留 " + money.format(reserve)}</span>
          </label>
          <div className="research-grid">
            <label>工具次数上限<input type="number" min="0" max={limits.maxTools} required data-research-limit="tools"
              value={toolCount} onChange={(event) => setToolCount(event.target.value)} /></label>
            <label>模型次数上限（最多 {modelLimit}）<input type="number" min="1" max={modelLimit} required data-research-limit="models"
              value={modelCount} onChange={(event) => setModelCount(event.target.value)} /></label>
            <label>费用上限（{money.symbol}）<input type="number" step="any" min="0" max={money.input(limits.maxCostMu)} required data-research-limit="cost"
              value={cost} onChange={(event) => setCustom(event.target.value)} />
              {invalidCost && <span role="alert">{minimum > limits.maxCostMu ? "任务预算不足，请调整预算或更换模型。" :
                <>请输入 {money.format(minimum)} 至 {money.format(limits.maxCostMu)}
                  <button type="button" onClick={() => setCustom(money.input(minimum))}>设为建议最低额度</button></>}</span>}</label>
            <label>截止时间（本地）<input type="datetime-local" required data-research-limit="deadline"
              value={deadline} onChange={(event) => setDeadline(event.target.value)} /></label>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button hierarchy="tertiary" type="button" disabled={busy}
          data-action="research-edit" onClick={back}>
          {pendingReceipt ? "去工作台核对" : review ? "返回修改" : "取消"}</Button>
        <Button hierarchy="primary" type="submit" disabled={busy || !question.trim() || (!!review && !pendingReceipt && invalidCost)}
          data-action={pendingReceipt ? "reconcile-research" : review ? "confirm-research" : "review-research"}>
          {busy ? "正在核对…" : pendingReceipt ? "核对回执" : review ? "确认委托" : "核对范围与费用"}</Button>
      </footer>
    </form>
  );
}
