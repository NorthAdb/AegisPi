import { SelectField } from "../components/SelectField";
import { Button } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { cognitiveApi, type CaptureMode, type CognitiveItemView, type CognitiveView } from "../client/api";

export const VERDICT_LABELS: Record<string, string> = {
  must_read: "必读",
  worth_reading: "值得读",
  skim: "略读",
  summary_only: "看摘要",
  skip: "跳过",
};

export const VERDICT_TONES: Record<string, "accent" | "positive" | "caution" | "muted"> = {
  must_read: "accent",
  worth_reading: "accent",
  skim: "muted",
  summary_only: "caution",
  skip: "muted",
};

export const RELATION_LABELS: Record<string, string> = {
  supports: "内容相关 · 非实测结论",
  repeats: "重复",
  contradicts: "冲突",
};

export const PROGRESS_LABELS = {
  QUEUED: "排队中",
  FETCHING: "归档中",
  TRIAGING: "消化中",
  LINKING: "关联与编译中",
  READY: "已消化",
  FAILED: "处理失败",
} as const;

export function itemProgress(item: CognitiveItemView) {
  if (item.compileRequested) return "编译中";
  if (!item.errorCode) return PROGRESS_LABELS[item.status];
  if (item.errorCode === "cognitive_disclosure_required") return item.rawPath ? "已归档 · 仅本地" : "仅本地";
  if (item.status === "FAILED" && item.rawPath) return item.triage ? "已归档 · 关联未完成" : "已归档 · 摘要未完成";
  if (item.status !== "READY") return PROGRESS_LABELS[item.status];
  if (item.errorCode === "cognitive_link_unavailable") return "已消化 · 关联跳过";
  if (item.errorCode === "cognitive_cancelled") return "已取消";
  return item.triage ? "已消化 · 编译未完成" : "已归档 · 处理未完成";
}

export function itemError(item: CognitiveItemView) {
  if (!item.errorCode) return "";
  if (item.status === "READY" && item.triage && ["cognitive_model_output_invalid", "cognitive_model_json_invalid"].includes(item.errorCode)) {
    return "原文已归档，阅读要点已保留。模型返回的提案格式不符合要求，请核对原文后重新编译。";
  }
  return ITEM_ERROR_LABELS[item.errorCode] ?? "处理未完成，请检查来源后重试。";
}

export const ITEM_ERROR_LABELS: Record<string, string> = {
  cognitive_compile_failed: "未生成 Wiki 提案。请核对原文是否有明确结论、完整条件及可用标题，再重新编译。",
  cognitive_scheduling_failed: "后台任务中断，未能完成处理，请检查运行状态。",
  cognitive_cancelled: "整理已取消，未生成新提案。",
  cognitive_link_unavailable: "跨库关联暂时跳过（未影响主消化结果）",
  cognitive_model_json_invalid: "模型返回的 JSON 无法解析，自动重试后仍未成功。",
  cognitive_model_output_invalid: "摘要字段、长度或评分不符合要求。可直接选择已安全归档的原文进行研究。",
  cognitive_model_unavailable: "模型连接暂时不可用。",
  cognitive_model_incomplete: "模型回复不完整，请检查输出上限。",
  cognitive_injection_quarantined: "资料已隔离，禁止自动处理。",
  cognitive_disclosure_required: "该原典限制发送给模型（仅限本地阅读）。",
  web_timeout: "网页响应超时，请稍后重试。",
  web_request_failed: "无法连接网页，请检查网络和网址。",
  duplicate_content: "已收录相同的正文，请查看已有资料。",
  capture_web_unavailable: "暂时无法获取原文网页，可手动粘贴正文。",
};

export const PROPOSAL_STATE_LABELS = {
  PENDING: "待审阅",
  APPLIED: "已落盘",
  CONFLICT_SAVED: "冲突已存副本",
  REJECTED: "已拒绝",
  SUPERSEDED: "已失效",
  NEEDS_REVIEW: "待核查",
  WRITING: "正在写入",
  UNKNOWN: "结果待核对",
} as const;

export const COGNITIVE_VIEW_LABELS: Record<CognitiveView, string> = {
  active: "待处理",
  all: "全部",
  failed: "失败与隔离",
  dismissed: "已忽略",
};

const CAPTURE_ERROR_LABELS: Record<string, string> = {
  capture_count_invalid: "请提交 1–20 条内容。",
  capture_size_invalid: "粘贴内容超过大小限制。",
  invalid_web_url: "链接格式无效。",
  capture_vault_binding_changed: "该条目已归档至先前配置的 Vault。",
};

export function CaptureComposer({
  canCapture,
  onSubmitted,
  onClose,
}: {
  canCapture: boolean;
  onSubmitted: (message: string) => void;
  onClose?: () => void;
}) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<CaptureMode>("auto");
  const [preview, setPreview] = useState<string>();
  const [feedback, setFeedback] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setPreview(undefined);
    if (!canCapture || !text.trim()) return;
    let current = true;
    const timer = window.setTimeout(() => {
      void cognitiveApi.capture(text, true, mode).then(({ data }) => {
        if (current) setPreview(data.ok ? "已识别 " + data.count + " 条内容，其中 " + data.links + " 条网页链接" : undefined);
      }).catch(() => {});
    }, 300);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, mode, canCapture]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (!submitting && event.key === "Escape" && !event.defaultPrevented &&
          !document.querySelector("dialog[open], [role=dialog]")) onClose?.();
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose, submitting]);

  return (
    <div onKeyDown={event => { if (event.key === "Escape" && !submitting) { event.stopPropagation(); onClose?.(); } }} data-capture-drawer className="mx-3 my-2 rounded-xl border border-line bg-canvas p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="batch-paste" className="text-xs font-semibold text-ink">批量投递资料</label>
        {onClose && (
          <Button hierarchy="tertiary" type="button" aria-label="收起投递框" onClick={onClose}
            className="text-xs text-muted px-2 py-1 rounded-md">
            收起
          </Button>
        )}
      </div>
      <form
        className="space-y-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (submitting || !canCapture || !text.trim()) return;
          setSubmitting(true);
          setFeedback("");
          void cognitiveApi.capture(text, false, mode).then(({ data }) => {
            if (!data.ok) {
              setFeedback(CAPTURE_ERROR_LABELS[data.error ?? ""] ?? "投递失败，请检查内容与 Vault 设置。");
              return;
            }
            const duplicates = data.items!.filter((item) => item.duplicate).length;
            setFeedback(`已接收 ${data.items!.length - duplicates} 条，去重 ${duplicates} 条。`);
            setText("");
            setPreview(undefined);
            onSubmitted("已接收 " + (data.items!.length - duplicates) + " 条，去重 " + duplicates + " 条，提交失败 0 条。后台处理结果请查看列表。");
          }).catch(() => {
            setFeedback("网络中断，投递结果未确认，请先刷新列表再决定是否重试。");
          }).finally(() => setSubmitting(false));
        }}
      >
        <textarea
          id="batch-paste"
          rows={3}
          value={text}
          onChange={(event) => { setFeedback(""); setText(event.target.value); }}
          disabled={!canCapture}
          placeholder={mode === "note" ? "粘贴一篇笔记，保留段落和文内链接。" : "粘贴微信链接、文字摘录或早报。用空行分隔多条内容。"}
          className="w-full rounded-lg border border-line bg-surface p-2.5 text-xs text-ink focus:border-accent focus:outline-none"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            hierarchy="primary"
            type="submit"
            data-action="submit-capture"
            disabled={!canCapture || !text.trim() || submitting}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold"
          >
            {submitting ? "投递中…" : "投递"}
          </Button>
          <SelectField
            aria-label="导入模式"
            className="rounded-lg border border-line bg-surface px-2 py-1 text-xs text-ink"
            value={mode}
            onChange={(event) => { setFeedback(""); setMode(event.target.value as CaptureMode); }}
          >
            <option value="auto">自动识别</option>
            <option value="briefing">作为早报导入</option>
            <option value="note">作为单篇笔记投递</option>
            <option value="batch">普通批量投递</option>
          </SelectField>
          <span role="status" className="text-xs text-muted">
            {!canCapture ? "绑定 Vault 并启用标准信任档后可投递。" : feedback || preview}
          </span>
        </div>
      </form>
    </div>
  );
}
