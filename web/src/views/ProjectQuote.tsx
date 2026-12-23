import { useEffect, useRef, useState } from "react";
import { Button } from "@earendil-works/elanor-react";
import { projectPost, type Impact } from "../client/projects";

type Preview = { available: false } | { available: true; confirmation: string; decision: string; quote: string;
  destination: { provider: string; modelId: string; baseUrl: string } };

export function ProjectQuote({ projectId, impact, decision, close }: {
  projectId: string; impact: Impact; decision: string; close: () => void;
}) {
  const { impactId, linkId, quote } = impact;
  const [preview, setPreview] = useState<Preview>();
  const [message, setMessage] = useState("");
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const used = useRef(false);
  const sendingRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    let active = true;
    let confirmation: string | undefined;
    function cancel() {
      if (confirmation) void projectPost("quote", { cancel: confirmation }).catch(() => {});
      confirmation = undefined;
    }
    function stale() { if (active) setMessage("预览已失效，请关闭后重新核对来源和权限。"); }
    void projectPost<Preview>("quote", { projectId, impactId, linkId }).then(result => {
      if (result.available) confirmation = result.confirmation;
      if (!active) return cancel();
      if (result.available && (result.quote !== quote || result.decision !== decision)) return stale();
      setPreview(result);
    }).catch(stale);
    const timer = window.setTimeout(() => { if (!used.current) stale(); }, 120_000);
    return () => {
      active = false;
      window.clearTimeout(timer);
      sendingRequest.current?.abort();
      cancel();
    };
  }, [projectId, impactId, linkId, quote, decision]);

  async function send() {
    if (used.current || !preview?.available || message) return;
    used.current = true;
    const controller = new AbortController();
    sendingRequest.current = controller;
    setSending(true);
    try {
      const result = await projectPost<{ answer: string }>("quote",
        { projectId, impactId, linkId, confirm: preview.confirmation }, controller.signal);
      if (!controller.signal.aborted) setAnswer(result.answer);
    } catch {
      if (controller.signal.aborted) return;
      setMessage("未取得可显示的结果。请求可能已发出，请检查权限、来源和用量后重新预览。");
    } finally { if (!controller.signal.aborted) setSending(false); }
  }

  return <div role="region" aria-label="原句核对预览" className="project-quote">
    {message ? <p role="alert">{message}</p> : answer ? <>
      <strong>模型意见 · 仅供核对，未修改决定</strong>
      <p role="status" data-quote-answer>{answer}</p>
    </> : !preview ? <p role="status">正在本地复核来源…</p> : preview.available ? <>
      <strong>一次性核对 · {preview.destination.modelId}</strong>
      <small>{preview.destination.provider} · {preview.destination.baseUrl}</small>
      <p>只发送以下两段数据，不带对话历史。两分钟内有效，发送后无法撤回。</p>
      <div className="project-comparison">
        <div><small>决定正文</small><p>{preview.decision}</p></div>
        <div><small>证据原句</small><p>{preview.quote}</p></div>
      </div>
    </> : <p>仅本地核对。需可验证的普通归档资料、独立确认的决定及已授权的主模型。关注观察不外发。</p>}
    <div className="project-actions">
      {!answer && <Button hierarchy="secondary" data-quote-send disabled={!preview?.available || sending || !!message}
        onClick={send}>{sending ? "正在核对…" : "确认发送一次"}</Button>}
      <Button hierarchy="tertiary" onClick={close}>{sending ? "关闭并放弃查看" : "关闭预览"}</Button>
    </div>
  </div>;
}
