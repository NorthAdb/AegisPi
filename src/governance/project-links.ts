import type { DatabaseSync } from "node:sqlite";
import { mintId } from "./canonical.ts";

export interface Candidate {
  kind: string; id: string; title: string; version: string; binding: string | null;
  epoch: string | null; text: string; automatic: boolean;
}
export interface SourceAccess {
  binding(): string | null;
  resolve(kind: string, id: string, version?:string): Candidate | null;
  activities?(source:Candidate): {label:string; at:number; version:string}[];
}
export function describeSource(c: Candidate) {
  return { kind: c.kind, id: c.id, title: c.title, version: c.version, excerpt: c.text.slice(0, 1200) };
}

export function addLink(db: DatabaseSync, project: string, source: Candidate, now: number,
  entry: string | null = null, automatic = false) {
  const link = mintId(automatic ? "evidence" : "link");
  db.prepare(`INSERT INTO project_sources(link_id,project_id,entry_id,entry_version,vault_binding,
    kind,source_id,version_ref,runtime_epoch,linked_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(link, project, entry, entry ? 1 : null, source.binding, source.kind, source.id, source.version, source.epoch, now);
  return link;
}

export function detach(db: DatabaseSync, project: string, link: string, now: number) {
  const result = db.prepare(`UPDATE project_sources SET detached_at=?
    WHERE project_id=? AND link_id=? AND detached_at IS NULL`).run(now, project, link);
  db.prepare(`UPDATE project_impacts SET disposition='invalid',handled_at=?
    WHERE project_id=? AND disposition='open' AND impact_id IN
      (SELECT impact_id FROM project_observations WHERE project_id=? AND link_id=?)`).run(now, project, project, link);
  return result.changes === 1;
}

export function readLinks(db: DatabaseSync, project: string, access: SourceAccess) {
  const links = db.prepare(`SELECT link_id,kind,source_id,version_ref,vault_binding,runtime_epoch,linked_at,entry_id
    FROM project_sources s WHERE project_id=? AND detached_at IS NULL AND
    (substr(link_id,1,9)<>'evidence_' OR EXISTS (
      SELECT 1 FROM project_observations o JOIN project_impacts i USING(project_id,impact_id)
      WHERE o.project_id=s.project_id AND o.link_id=s.link_id AND i.disposition='open'))
    ORDER BY linked_at DESC`).all(project);
  const valid = new Map<string,Candidate>();
  const sources = [];
  const visibleEntries = new Set<string>();
  for (const row of links) {
    const linkId = String(row.link_id);
    const automatic = linkId.startsWith("evidence_");
    const c = access.resolve(automatic && row.kind === "watch" ? "watch-event" : String(row.kind),
      String(row.source_id),String(row.version_ref));
    if (!c || c.version !== row.version_ref || c.binding !== row.vault_binding ||
        c.epoch !== row.runtime_epoch || (automatic && !c.automatic)) {
      detach(db, project, linkId, Date.now());
      continue;
    }
    valid.set(linkId, c);
    if (row.entry_id) visibleEntries.add(String(row.entry_id));
    if (!automatic) sources.push({ ...describeSource(c), linkId, linkedAt: Number(row.linked_at),
      activities: access.activities?.(c) ?? [] });
  }
  // Both links must still be visible in this exact project, even after re-linking.
  const pages = new Map(sources.map(s => [s.linkId,s]));
  for (const row of db.prepare(`SELECT event_key, json_extract(details_json,'$.from') parent
    FROM audit_events WHERE entity_type='project_page' AND entity_id=? AND event_type='project_page_linked'
    ORDER BY seq`).all(project)) {
    const parent = pages.get(String(row.parent)), child = pages.get(String(row.event_key));
    if (parent && child) parent.activities.unshift({label:"项目翻页到 " + child.title,
      at:child.linkedAt,version:child.id});
  }
  const impacts = [];
  const shown = new Set<string>();
  for (const row of db.prepare(`SELECT i.impact_id,i.entry_id,i.level,i.reason,o.link_id,o.start_byte,o.end_byte,
    s.linked_at FROM project_impacts i JOIN project_observations o USING(project_id,impact_id)
    JOIN project_sources s USING(project_id,link_id)
    JOIN project_entries e ON e.project_id=i.project_id AND e.entry_id=i.entry_id AND e.version=i.entry_version
    WHERE i.project_id=? AND disposition='open' AND s.detached_at IS NULL
      AND e.origin IN ('personal_judgment','implemented')
    ORDER BY level DESC,s.linked_at DESC,o.rowid DESC`).all(project)) {
    const linkId = String(row.link_id);
    const c = valid.get(linkId);
    const impactId = String(row.impact_id);
    if (!c || shown.has(impactId)) continue;
    const startByte = Number(row.start_byte), endByte = Number(row.end_byte);
    const bytes = Buffer.from(c.text);
    if (endByte > bytes.length) continue;
    const quote = bytes.subarray(startByte,endByte).toString("utf8");
    if (quote.includes("\ufffd")) continue;
    shown.add(impactId);
    impacts.push({ impactId, entryId: String(row.entry_id), level: Number(row.level), reason: String(row.reason),
      quote, title: c.title, version: c.version, startByte, endByte, createdAt: Number(row.linked_at), linkId });
  }
  return { sources, impacts, visibleEntries };
}
