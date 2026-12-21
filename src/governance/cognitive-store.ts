import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { withImmediateTx } from "./db.ts";

export const cognitiveStatuses = ["QUEUED", "FETCHING", "TRIAGING", "LINKING", "READY", "FAILED"] as const;
export const cognitiveVerdicts = ["must_read", "worth_reading", "skim", "summary_only", "skip"] as const;
export const cognitiveSources = ["batch_paste", "url", "text", "radar", "sentinel", "grok_briefing"] as const;
export type CognitiveView = "active" | "dismissed" | "failed" | "all";
export type CognitiveStatus = typeof cognitiveStatuses[number];
export type CognitiveVerdict = typeof cognitiveVerdicts[number];
export type CognitiveSource = typeof cognitiveSources[number];
export type CognitiveOwner = { principalId: string; scopeId: string; vaultBinding: string };
export type CognitiveItem = {
  item_id: string; principal_id: string; scope_id: string; vault_binding: string;
  canonical_url: string | null; content_sha256: string | null; title: string; raw_rel_path: string | null;
  source_kind: CognitiveSource; status: CognitiveStatus; verdict: CognitiveVerdict | null;
  triage_json: string | null; critique_json: string | null; connections_json: string | null;
  injection_warnings_json: string; pi_conversation_id: string | null; pi_task_id: string | null;
  error_code: string | null; capture_text: string | null; compile_requested: number; fetched_at: number | null;
  created_at: number; updated_at: number; dismissed_at: number | null;
};
export type WikiProposal = {
  proposal_id: string; principal_id: string; scope_id: string; vault_binding: string;
  origin_kind: "ingest" | "lint"; origin_id: string; target_rel_path: string;
  base_content_sha256: string | null; proposed_content: string; unified_diff: string;
  wikilinks_json: string; index_summary: string;
  status: "PENDING" | "APPLIED" | "CONFLICT_SAVED" | "REJECTED" | "SUPERSEDED" | "NEEDS_REVIEW" | "WRITING" | "UNKNOWN";
  created_at: number; decided_at: number | null; conflict_rel_path: string | null;
};
export type RadarSource = {
  source_id: string; kind: "rss" | "web_sentinel" | "search_query" | "grok_imap";
  name: string; url_or_query: string; watch_rule: string | null; interval_minutes: number;
  last_content_hash: string | null; last_checked_at: number | null; last_triggered_at: number | null;
  consecutive_failures: number; enabled: number;
};
export type CognitiveBriefing = {
  briefing_id: string; date_key: string; rel_path: string; highlights_json: string;
  matched_topics_json: string; sentinel_hits_json: string; cost_mu: number; created_at: number;
};

const ownerWhere = "principal_id = ? AND scope_id = ? AND vault_binding = ?";
const activeWhere = "(status IN ('QUEUED','FETCHING','TRIAGING','LINKING') OR (status = 'READY' AND compile_requested = 1))";
const transitions: Record<CognitiveStatus, CognitiveStatus[]> = {
  QUEUED: ["FETCHING", "FAILED"], FETCHING: ["TRIAGING", "FAILED"],
  TRIAGING: ["LINKING", "FAILED"], LINKING: ["READY", "FAILED"], READY: [], FAILED: [],
};
const itemFields = ["content_sha256", "title", "raw_rel_path", "verdict", "triage_json", "critique_json",
  "connections_json", "injection_warnings_json", "pi_conversation_id", "pi_task_id", "error_code", "capture_text", "compile_requested", "fetched_at"] as const;
type ItemChanges = Partial<Pick<CognitiveItem, typeof itemFields[number]>>;
const ownerArgs = (owner: CognitiveOwner) => [owner.principalId, owner.scopeId, owner.vaultBinding] as const;

export function createCognitiveStore(db: DatabaseSync) {
  function page<T extends CognitiveItem | WikiProposal>(query: string, args: SQLInputValue[],
    key: "item_id" | "proposal_id", limit: number, offset: number, visible?: (row: T) => boolean): T[] {
    const order = " ORDER BY created_at DESC, " + key + " LIMIT ?";
    if (!visible) return db.prepare(query + order + " OFFSET ?").all(...args, limit, offset) as T[];
    // A visibility check can re-read local files and update their ledger.
    // Close each bounded SELECT before checking. Advance by the raw sort key,
    // but count only visible results toward either the offset or page size.
    const next = db.prepare(query + " AND (created_at < ? OR (created_at = ? AND " + key + " > ?))" + order);
    const rows: T[] = [];
    const batch = Math.max(16, Math.min(64, limit));
    let cursor: T | undefined;
    let skip = offset;
    while (rows.length < limit) {
      const raw: T[] = (cursor
        ? next.all(...args, cursor.created_at, cursor.created_at, "item_id" in cursor ? cursor.item_id : cursor.proposal_id, batch)
        : db.prepare(query + order).all(...args, batch)) as T[];
      for (const row of raw) {
        if (!visible(row)) continue;
        if (skip > 0) { skip--; continue; }
        rows.push(row);
        if (rows.length === limit) break;
      }
      if (raw.length < batch) break;
      cursor = raw[raw.length - 1]!;
    }
    return rows;
  }
  // Preserve both deduplication keys when a new network capture supersedes a failed one.
  function remember(item: CognitiveItem, note?: string) {
    db.exec("CREATE TABLE IF NOT EXISTS cognitive_capture_history(item_id TEXT PRIMARY KEY REFERENCES cognitive_items(item_id) ON DELETE CASCADE, url TEXT, digest TEXT, note TEXT)");
    db.prepare("INSERT OR IGNORE INTO cognitive_capture_history VALUES(?,?,?,?)")
      .run(item.item_id, item.canonical_url, item.content_sha256, note ?? null);
  }
  const getItem = (owner: CognitiveOwner, id: string) => db.prepare(
    "SELECT * FROM cognitive_items WHERE " + ownerWhere + " AND item_id = ?",
  ).get(...ownerArgs(owner), id) as CognitiveItem | undefined;
  // Historical fixtures open the v19 schema directly. Never require the v22
  // view to read them; M2 uses a separate writer, not v19's unique origin key.
  const revised = Number(db.prepare("PRAGMA user_version").get()?.user_version) >= 22;
  const proposalTable = revised ? "wiki_all_proposals" : "wiki_proposals";
  const getProposal = (owner: CognitiveOwner, id: string) => db.prepare(
    "SELECT * FROM " + proposalTable + " WHERE " + ownerWhere + " AND proposal_id = ?",
  ).get(...ownerArgs(owner), id) as WikiProposal | undefined;
  return {
    getItem, getProposal,
    note(item: CognitiveItem) {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='cognitive_capture_history'").get()) return;
      return db.prepare("SELECT note FROM cognitive_capture_history WHERE item_id=?").get(item.item_id)?.note;
    },
    getRadarSource(owner: Pick<CognitiveOwner, "principalId" | "scopeId">, id: string) {
      return db.prepare("SELECT * FROM radar_sources WHERE principal_id = ? AND scope_id = ? AND source_id = ?")
        .get(owner.principalId, owner.scopeId, id) as RadarSource | undefined;
    },
    recentRadarItems(owner: CognitiveOwner, since: number, until: number, offset = 0) {
      return db.prepare(`SELECT * FROM cognitive_items WHERE ${ownerWhere}
        AND source_kind IN ('radar','grok_briefing') AND status = 'READY'
        AND created_at > ? AND created_at <= ?
        ORDER BY created_at DESC, item_id LIMIT 100 OFFSET ?`)
        .all(...ownerArgs(owner), since, until, offset) as CognitiveItem[];
    },
    supplementOrigins(owner: CognitiveOwner, excerptId: string) {
      return db.prepare(`SELECT item_id FROM cognitive_items JOIN cognitive_supplements ON item_id=failed_item_id
        WHERE ${ownerWhere} AND excerpt_id=? ORDER BY cognitive_supplements.created_at, item_id`)
        .all(...ownerArgs(owner), excerptId).map(row => String(row.item_id));
    },
    originalLink(item: CognitiveItem) {
      if (item.canonical_url || item.status !== "FAILED") return item.canonical_url;
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='cognitive_capture_history'").get()) return null;
      // A later explicit recapture moves the URL to history. It stays a
      // display-only link, never a new fetch target or a fresh authority.
      const row = db.prepare(`SELECT url FROM cognitive_capture_history h JOIN cognitive_supplements s
        ON s.failed_item_id=h.item_id WHERE h.item_id=? LIMIT 1`).get(item.item_id);
      return typeof row?.url === "string" ? row.url : null;
    },
    byDigest(owner: CognitiveOwner, digest: string) {
      return db.prepare("SELECT * FROM cognitive_items WHERE " + ownerWhere + " AND content_sha256=?")
        .get(...ownerArgs(owner), digest) as CognitiveItem | undefined;
    },
    enqueue(owner: CognitiveOwner, input: { url: string | null; hash: string | null; title: string; text: string | null; kind: CognitiveSource; recapture?: boolean; note?: string; warnings?: readonly string[]; now?: number },
      supplement?: { failedId: string; verifiedId?: string }) {
      return withImmediateTx(db, () => {
        if (supplement) {
          const failed = getItem(owner, supplement.failedId);
          if (input.kind !== "text" || input.url || input.recapture || !input.hash || !input.text ||
              failed?.status !== "FAILED" || !failed.canonical_url || failed.raw_rel_path ||
              !["batch_paste","url"].includes(failed.source_kind) || failed.injection_warnings_json !== "[]")
            throw new Error("cognitive_item_not_ready");
        }
        function attach(id: string) {
          if (supplement) db.prepare(`INSERT INTO cognitive_supplements VALUES(?,?,?)
            ON CONFLICT(failed_item_id,excerpt_id) DO NOTHING`).run(supplement.failedId, id, input.now ?? Date.now());
        }
        const existing = db.prepare(
          "SELECT * FROM cognitive_items WHERE principal_id = ? AND scope_id = ? AND (canonical_url = ? OR content_sha256 = ?)",
        ).get(owner.principalId, owner.scopeId, input.warnings?.length ? null : input.url, input.hash) as CognitiveItem | undefined;
        if (existing) {
          if (existing.vault_binding !== owner.vaultBinding) throw new Error("capture_vault_binding_changed");
          if (supplement) {
            if (existing.item_id !== supplement.verifiedId || existing.status !== "READY" ||
                existing.injection_warnings_json !== "[]") throw new Error("cognitive_item_not_ready");
            attach(existing.item_id);
            return { item: existing, duplicate: true };
          }
          if (!input.recapture || existing.status !== "FAILED" || !existing.canonical_url ||
              !["batch_paste","url"].includes(existing.source_kind)) return { item: existing, duplicate: true };
          remember(existing);
          const priorNote = db.prepare("SELECT note FROM cognitive_capture_history WHERE item_id=?").get(existing.item_id)?.note;
          if (!input.note && typeof priorNote === "string") input = { ...input, note: priorNote };
          db.prepare("UPDATE cognitive_items SET canonical_url=NULL WHERE item_id=?").run(existing.item_id);
        }
        const id = randomUUID();
        const now = input.now ?? Date.now();
        db.prepare(`
          INSERT INTO cognitive_items (item_id, principal_id, scope_id, vault_binding, canonical_url, content_sha256,
            title, capture_text, source_kind, status, created_at, updated_at, injection_warnings_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?)
        `).run(id, ...ownerArgs(owner), input.warnings?.length ? null : input.url, input.hash, input.title, input.text, input.kind,
          now, now, JSON.stringify(input.warnings ?? []));
        const item = getItem(owner, id)!;
        if (input.note) remember(item, input.note);
        attach(id);
        return { item, duplicate: false };
      });
    },
    duplicateContent(owner: CognitiveOwner, hash: string, except: string) {
      return withImmediateTx(db, () => {
        const old = db.prepare("SELECT * FROM cognitive_items WHERE principal_id = ? AND scope_id = ? AND content_sha256 = ? AND item_id <> ?")
          .get(owner.principalId, owner.scopeId, hash, except) as CognitiveItem | undefined;
        const next = getItem(owner, except);
        if (!old || old.status !== "FAILED" || old.vault_binding !== owner.vaultBinding ||
            !next?.canonical_url || !["url","batch_paste"].includes(next.source_kind) ||
            !["url","batch_paste"].includes(old.source_kind) || !old.raw_rel_path) return old;
        remember(old);
        db.prepare("UPDATE cognitive_items SET content_sha256=NULL WHERE item_id=?").run(old.item_id);
        return undefined;
      });
    },
    listItems(owner: CognitiveOwner, filters: { status?: string; verdict?: string; sourceKind?: string; view?: CognitiveView;
      hideSkipped?: boolean; materialQuery?: string; offset: number; limit: number }, visible?: (item: CognitiveItem) => boolean) {
      const views = { active: "AND dismissed_at IS NULL", dismissed: "AND dismissed_at IS NOT NULL",
        failed: "AND status = 'FAILED' AND dismissed_at IS NULL", all: "" };
      const search = filters.materialQuery;
      const material = search === undefined ? "" : `AND raw_rel_path IS NOT NULL
        AND error_code IS NOT 'cognitive_injection_quarantined'
        AND (status = 'READY' OR (status = 'FAILED' AND injection_warnings_json = '[]'))
        AND (instr(lower(title), lower(?)) > 0 OR instr(lower(raw_rel_path), lower(?)) > 0 OR EXISTS (
          SELECT 1 FROM json_each(CASE WHEN json_valid(triage_json) THEN
            CASE WHEN json_type(triage_json,'$.takeaways')='array' THEN json_extract(triage_json,'$.takeaways') END
          END) AS point WHERE point.type='text' AND instr(lower(point.value),lower(?))>0))`;
      return page<CognitiveItem>(`
        SELECT * FROM cognitive_items WHERE ${ownerWhere} ${views[filters.view ?? "active"]}
          AND (? IS NULL OR status = ?) AND (? IS NULL OR verdict = ?) AND (? IS NULL OR source_kind = ?)
          ${filters.hideSkipped ? "AND verdict IS NOT 'skip'" : ""}
        ${material}`, [...ownerArgs(owner), filters.status ?? null, filters.status ?? null, filters.verdict ?? null,
        filters.verdict ?? null, filters.sourceKind ?? null, filters.sourceKind ?? null,
        ...(search === undefined ? [] : [search, search, search])], "item_id", filters.limit, filters.offset,
        search === undefined ? visible : item => {
          // A combined title/body scan can quarantine even when the individual warnings are empty.
          if (item.error_code === "cognitive_injection_quarantined") return false;
          try {
            const warnings: unknown = JSON.parse(item.injection_warnings_json);
            if (!Array.isArray(warnings) || warnings.some(w => typeof w !== "string")) return false;
          } catch { return false; }
          return visible?.(item) ?? true;
        });
    },
    dismiss(owner: CognitiveOwner, id: string, dismissed: boolean) {
      db.prepare("UPDATE cognitive_items SET dismissed_at = " + (dismissed ? "coalesce(dismissed_at, ?)" : "?") +
        " WHERE " + ownerWhere + " AND item_id = ?").run(dismissed ? Date.now() : null, ...ownerArgs(owner), id);
      return getItem(owner, id);
    },
    dismissSkipped(owner: CognitiveOwner) {
      return db.prepare("UPDATE cognitive_items SET dismissed_at = ? WHERE " + ownerWhere +
        " AND dismissed_at IS NULL AND verdict = 'skip'").run(Date.now(), ...ownerArgs(owner)).changes;
    },
    retry(owner: CognitiveOwner, id: string, reviewDigest?: string) {
      return db.prepare(`UPDATE cognitive_items SET status = 'QUEUED', updated_at = ?, error_code = ?,
        pi_task_id = NULL, dismissed_at = NULL WHERE ${ownerWhere} AND item_id = ? AND status = 'FAILED'
        AND (? IS NULL OR (content_sha256 = ? AND error_code = 'cognitive_injection_quarantined'))`)
        .run(Date.now(), reviewDigest ? 'review_png' : null, ...ownerArgs(owner), id, reviewDigest ?? null, reviewDigest ?? null).changes === 1;
    },
    recover(owner: CognitiveOwner) {
      return db.prepare("SELECT * FROM cognitive_items WHERE " + ownerWhere + " AND " + activeWhere + " ORDER BY created_at, rowid")
        .all(...ownerArgs(owner)) as CognitiveItem[];
    },
    updateItem(owner: CognitiveOwner, id: string, from: CognitiveStatus, to: CognitiveStatus, changes: ItemChanges = {}) {
      if (from !== to && !transitions[from].includes(to)) throw new Error("cognitive_transition_invalid");
      const fields = itemFields.filter((field) => changes[field] !== undefined);
      const assignments = ["status = ?", "updated_at = ?", ...fields.map((field) => field + " = ?")];
      return db.prepare("UPDATE cognitive_items SET " + assignments.join(", ") + " WHERE " + ownerWhere + " AND item_id = ? AND status = ?")
        .run(to, Date.now(), ...fields.map((field) => changes[field] as SQLInputValue), ...ownerArgs(owner), id, from).changes === 1;
    },
    putProposal(owner: CognitiveOwner, input: Pick<WikiProposal, "origin_kind" | "origin_id" | "target_rel_path" |
      "base_content_sha256" | "proposed_content" | "unified_diff" | "wikilinks_json" | "index_summary">) {
      const proposalId = randomUUID();
      const result = db.prepare(`
        INSERT INTO wiki_proposals (proposal_id, principal_id, scope_id, vault_binding, origin_kind, origin_id,
          target_rel_path, base_content_sha256, proposed_content, unified_diff, wikilinks_json, index_summary, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
        ON CONFLICT(principal_id, scope_id, origin_kind, origin_id, target_rel_path) DO NOTHING
      `).run(proposalId, ...ownerArgs(owner), input.origin_kind, input.origin_id, input.target_rel_path,
        input.base_content_sha256, input.proposed_content, input.unified_diff, input.wikilinks_json, input.index_summary, Date.now());
      return result.changes ? getProposal(owner, proposalId)! : null;
    },
    proposalsForItem(owner: CognitiveOwner, id: string) {
      return db.prepare("SELECT * FROM " + proposalTable + " WHERE " + ownerWhere + " AND origin_kind = 'ingest' AND origin_id = ?")
        .all(...ownerArgs(owner), id) as WikiProposal[];
    },
    listProposals(owner: CognitiveOwner, status: WikiProposal["status"] | null, limit: number, offset: number,
      origin?: WikiProposal["origin_kind"], visible?: (row: WikiProposal) => boolean) {
      const query = "SELECT * FROM " + proposalTable + " WHERE " + ownerWhere +
        " AND (? IS NULL OR status = ?) AND (? IS NULL OR origin_kind = ?)";
      return page<WikiProposal>(query, [...ownerArgs(owner), status, status, origin ?? null, origin ?? null],
        "proposal_id", limit, offset, visible);
    },
    decideProposal(owner: CognitiveOwner, id: string, status: Exclude<WikiProposal["status"], "PENDING">, conflictPath: string | null = null) {
      // A revision is applied only through the fingerprint-bound WRITING transition.
      if (revised && (status === "REJECTED" || status === "SUPERSEDED")) {
        const changed = db.prepare("UPDATE wiki_revisions SET status=?, decided_at=? WHERE " +
          ownerWhere + " AND proposal_id=? AND status IN ('PENDING','NEEDS_REVIEW')")
          .run(status, Date.now(), ...ownerArgs(owner), id).changes;
        if (changed === 1) return true;
      }
      if (!["APPLIED", "REJECTED", "CONFLICT_SAVED", "SUPERSEDED"].includes(status)) return false;
      // Legacy rows are still readable and retain the old insertion contract.
      // A legacy ID alone cannot authorize an ingest publication on v22.
      const lintOnly = revised && (status === "APPLIED" || status === "CONFLICT_SAVED");
      return db.prepare("UPDATE wiki_proposals SET status = ?, conflict_rel_path = ?, decided_at = ? WHERE " +
        ownerWhere + " AND proposal_id = ? AND status = 'PENDING' AND (?=0 OR origin_kind='lint')")
        .run(status, conflictPath, Date.now(), ...ownerArgs(owner), id, Number(lintOnly)).changes === 1;
    },
    putRadarSource(owner: CognitiveOwner, source: RadarSource) {
      db.prepare(`
        INSERT INTO radar_sources (source_id, principal_id, scope_id, kind, name, url_or_query, watch_rule, interval_minutes,
          last_content_hash, last_checked_at, last_triggered_at, consecutive_failures, enabled)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_id) DO UPDATE SET kind=excluded.kind, name=excluded.name, url_or_query=excluded.url_or_query,
          watch_rule=excluded.watch_rule, interval_minutes=excluded.interval_minutes, last_content_hash=excluded.last_content_hash,
          last_checked_at=excluded.last_checked_at, last_triggered_at=excluded.last_triggered_at,
          consecutive_failures=excluded.consecutive_failures, enabled=excluded.enabled
        WHERE radar_sources.principal_id=excluded.principal_id AND radar_sources.scope_id=excluded.scope_id
      `).run(source.source_id, owner.principalId, owner.scopeId, source.kind, source.name, source.url_or_query, source.watch_rule,
        source.interval_minutes, source.last_content_hash, source.last_checked_at, source.last_triggered_at,
        source.consecutive_failures, source.enabled);
    },
    listRadarSources(owner: CognitiveOwner) {
      return db.prepare("SELECT * FROM radar_sources WHERE principal_id = ? AND scope_id = ? ORDER BY source_id")
        .all(owner.principalId, owner.scopeId) as RadarSource[];
    },
    deleteRadarSource(owner: CognitiveOwner, id: string) {
      return db.prepare("DELETE FROM radar_sources WHERE principal_id = ? AND scope_id = ? AND source_id = ?")
        .run(owner.principalId, owner.scopeId, id).changes === 1;
    },
    putBriefing(owner: CognitiveOwner, briefing: CognitiveBriefing) {
      return db.prepare(`
        INSERT INTO cognitive_briefings (briefing_id, principal_id, scope_id, date_key, rel_path, highlights_json,
          matched_topics_json, sentinel_hits_json, cost_mu, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(principal_id, scope_id, date_key) DO NOTHING
      `).run(briefing.briefing_id, owner.principalId, owner.scopeId, briefing.date_key, briefing.rel_path,
        briefing.highlights_json, briefing.matched_topics_json, briefing.sentinel_hits_json, briefing.cost_mu, briefing.created_at).changes === 1;
    },
    getBriefing(owner: CognitiveOwner, date: string) {
      return db.prepare("SELECT * FROM cognitive_briefings WHERE principal_id = ? AND scope_id = ? AND date_key = ?")
        .get(owner.principalId, owner.scopeId, date) as CognitiveBriefing | undefined;
    },
  };
}
