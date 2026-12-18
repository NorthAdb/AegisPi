import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import { createCognitiveStore, type CognitiveBriefing, type CognitiveItem, type CognitiveOwner, type RadarSource } from "../../governance/cognitive-store.ts";
import { classifyVaultPrivacy } from "../../governance/vault-privacy.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { scanMemoryText } from "../../governance/scanner.ts";
import { validateWebAddress, WebReadError, type WebHttpFixture } from "../web/http.ts";
import { cleanWebText, clipWebText } from "../web/reader.ts";
import { canonicalCaptureUrl, type CaptureEntry } from "./capture.ts";
import type { createWikiStore } from "./wiki-store.ts";
import type { createVaultWriter } from "./vault-writer.ts";

export const radarKinds = ["rss", "search_query", "grok_imap", "web_sentinel"] as const;
export const radarDayMs = 24 * 60 * 60 * 1000;
type Highlight = { itemId: string; title: string; url: string | null; summary: string; topics: string[] };
type Knowledge = ReturnType<typeof createWikiStore>;

export function requireRadarText(value: string, guard: (value: string) => void) {
  guard(value);
  if (!scanMemoryText(value, { capacityChars: 192 * 1024 }).clean) throw new Error("radar_content_blocked");
}

export function radarCapture(input: { title: string; url: string; description: string }, guard: (value: string) => void): CaptureEntry {
  requireRadarText([input.title, input.url, input.description].join("\n"), guard);
  const url = input.url ? canonicalCaptureUrl(input.url) : null;
  if (classifyVaultPrivacy(input.description) !== "normal") throw new Error("radar_content_blocked");
  const title = clipWebText(cleanWebText(input.title).text || (url ? new URL(url).hostname : "Radar"), 512);
  const text = clipWebText([title, cleanWebText(input.description).text].filter(Boolean).join("\n\n"), 32 * 1024);
  requireRadarText([title, url, text].join("\n"), guard);
  return { title, url, text, hash: sha256Hex(text) };
}

export async function configureRadarSource(raw: unknown, guard: (value: string) => void,
  previous?: RadarSource, fixture?: WebHttpFixture): Promise<RadarSource> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("radar_source_invalid");
  const fields = raw as Record<string, unknown>;
  const kind = radarKinds.find((kind) => kind === (fields.kind ?? previous?.kind));
  const field = (value: unknown, max: number): string => {
    if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/u.test(value)) {
      throw new Error("radar_source_invalid");
    }
    requireRadarText(value, guard);
    return value.trim();
  };
  if (!kind) throw new Error("radar_source_invalid");
  const name = field(fields.name ?? previous?.name, 100);
  const interval = fields.intervalMinutes ?? previous?.interval_minutes ?? 60;
  if (typeof interval !== "number" || !Number.isInteger(interval) || interval < 1 || interval > 1440) {
    throw new Error("radar_source_invalid");
  }
  const enabled = fields.enabled ?? (previous ? Boolean(previous.enabled) : true);
  if (typeof enabled !== "boolean") throw new Error("radar_source_invalid");
  const input = kind === "grok_imap" ? "" :
    field(fields.target ?? previous?.url_or_query, kind === "search_query" ? 600 : 2048);
  let target = input;
  if (kind === "rss" || kind === "web_sentinel") {
    try {
      target = canonicalCaptureUrl(input);
      if (target !== previous?.url_or_query || kind !== previous.kind || enabled && !previous.enabled) {
        await validateWebAddress(new URL(target), false, fixture);
      }
    } catch (error) {
      if (error instanceof WebReadError && ["web_address_blocked", "invalid_web_url"].includes(error.message)) {
        throw new Error("radar_url_private_blocked");
      }
      throw new Error("radar_dns_unavailable");
    }
  }
  const rule = kind === "web_sentinel" ? field(fields.watchRule ?? previous?.watch_rule, 1000) : null;
  const changed = kind !== previous?.kind || target !== previous.url_or_query || rule !== previous.watch_rule;
  return {
    source_id: previous?.source_id ?? randomUUID(), kind, name, url_or_query: target, watch_rule: rule,
    interval_minutes: interval, enabled: Number(enabled), last_checked_at: changed ? null : previous.last_checked_at,
    last_content_hash: changed ? null : previous.last_content_hash,
    last_triggered_at: changed ? null : previous.last_triggered_at, consecutive_failures: changed ? 0 : previous.consecutive_failures,
  };
}

export function recordRadarCheck(db: DatabaseSync, owner: CognitiveOwner, source: RadarSource, now: number,
  result: { hash: string; triggered?: boolean } | null) {
  const store = createCognitiveStore(db);
  withImmediateTx(db, () => {
    if (canonicalJson(store.getRadarSource(owner, source.source_id) ?? null) !== canonicalJson(source)) throw new Error("radar_source_changed");
    store.putRadarSource(owner, {
      ...source, last_checked_at: now, last_content_hash: result?.hash ?? source.last_content_hash,
      last_triggered_at: result?.triggered ? now : source.last_triggered_at,
      consecutive_failures: result ? 0 : source.consecutive_failures + 1,
    });
    if (!result && !source.consecutive_failures) writeAuditEvent(db, {
      entityType: "radar_source", entityId: source.source_id,
      eventKey: "failure:" + now, eventType: "radar_source_failure_notified", occurredAt: now,
      details: { principalId: owner.principalId, scopeId: owner.scopeId },
    });
  });
}

export function briefingMarkdown(date: string, items: Highlight[]) {
  const inline = (text: string) => text.replace(/[\r\n]+/g, " ").replace(/[\\<>&`*_\[\]#!|]/g, "\\$&");
  return "# 今日早报 · " + date + "\n\n" + items.map(({ itemId, title, url, summary, topics }) =>
    "## " + inline(title) + "\n\n" + inline(summary) + "\n\n" +
    (topics.length ? "主题：" + topics.map(inline).join("、") + "\n\n" : "") +
    (url ? "来源：<" + url.replaceAll(">", "%3E").replaceAll("<", "%3C") + ">\n\n" : "") +
    "资料编号：" + inline(itemId) + "\n"
  ).join("\n");
}

export function createRadarBriefing(options: {
  db: DatabaseSync; owner: CognitiveOwner; wiki: Knowledge; writer: ReturnType<typeof createVaultWriter>;
  profile: () => string; sentinelIds: (now: number) => string[]; guard: (value: string) => void; assertActive: () => void;
  include: (item: CognitiveItem) => boolean;
  record: (briefing: CognitiveBriefing) => void;
  analyze: (prompt: string, data: unknown) => Promise<{ value: unknown; costMu: number }>;
}) {
  const { db, owner, wiki, writer } = options;
  const store = createCognitiveStore(db);
  const get = (date: string) => {
    const briefing = store.getBriefing(owner, date);
    return briefing?.briefing_id.startsWith(owner.vaultBinding + ":") ? briefing : undefined;
  };
  function publish(briefing: CognitiveBriefing) {
    const items = JSON.parse(briefing.highlights_json) as Highlight[];
    const markdown = briefingMarkdown(briefing.date_key, items);
    options.guard(markdown);
    if (wiki.optional(briefing.rel_path)?.contentDigest === sha256Hex(markdown)) return;
    const row = db.prepare(`SELECT json_extract(details_json, '$.base') AS base FROM audit_events
      WHERE entity_type = 'radar_briefing' AND entity_id = ? ORDER BY seq DESC LIMIT 1`).get(briefing.briefing_id);
    const base = typeof row?.base === "string" ? row.base : null;
    const current = wiki.optional(briefing.rel_path);
    if ((current?.contentDigest ?? null) !== base) throw new Error("radar_briefing_conflict");
    if (writer.write({ relPath: briefing.rel_path, content: markdown, expectedBaseSha256: base }).outcome !== "WRITTEN") {
      throw new Error("radar_briefing_conflict");
    }
  }
  return {
    get,
    async generate(date: string, now: number, scheduled = false) {
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new Error("radar_date_invalid");
      options.assertActive();
      const previous = get(date);
      if (!previous && store.getBriefing(owner, date)) throw new Error("vault_binding_changed");
      if (previous) publish(previous);
      const highlights = previous ? JSON.parse(previous.highlights_json) as Highlight[] : [];
      const seen = new Set(highlights.map((entry) => entry.url ?? entry.itemId));
      const candidates: Omit<Highlight, "topics">[] = [];
      const limit = Math.max(0, 20 - highlights.length);
      for (let offset = 0; candidates.length < limit; offset += 100) {
        const items = store.recentRadarItems(owner, now - radarDayMs, now, offset);
        for (const item of items) {
          const key = item.canonical_url ?? item.item_id;
          if (seen.has(key) || !options.include(item)) continue;
          seen.add(key);
          const triage = JSON.parse(item.triage_json ?? "{}") as { takeaways?: string[] };
          candidates.push({ itemId: item.item_id, title: item.title, url: item.canonical_url,
            summary: clipWebText(triage.takeaways?.join(" ") ?? item.title, 500) });
          if (candidates.length === limit) break;
        }
        if (items.length < 100) break;
      }
      const hitIds = JSON.stringify(options.sentinelIds(now));
      if (!candidates.length) {
        if (previous && previous.sentinel_hits_json !== hitIds) {
          db.prepare(`UPDATE cognitive_briefings SET sentinel_hits_json = ?
            WHERE principal_id = ? AND scope_id = ? AND briefing_id = ?`)
            .run(hitIds, owner.principalId, owner.scopeId, previous.briefing_id);
        }
        return previous;
      }
      const data = { index: wiki.indexText(), profile: options.profile(), candidates };
      // Reserve one automatic attempt per daily selection before dispatch.
      // A lost receipt, restart or malformed response must not trigger a
      // minute-by-minute paid retry. An explicit refresh can try again.
      const firstAttempt = writeAuditEvent(db, {
        entityType: "radar_briefing_attempt",
        entityId: sha256Hex(JSON.stringify([owner.principalId, owner.scopeId, owner.vaultBinding, date])),
        eventKey: sha256Hex(JSON.stringify(candidates.map(item => item.itemId).sort())),
        eventType: "radar_briefing_attempted", occurredAt: now,
      });
      if (scheduled && !firstAttempt) return previous;
      const output = await options.analyze(
        'Rank candidates by relevance to the owner context. Write summaries and topics in Simplified Chinese. Return {"highlights":[{"itemId":"exact candidate id","summary":"plain text","topics":["topic"]}]}.',
        data,
      );
      options.assertActive();
      const result = output.value as { highlights?: unknown } | null;
      if (!Array.isArray(result?.highlights) || !result.highlights.length || result.highlights.length > candidates.length) {
        throw new Error("radar_briefing_invalid");
      }
      const remaining = new Map(candidates.map((candidate) => [candidate.itemId, candidate]));
      const ranked = result.highlights.map((row: { itemId?: string; summary?: unknown; topics?: unknown }): Highlight => {
        const item = typeof row?.itemId === "string" ? remaining.get(row.itemId) : undefined;
        if (!item || typeof row.summary !== "string" || !row.summary.trim() || row.summary.length > 600 ||
          !Array.isArray(row.topics) || row.topics.length > 5 || !row.topics.every((topic) => typeof topic === "string" && topic.length <= 80)) {
          throw new Error("radar_briefing_invalid");
        }
        remaining.delete(item.itemId);
        return { ...item, summary: row.summary, topics: row.topics as string[] };
      });
      const entries = [...highlights, ...ranked, ...Array.from(remaining.values(), (item) => ({ ...item, topics: [] }))];
      const briefing: CognitiveBriefing = {
        briefing_id: previous?.briefing_id ?? owner.vaultBinding + ":" + randomUUID(), date_key: date,
        rel_path: "briefings/" + date + "-morning.md", highlights_json: JSON.stringify(entries),
        matched_topics_json: JSON.stringify([...new Set(entries.flatMap(({ topics }) => topics))]),
        sentinel_hits_json: hitIds, cost_mu: (previous?.cost_mu ?? 0) + output.costMu,
        created_at: previous?.created_at ?? now,
      };
      const base = previous ? sha256Hex(briefingMarkdown(date, highlights)) : null;
      withImmediateTx(db, () => {
        if (get(date)?.highlights_json !== previous?.highlights_json) throw new Error("radar_briefing_changed");
        options.record(briefing);
        if (previous) db.prepare(`UPDATE cognitive_briefings SET highlights_json = ?, matched_topics_json = ?, sentinel_hits_json = ?, cost_mu = ?
          WHERE principal_id = ? AND scope_id = ? AND briefing_id = ?`)
          .run(briefing.highlights_json, briefing.matched_topics_json, hitIds, briefing.cost_mu, owner.principalId, owner.scopeId, briefing.briefing_id);
        else if (!store.putBriefing(owner, briefing)) throw new Error("radar_briefing_changed");
        writeAuditEvent(db, { entityType: "radar_briefing", entityId: briefing.briefing_id,
          eventKey: sha256Hex(briefing.highlights_json), eventType: "radar_briefing_publish", occurredAt: now,
          details: { principalId: owner.principalId, scopeId: owner.scopeId, base } });
      });
      publish(briefing);
      return briefing;
    },
  };
}
