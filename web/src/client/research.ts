import { hostPost } from "./request";

export type TaskRef = { taskId: string; revision: number };
export type ResearchOrigin = { itemId?: string; parent?: TaskRef };
type ModelTarget = { slotName: "router" | "worker"; provider: string; modelId: string };
export type Tool = "search" | "locate" | "web";
export type Limits = { maxTools: number; maxModels: number; maxCostMu: number };
export type ResearchOptions = {
  models: (ModelTarget & { maxModels: number; reserveMu: number })[];
  tools: Tool[];
  limits: Limits & { maxDurationMs: number };
};
type Materials = {
  itemIds: string[];
  pages: string[];
  extraPages: string[];
  urls: string[];
  tools: Tool[];
};
type Request = Limits & {
  entry: "selection" | "chat";
  question: string;
  deadlineAt: number;
};
export type ResearchIntent = Request & Materials & ModelTarget & { parent?: TaskRef };
export type ResearchStatus = "queued" | "running" | "paused" | "completed" | "partial" | "blocked" | "cancelled" | "failed";
export type ResearchSummary = Request & TaskRef & {
  status: ResearchStatus;
  pauseRequested: boolean;
  reason: string | null;
  createdAt: number;
  updatedAt: number;
  usage: {
    tools: number;
    models: number;
    settledMu: number;
    heldMu: number;
    conservativeMu: number;
    remainingMu: number;
    unresolved: number;
  };
};
type Anchor = {
  sourceId: string;
  versionId: string;
  contentSha256: string;
  basis: "archived_body" | "wiki_file";
  startByte: number;
  endByte: number;
};
export type LocatedQuote = { quote: string; anchor: Anchor };
export type Report = {
  comparisonClaims?: string[];
  answer?: { lines?: { text: string; claimId: string }[]; verdict: "trial" | "defer"; capabilities: string[]; limitations: string[];
    next: "compatibility" | "installation" | "cost" | "reproduction" };
  checked: { kind: "item" | "wiki" | "web"; id: string; versionId: string;
    coverage: "complete" | "extracted" | "truncated" | "unknown" }[];
  unchecked: string[];
  claims: {
    claimId: string;
    text: string;
    subject: string;
    appliesTo: Record<string, string | number | null>;
    origin: "external_claim" | "personal_judgment" | "project_verified" | "unclassified";
    anchors: Anchor[];
    quotes: string[];
    assessment: { support: "supported" | "unknown" | "needs_review" | "refuted" };
    gaps: string[];
    checkedAt: number;
  }[];
  differences: {
    left: string;
    right: string;
    relation: "supports" | "repeats" | "contradicts" | "different_scope" | "unrelated" | "unclear";
  }[];
  gaps: string[];
  nextChecks: string[];
  watchable?: boolean[];
};
export type ResearchDetail = ResearchSummary & Materials & ModelTarget & {
  steps: {
    step: number;
    kind: "tool" | "model" | "local";
    action: string;
    status: "started" | "succeeded" | "failed" | "unknown";
    purpose: string;
    observation: string;
    billing: { state: string; upperMu: number; actualMu: number | null; corrected: boolean } | null;
    createdAt: number;
    updatedAt: number;
  }[];
  report: Report | null;
};
type TaskResult = { task: ResearchDetail };
export type ResearchAction = "pause" | "resume" | "cancel";
type Operation = "options" | "list" | "create" | "receipt" | "detail" | ResearchAction | "locate";

// Even read requests carry their references in a body, never a navigation URL.
// The caller may retry reads, but no mutation is retried by this transport.
function post<T>(operation: Operation, body: unknown, signal?: AbortSignal) {
  return hostPost<T>(`/api/v3/research/${operation}`, body, signal);
}
export const taskRef = ({ taskId, revision }: TaskRef): TaskRef => ({ taskId, revision });
export const researchApi = {
  options: (signal?: AbortSignal) => post<ResearchOptions>("options", {}, signal),
  list: (after?: TaskRef, signal?: AbortSignal) => post<{ tasks: ResearchSummary[]; next: TaskRef | null }>(
    "list", { limit: 20, ...(after ? { after: taskRef(after) } : {}) }, signal),
  create: (intent: ResearchIntent, receipt: string) => post<TaskResult>("create", { ...intent, receipt }),
  receipt: (receipt: string) => post<TaskResult>("receipt", { receipt }),
  detail: (key: TaskRef, signal?: AbortSignal) => post<TaskResult>("detail", taskRef(key), signal),
  control: (key: TaskRef, operation: ResearchAction) => post<TaskResult>(operation, taskRef(key)),
  locate: (key: TaskRef, claimId: string, index: number, signal?: AbortSignal) =>
    post<LocatedQuote>("locate", { ...taskRef(key), claimId, index }, signal),
};

export function researchError(error?: string) {
  switch (error) {
    case "research_invalid": return "请核对材料、额度和截止时间。";
    case "research_stale": return "任务、材料或模型已变化，请重新核对。";
    case "research_receipt_conflict": return "回执与委托不一致，请先在工作台核对已有任务。";
    case "research_blocked": return "宿主已阻止此操作，请检查当前权限和限制。";
    case "research_unavailable": return "研究服务暂不可用，请核对本机服务、模型与 Vault 设置。";
    default: return "此内容已不可用，请重新核对读取权限和材料版本。";
  }
}
