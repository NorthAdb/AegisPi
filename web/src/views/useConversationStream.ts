import { useEffect, useRef, useState } from "react";
import { api, type ConversationSnapshot } from "../client/api";
import { clearConversationDrafts } from "../client/tab-drafts";

export function useConversationStream(
  principalId: string, conversationId: string | null, epoch: string,
  setChatError: (message: string | null) => void, setChatFeedback: (message: string | null) => void,
) {
  const [snapshot, setSnapshot] = useState<ConversationSnapshot | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const [sseStatus, setSseStatus] = useState("正在同步对话…");
  const selectionGenRef = useRef(0);
  const refresh = useRef<() => Promise<boolean>>(async () => false);

  useEffect(() => {
    if (!conversationId) { setSnapshot(null); return; }
    const id = conversationId;
    let stream: EventSource | undefined;
    let request: AbortController | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    function reconnect() {
      stream?.close();
      clearTimeout(retry);
      retry = setTimeout(() => void load(), delay);
      delay = Math.min(15000, delay * 2);
    }
    function stop() {
      clearTimeout(retry);
      selectionGenRef.current++;
      request?.abort();
      stream?.close();
    }

    async function load(): Promise<boolean> {
      stop();
      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      setSnapshot(null);
      setChatFeedback(null);
      setChatError(null);
      setSseStatus("加载快照...");
      const result = await api.getSnapshot(id, epoch, signal).catch(() => null);
      if (signal.aborted) return false;
      if (!result || result.status >= 500 || result.status === 429) {
        reconnect();
        setSseStatus("无法连接本机，正在重试…");
        setChatError("无法加载会话。连接恢复后可点「刷新快照」。");
        return false;
      }
      if (result.status !== 200 || !result.data?.conversationId) {
        if (result.status === 403 || result.status === 404) clearConversationDrafts(principalId, epoch, id);
        setSseStatus(`快照不可用 (${result.status})`);
        return false;
      }

      const snap = result.data;
      setClockOffset((snap.serverNow ?? Date.now()) - Date.now());
      setSnapshot(snap);
      let instance = snap.streamInstanceId;
      let lastSeq = snap.seq ?? 0;
      const qs = new URLSearchParams();
      if (epoch) qs.set("epoch", epoch);
      if (snap.cursor) qs.set("cursor", snap.cursor);
      const es = new EventSource(`/api/conversations/${encodeURIComponent(id)}/events?${qs}`);
      stream = es;
      setSseStatus("正在连接…");
      es.onopen = () => { if (!signal.aborted) { delay = 1000; setSseStatus("已连接"); } };
      es.onerror = () => { if (!signal.aborted) { setSseStatus("正在重新连接…"); reconnect(); } };
      es.addEventListener("resync", () => { if (!signal.aborted) void load(); });

      const update = (event: MessageEvent) => {
        if (signal.aborted) return;
        let incoming: ConversationSnapshot | undefined;
        try { incoming = JSON.parse(event.data)?.snapshot; }
        catch { return; }
        if (!incoming) return;
        const seq = incoming.seq ?? 0;
        if ((instance && incoming.streamInstanceId && instance !== incoming.streamInstanceId) ||
            (lastSeq > 0 && seq > lastSeq + 1)) {
          void load();
          return;
        }
        if (seq > 0 && seq <= lastSeq) return;
        lastSeq = seq;
        instance = incoming.streamInstanceId;
        setSnapshot(incoming);
      };
      for (const type of ["snapshot", "delta", "partial"]) es.addEventListener(type, update);
      return true;
    }

    refresh.current = load;
    void load();
    return () => {
      refresh.current = async () => false;
      stop();
    };
  }, [principalId, conversationId, epoch, setChatError, setChatFeedback]);

  return { clockOffset, snapshot, setSnapshot, sseStatus, selectionGenRef, reloadSnapshot: () => refresh.current() };
}
