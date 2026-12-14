import { reqJson } from "./api";

export type WatchOrigin = { kind: "wiki"; proposalId: string; claimId: string } |
  { kind: "research"; taskId: string; revision: number; gapIndex: number };
export type WatchDraft = { kind: "proposal"; proposalId: string } | Extract<WatchOrigin, { kind: "research" }> |
  { kind: "revision"; watchId: string; ruleVersion: number };
export type Rule = {
  subject: string; scope: string; metric: string; operator: "gte" | "gt" | "lte" | "lt" | "eq";
  threshold: number; unit: string;
};
export type Decision = {
  subject: string; scope: string; state: "current" | "edited" | "missing" | "expired";
  text: string; reason: string | null; condition: string | null; quotes: string[]; checkedAt: number; reviewAt: number | null;
};
export type QuoteTarget = { slotName: "router"; provider: string; modelId: string; reserveMu: number; targetRef: string };
export type Choice = { origin: WatchOrigin; decision: Decision };
export type Options = { target: QuoteTarget | null; now: number };
export type Revision = { rule: Rule; intervalMinutes: number; reviewAt: number | null };
export type Intent = Revision & { origin: WatchOrigin; url: string; quoteTarget: QuoteTarget | null };
export type WatchCheck = {
  checkId: string; seq: number; ruleVersion: number; rule: Rule; trigger: "manual" | "scheduled";
  status: "running" | "finished" | "interrupted";
  outcome: "baseline" | "unchanged" | "met" | "unmet" | "unknown" | "interrupted" | null;
  versionId: string | null; previousVersionId: string | null;
  reason: string | null;
  assessment: { status: "met" | "unmet" | "unknown"; value: number | null; quote: string | null;
    startByte: number | null; endByte: number | null; reason: string } | null;
  changed: boolean; notified: boolean; delivered: boolean; todoId: string | null;
  startedAt: number; finishedAt: number | null; coverage: "extracted" | "truncated" | null; missing: boolean;
  cost: { requests: number; settledMu: number; heldMu: number; conservativeMu: number; unresolved: number };
};
type WatchRef = { watchId: string; ruleVersion: number };
export type WatchSummary = WatchRef & Revision & {
  originKind: WatchOrigin["kind"]; canCheck: boolean; canRevise: boolean;
  active: boolean; createdAt: number; updatedAt: number; lastCheckedAt: number | null; nextCheckAt: number | null;
  decision: Pick<Decision, "subject" | "scope" | "state">; latest: WatchCheck | null; needsRecheck: boolean;
};
export type WatchDetail = WatchSummary & Intent & Choice & { first: WatchCheck | null; lastKnown: WatchCheck | null };
export type WatchPage = { watch: WatchDetail; history: WatchCheck[]; next: number | null; check?: WatchCheck };
export type WatchList = { watches: WatchSummary[]; next: string | null };
export type Location = { versionId: string; quote: string; startByte: number; endByte: number; capturedAt: number; coverage: "extracted" | "truncated" };
type Result<T> = ({ ok: true } & T) | { ok: false; error?: string };
type Operation = "options" | "choices" | "preview" | "create" | "receipt" | "list" | "detail" | "check" | "revise" | "cancel" | "locate";

// The browser only contacts the same-origin host. Never follow, prefetch,
// persist or put source URLs and identifiers into a navigation query.
function post<T>(operation: Operation, body: object, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(operation === "check" ? 60_000 : 20_000);
  return reqJson<Result<T>>("/api/v3/watch/" + operation, {
    method: "POST", cache: "no-store", body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

const ref = ({ watchId, ruleVersion }: WatchRef) => ({ watchId, ruleVersion });
export const watchApi = {
  options: (signal: AbortSignal) => post<Options>("options", {}, signal),
  choices: (proposalId: string, signal: AbortSignal) => post<{ choices: Choice[] }>("choices", { proposalId }, signal),
  preview: (origin: WatchOrigin, signal: AbortSignal) => post<{ decision: Decision }>("preview", { origin }, signal),
  list: (after: string | undefined, signal: AbortSignal) => post<WatchList>("list", { limit: 20, after }, signal),
  detail: (watchId: string, before: number | undefined, signal: AbortSignal) =>
    post<WatchPage>("detail", { watchId, before }, signal),
  create: (intent: Intent, receipt: string) => post<WatchPage>("create", { ...intent, receipt }),
  receipt: (receipt: string) => post<WatchPage>("receipt", { receipt }),
  revise: (watch: WatchRef, { rule, intervalMinutes, reviewAt }: Revision) =>
    post<WatchPage>("revise", { ...ref(watch), rule, intervalMinutes, reviewAt }),
  check: (watch: WatchRef, checkId: string) => post<WatchPage>("check", { ...ref(watch), checkId }),
  cancel: (watch: WatchRef) => post<WatchPage>("cancel", ref(watch)),
  locate: (watchId: string, checkId: string, signal: AbortSignal) =>
    post<Location>("locate", { watchId, checkId }, signal),
};

export function watchError(code?: string) {
  switch (code) {
    case "watch_rule_invalid":
    case "watch_invalid": return "请核对来源、适用范围、单位、阈值和复验时间。";
    case "watch_rate_limited": return "尚未到复查时间。请等到下一次检查，或在更改判定条件后复查。";
    case "watch_busy": return "已有检查在进行。请稍后核对结果。";
    case "watch_stale": return "前提、授权或规则已变化。请刷新后重新核对。";
    case "watch_receipt_conflict": return "回执与本次操作不一致，请先在工作台核对。";
    case "watch_blocked": return "宿主已阻止此操作。请核对资料范围、授权和可用预算。";
    case "watch_unavailable": return "暂时无法核对。请检查本机连接、来源和授权。";
    default: return "前提或记录不可用，请重新核对授权和版本。";
  }
}
