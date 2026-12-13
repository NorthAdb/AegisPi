import { useEffect, useRef, useState } from "react";
import { cognitiveApi, type WikiProposalView, type WikiReviewView } from "../client/api";

type Review = { key: string; detail: WikiReviewView; ref: string | null; expires: number };

// Review references live only for the current detail view. A list refresh,
// session change or navigation must invalidate in-flight responses too.
export function useWikiReview(row: WikiProposalView | null, context: string, refresh: () => void,
  toast: (message: string) => void) {
  const key = JSON.stringify([context, row?.id, row?.status]);
  const serial = useRef(0);
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<Review>();
  const current = review?.key === key ? review : undefined;
  useEffect(() => {
    setReview(undefined);
    return () => { serial.current++; };
  }, [key]);
  useEffect(() => {
    if (!current) return;
    const timer = window.setTimeout(() => {
      setReview(undefined);
      toast("本次审阅已过期，请重新核对依据。");
    }, Math.max(0, current.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [current, toast]);

  async function open() {
    if (!row || busy || writing.current) return;
    const request = ++serial.current;
    const expires = Date.now() + 15 * 60_000;
    setBusy(true);
    setReview(undefined);
    try {
      const { data } = await cognitiveApi.review(row.id);
      if (request !== serial.current) return;
      const detail = data.proposal;
      if (!data.ok || detail?.id !== row.id || detail.status !== row.status ||
          detail.path !== row.path || detail.diff !== row.diff || Date.now() >= expires) {
        refresh();
        toast("提案或访问权限已变化，请重新选择。");
        return;
      }
      setReview({ key, detail, ref: detail.canApply && detail.status === "PENDING" ? data.reviewRef : null, expires });
    } catch {
      if (request === serial.current) toast("暂时无法读取依据，请重新打开。");
    } finally { setBusy(false); }
  }

  const canApply = row?.status === "PENDING" && (row.originKind === "lint" ||
    Boolean(current?.ref && current.expires > Date.now()));
  async function decide(action: "apply" | "reject" | "rebuild") {
    if (!row || writing.current || busy || (action === "apply" && !canApply)) return;
    if (action === "apply" && current && Date.now() >= current.expires) {
      setReview(undefined);
      toast("请重新核对依据。");
      return;
    }
    writing.current = true;
    serial.current++;
    setBusy(true);
    setReview(undefined);
    try {
      if (action === "rebuild") {
        const result = await cognitiveApi.rebuild(row.id);
        toast(result.data.ok ? "已请求重新编译，完成后请核对最新修订。" : "暂时无法重建，请检查来源和任务状态。");
        return;
      }
      const { data } = await cognitiveApi.decide(row.id, action, action === "apply" ? current?.ref ?? undefined : undefined);
      if (!data.ok || data.proposal?.id !== row.id) {
        toast(data.error === "wiki_revision_unknown" ? "写入结果待核对。请先检查原页，勿重复提交。" :
          "当前修订已失效或不可用，请重新核对。");
        return;
      }
      toast(data.proposal.status === "REJECTED" ? "已拒绝提案，原页未改动。" :
        data.proposal.status === "CONFLICT_SAVED" ? "原页已被手改，提案另存为冲突副本。" : "修订已写入 Wiki。");
    } catch {
      toast("未收到操作回执，请先核对最新状态。");
    } finally {
      writing.current = false;
      setBusy(false);
      refresh();
    }
  }
  return { detail: current?.detail, canApply, busy, open, decide };
}
