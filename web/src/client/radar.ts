import { reqJson } from "./request";

export type RadarKind = "rss" | "search_query" | "grok_imap" | "web_sentinel";
export type RadarSourceView = { source_id: string; kind: RadarKind; name: string; url_or_query: string;
  watch_rule: string | null; interval_minutes: number; consecutive_failures: number; enabled: number; last_checked_at: number | null;
  last_content_hash: string | null; last_triggered_at: number | null; lastError?: string | null };
export type RadarSourceForm = { kind: RadarKind; name: string; target: string; watchRule: string; intervalMinutes: number };
export const radarApi = {
  inbox: () => reqJson<{ ok: boolean; imports?: { id: string; title: string; ready: boolean }[]; briefing?: { date: string; path: string; costMu: number;
    highlights: Array<{ itemId: string; title: string; url: string | null; summary: string; topics: string[] }> };
    alerts: Array<{ itemId: string; title: string; reason: string; evidence: string; url: string; at: number }> }>("/api/v3/radar/inbox"),
  sources: () => reqJson<{ ok: boolean; sources: RadarSourceView[] }>("/api/v3/radar/sources"),
  save: (fields: Partial<RadarSourceForm> & { enabled?: boolean }, id?: string) =>
    reqJson<{ ok: boolean; error?: string }>("/api/v3/radar/sources" + (id ? "/" + encodeURIComponent(id) : ""),
      { method: id ? "PATCH" : "POST", body: JSON.stringify(fields) }),
  remove: (id: string) => reqJson<{ ok: boolean }>("/api/v3/radar/sources/" + encodeURIComponent(id), { method: "DELETE" }),
  refreshBriefing: () => reqJson<{ ok: boolean }>("/api/v3/radar/briefing/refresh", { method: "POST" }),
  pull: (id: string) => reqJson<{ ok: boolean; state?: string; error?: string }>("/api/v3/radar/sources/" + encodeURIComponent(id) + "/pull", { method: "POST" }),
  focus: () => reqJson<{ ok: boolean; prompt?: string }>("/api/v3/radar/grok-focus-prompt"),
};
