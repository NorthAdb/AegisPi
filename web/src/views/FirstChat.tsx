import { useEffect, useRef, useState } from "react";
import { Button, TextArea } from "@earendil-works/elanor-react";
import { api, chatAdmission } from "../client/api";
import { TaskFacts } from "../components/TaskFacts";
import { currentSession } from "../client/request";
import { chatFingerprint, draftKey, forgetRetry, readDraft, rememberRetry, retries, writeDraft } from "../client/tab-drafts";
import { projectPost, useProjectRefresh, type Summary } from "../client/projects";

export function RecentProjects({ open,compact }: { compact?:boolean;open: (id: string) => void }) {
  const [items, setItems] = useState<Summary[]>([]);
  const version = useRef(0);
  function hide() { version.current++; setItems([]); }
  function load() {
    const token = ++version.current;
    void projectPost<{ projects: Summary[] }>("list", {}).then(({ projects }) => {
      if (token === version.current) setItems(projects.filter(p => p.status === "active").slice(0, 2));
    }).catch(() => { if (token === version.current) hide(); });
  }
  useEffect(() => { load(); return hide; }, []);
  useProjectRefresh(load, hide);
  if (!items.length) return null;
  if (compact) return <div aria-label="最近项目">{items.map(p=>
    <button type="button" className="thread-link" data-recent-project key={p.projectId} onClick={()=>open(p.projectId)}>
      <small>项目</small><span>{p.name}</span>
    </button>)}</div>;
  return <section aria-label="我的项目" className="grid gap-2 sm:grid-cols-2">
    {items.map(p => <button type="button" key={p.projectId} onClick={() => open(p.projectId)}
      className="btn-framed min-w-0 rounded-lg p-3 text-left hover:text-accent">
      <strong className="block truncate text-sm text-ink">{p.name}</strong>
      <span className="block truncate text-xs text-muted">{p.goal || "查看项目"}</span>
    </button>)}
  </section>;
}

export function FirstChat({ value, change, principal, epoch, disabled, open, settings }: {
  value: string; change: (value: string, expected?: string) => void;
  principal: string; epoch: string;
  disabled: boolean; open: (id: string) => void; settings?: () => void;
}) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [setup, setSetup] = useState(false);
  const key = draftKey(principal, epoch, "new", "retry");
  const input = draftKey(principal, epoch, "new", "chat");
  const pending = retries(key).filter(r=>r.conversation);
  const content = value.trim();
  const blocked = busy || disabled || !principal || !epoch || !content;
  async function send() {
    if (blocked || lock.current) return;
    lock.current = true;
    setBusy(true); setError(""); setSetup(false);
    const session = currentSession();
    try {
      const fingerprint = await chatFingerprint([content, []]);
      if (session !== currentSession()) return;
      const saved = retries(key).find(r=>r.fingerprint === fingerprint);
      const chatKey = saved?.key ?? "ui2-" + crypto.randomUUID();
      rememberRetry(key, saved ?? { key: chatKey, fingerprint });
      if (readDraft(input) === value) writeDraft(input,value);
      const { data, status } = await api.createConversation("router", undefined, { firstChatKey: chatKey, runtimeEpoch: epoch });
      if (session !== currentSession()) return;
      if (!data.ok || data.runtimeEpoch !== epoch || !data.conversationId) {
        const missing = data.error === "model_setup_required";
        setSetup(missing);
        setError(missing ? "请先配置可用模型。" : status === 401 ? "登录已失效，请重新登录。" :
          data.error === "creation_unconfirmed" ? "创建中断，请先在会话列表核对结果。原请求不会重复创建或发送。" :
          "会话创建结果待确认，请核对会话列表或用原消息重试。");
        return;
      }
      const id = data.conversationId;
      // Preserve the same admission key even if a list refresh opens the new conversation first.
      const retry = draftKey(principal, epoch, id, "retry");
      if (saved?.conversation && saved.conversation !== id) throw new Error("Conversation changed");
      rememberRetry(retry, { key: chatKey, fingerprint });
      rememberRetry(key,{key:chatKey,fingerprint,conversation:id});
      const response = await api.sendChat(id, { content, chatKey, runtimeEpoch: epoch });
      if (session !== currentSession()) return;
      const state = chatAdmission(response,chatKey,id,epoch);
      if (state !== "admitted") {
        if (state === "failed") {
          forgetRetry(retry,chatKey);
          forgetRetry(key,chatKey);
          const target = draftKey(principal,epoch,id,"chat");
          if (readDraft(input) === value && !readDraft(target)) {
            writeDraft(target,value);
            change("",value);
            open(id);
            return;
          }
        }
        setError(response.data?.message || (state === "failed" ? "首条消息未接纳，请在会话列表打开原对话。" : "对话已创建，请核对原任务的受理结果。"));
        return;
      }
      forgetRetry(retry,chatKey);
      forgetRetry(key,chatKey);
      if (readDraft(input) !== value) return;
      change("", value);
      open(id);
    } catch {
      setError("提交结果待确认。请恢复连接后先核对原任务和会话列表。");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return <div className="space-y-2 text-left">
    {!busy && pending.map(item=><div key={item.key}>
      <TaskFacts principal={principal} epoch={epoch} conversation={item.conversation!} latest={item.key} refresh={error}/>
      <Button type="button" hierarchy="secondary" onClick={()=>open(item.conversation!)}>打开原对话核对 · {item.key.slice(-8)}</Button>
    </div>)}
    <TextArea aria-label="首条消息" data-action="empty-chat-input" rows={3}
      placeholder="输入问题，Shift + Enter 换行" value={value} readOnly={busy}
      onChange={e => change(e.target.value)}
      onKeyDown={e => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
          e.preventDefault();
          void send();
        }
      }} />
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs text-muted" role="status">{error || "发送时自动新建对话"}</span>
      {setup && settings && <Button hierarchy="secondary" onClick={settings}>配置模型</Button>}
      <Button type="button" hierarchy="primary" disabled={blocked} data-action="empty-send-chat"
        onClick={() => void send()}>{busy ? "提交中…" : "发送"}</Button>
    </div>
  </div>;
}
