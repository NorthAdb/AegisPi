import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { subscribeAppEvents, type AppEvent } from "../client/events";
import type { HostResult } from "../client/request";

type SnapshotSource<T> = {
  events: readonly AppEvent[];
  active: (data: T) => boolean;
  error: (code?: string) => string;
  offline: string;
  unavailable: string;
  // Research requires an explicit refresh after denial. A watch can
  // recheck the parent record if one historical quote has disappeared.
  onDenied: "stop" | { recheck: string };
};

// A hint can only trigger a fresh host read. Never replay a command or
// restore old rows on reconnect, page restore or a change of selection.
export function useHostSnapshot<T>(
  source: SnapshotSource<T>,
  read: ((signal: AbortSignal) => Promise<{ data: HostResult<T> }>) | null,
) {
  const [snapshot, setSnapshot] = useState<T>();
  const [error, setError] = useState("");
  const [disconnected, setDisconnected] = useState(false);
  const controls = useRef<{ refresh: () => void; deny: () => void } | null>(null);
  const refresh = useCallback(() => controls.current?.refresh(), []);
  const deny = useCallback(() => controls.current?.deny(), []);

  useLayoutEffect(() => {
    setSnapshot(undefined);
    setError("");
    if (!read) return;
    let stopped = false;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    function stopRead() {
      window.clearTimeout(timer);
      controller?.abort();
    }
    function clear() {
      stopRead();
      setSnapshot(undefined);
    }
    const load = async () => {
      stopRead();
      if (stopped || document.hidden || !navigator.onLine) return;
      controller = new AbortController();
      const { signal } = controller;
      let delay = 5000;
      try {
        const { data } = await read(signal);
        if (signal.aborted) return;
        if (!data.ok) {
          stopped = source.onDenied === "stop";
          setSnapshot(undefined);
          setError(source.error(data.error));
          return;
        }
        setSnapshot(data);
        setError("");
        if (source.active(data)) delay = 1500;
      } catch {
        if (signal.aborted) return;
        setSnapshot(undefined);
        setError(source.unavailable);
      }
      timer = window.setTimeout(load, delay);
    };
    function reconnect() {
      if (stopped) return;
      clear();
      if (!navigator.onLine) setError(source.offline);
      else void load();
    }
    controls.current = {
      refresh() {
        if (source.onDenied !== "stop") return void load();
        stopped = false;
        setError("");
        reconnect();
      },
      deny() {
        clear();
        if (source.onDenied === "stop") {
          stopped = true;
          setError(source.error());
        } else {
          setError(source.onDenied.recheck);
          void load();
        }
      },
    };
    const hints = subscribeAppEvents(source.events, load);
    const opened = subscribeAppEvents(["open"], () => { setDisconnected(false); reconnect(); });
    const lost = subscribeAppEvents(["error"], () => { setDisconnected(true); reconnect(); });
    const events = new AbortController();
    const options = { signal: events.signal };
    document.addEventListener("visibilitychange", reconnect, options);
    window.addEventListener("pageshow", reconnect, options);
    window.addEventListener("pagehide", clear, options);
    window.addEventListener("online", reconnect, options);
    window.addEventListener("offline", reconnect, options);
    reconnect();
    return () => {
      stopped = true;
      controls.current = null;
      stopRead();
      events.abort();
      hints(); opened(); lost();
    };
  }, [source, read]);
  return { snapshot: read ? snapshot : undefined, error, disconnected, deny, refresh };
}
