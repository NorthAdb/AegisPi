import { useEffect, useRef } from "react";
import { currentSession, reqJson } from "./request";

export const sourceLabels = { conversation: "对话", material: "资料", wiki: "知识修订", watch: "关注", research: "研究" };
export type SourceKind = keyof typeof sourceLabels;
export type ProjectSource = { kind: SourceKind; id: string; title: string; version: string; excerpt: string };
export type SourceLink = ProjectSource & { linkId: string; linkedAt: number;
  activities?: Array<{ label: string; at: number; version: string }> };
export type Impact = {
  impactId: string; entryId: string; level: number; reason: string; quote: string; title: string;
  version: string; startByte: number; endByte: number; createdAt: number; linkId: string;
};
export type Summary = { vaultUnavailable?: boolean; projectId: string; name: string; goal: string; revision: number; status: "active" | "archived" };

export async function projectPost<T>(action: string, body: unknown, signal?: AbortSignal) {
  const session = currentSession();
  const timeout = AbortSignal.timeout(action === "quote" ? 35000 : 15000);
  const { data, status } = await reqJson<T & { ok: boolean }>("/api/projects/" + action, {
    method: "POST", cache: "no-store", body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (session !== currentSession()) throw 401;
  if (!data.ok) {
    const error = (data as { error?: string }).error;
    if (error === "project_vault_mismatch" || error === "source_changed" || error === "already_linked" || error === "impact_changed") throw error;
    throw status;
  }
  return data;
}

const channelName = "aegis-project-refresh";
export function projectsChanged() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage(null);
  channel.close();
}

// Only invalidations cross tabs. Reload through the current session on each return.
export function useProjectRefresh(refresh: () => void, hide: () => void) {
  const callbacks = useRef({ refresh, hide });
  callbacks.current = { refresh, hide };
  useEffect(() => {
    const channel = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(channelName);
    const update = () => document.hidden || !navigator.onLine ? callbacks.current.hide() : callbacks.current.refresh();
    const events = ["online", "offline", "focus", "pageshow", "pagehide"];
    for (const name of events) window.addEventListener(name, update);
    document.addEventListener("visibilitychange", update);
    channel?.addEventListener("message", update);
    const timer = setInterval(update, 20000);
    return () => {
      clearInterval(timer);
      channel?.close();
      for (const name of events) window.removeEventListener(name, update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
}

export function sourceRef({ kind, id, version }: ProjectSource) { return { kind, id, version }; }
export function searchSources(filter: { kind: SourceKind; exactId: string } | { kind: SourceKind; query: string; offset: number }) {
  return projectPost<{ sources: ProjectSource[] }>("search", filter);
}
