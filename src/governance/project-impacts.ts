import type { DatabaseSync } from "node:sqlite";
import { hasActiveScopeAccess } from "./access.ts";
import { canonicalJson, mintId, sha256Hex } from "./canonical.ts";
import { withImmediateTx } from "./db.ts";
import { addLink, type SourceAccess } from "./project-links.ts";
import { matchImpact } from "./project-match.ts";
import type { DecisionMatch, ProjectOwner } from "./project-store.ts";
import type { WatchJudgment } from "./watch.ts";

function measurement(db: DatabaseSync, id: string) {
  const row = db.prepare(`SELECT c.assessment_json,c.watch_id,c.seq,
    (SELECT p.assessment_json FROM watch_checks p WHERE p.watch_id=c.watch_id AND p.seq<c.seq
      AND p.status='finished' AND p.outcome<>'unknown' ORDER BY p.seq DESC LIMIT 1) previous
    FROM watch_events e JOIN watch_checks c USING(watch_id,check_id,rule_version)
    WHERE e.event_id=? AND c.outcome IN ('met','unmet')`).get(id);
  if (!row?.previous) return null;
  const current: WatchJudgment = JSON.parse(String(row.assessment_json));
  const old: WatchJudgment = JSON.parse(String(row.previous));
  if (!current.quote || old.value == null || current.value == null ||
      String(old.value).replace(/(\.0)+$/, "") === String(current.value).replace(/(\.0)+$/, "")) return null;
  return { ...current, watch: String(row.watch_id), seq: Number(row.seq) };
}

// The v25 receipt stores the intent digest, not the switch value. A repeated
// enable is harmless. Any other switch or archive ends the listening period.
function continuousListening(db: DatabaseSync, projectId: string, revision: number) {
  const changes = db.prepare(`SELECT action,receipt,revision,intent_hash FROM project_receipts
    WHERE project_id=? AND revision>? AND action IN ('archive','restore','alerts')`);
  for (const row of changes.iterate(projectId, revision)) {
    if (row.action !== "alerts" || row.intent_hash !== sha256Hex(canonicalJson({
      action: "alerts", projectId, receipt: row.receipt, expectedRevision: Number(row.revision) - 1, enabled: true,
    }))) return false;
  }
  return true;
}

// One event per transaction. A crash leaves the input queued or all observations
// committed together. The caller schedules another bounded turn for any backlog.
export function processPending(db: DatabaseSync, sources: (owner:ProjectOwner) => SourceAccess): boolean {
  if (!db.prepare("SELECT 1 FROM project_pending LIMIT 1").get()) return false;
  return withImmediateTx(db, () => {
    const row = db.prepare(`SELECT q.*,p.principal_id,p.scope_id,p.vault_binding,p.state_revision,p.status,p.alerts_enabled
      FROM project_pending q JOIN projects p USING(project_id) ORDER BY seq LIMIT 1`).get();
    if (!row) return false;
    db.prepare("DELETE FROM project_pending WHERE seq=?").run(row.seq!);
    const owner = {principalId:String(row.principal_id),scopeId:String(row.scope_id)};
    if (row.status !== "active" || row.alerts_enabled !== 1 || Number(row.revision) > Number(row.state_revision) ||
        !hasActiveScopeAccess(db,owner.scopeId,owner.principalId)) return true;
    const project = String(row.project_id), id = String(row.source_id);
    if (!continuousListening(db,project,Number(row.revision))) return true;
    const watch = row.kind === "watch";
    const source = sources(owner).resolve(watch ? "watch-event" : "material",id);
    if (!source?.automatic || source.binding !== row.vault_binding || source.id !== id || source.kind !== row.kind) return true;
    const check = watch ? measurement(db,id) : null;
    if (check && (check.startByte == null || check.endByte == null)) return true;
    if (watch ? (!check || source.version !== row.expected) :
      !db.prepare(`SELECT 1 FROM cognitive_items WHERE item_id=? AND content_sha256=? AND status='READY'
        AND principal_id=? AND scope_id=? AND vault_binding=? AND injection_warnings_json='[]'`)
        .get(id,row.expected!,owner.principalId,owner.scopeId,source.binding)) return true;
    if (db.prepare(`SELECT 1 FROM project_sources WHERE kind=? AND source_id=? AND version_ref=?
      AND project_id=? AND substr(link_id,1,9)='evidence_'`).get(source.kind,id,source.version,project)) return true;
    const now = Date.now();
    const link = addLink(db,project,source,Number(row.created_at),null,true);
    const decisions = db.prepare(`SELECT entry_id,version,match_json FROM project_entries e WHERE project_id=?
      AND kind='decision' AND status='confirmed' AND origin IN ('personal_judgment','implemented')
      AND match_json IS NOT NULL AND e.revision<=?
      AND NOT EXISTS(SELECT 1 FROM project_entries n WHERE n.project_id=e.project_id AND n.entry_id=e.entry_id
        AND n.version>e.version)`).all(project,row.revision!);
    const observe = db.prepare(`INSERT INTO project_observations(project_id,event_id,link_id,impact_id,start_byte,end_byte,
      processed_at) VALUES(?,?,?,?,?,?,?)`);
    for (const decision of decisions) {
      const entry = String(decision.entry_id), version = Number(decision.version);
      const match: DecisionMatch = JSON.parse(String(decision.match_json));
      const hit = matchImpact(match,source.title,source.text,
        check ? { startByte: check.startByte!, endByte: check.endByte! } : undefined);
      if (!hit) continue;
      const prior = db.prepare(`SELECT impact_id FROM project_impacts WHERE project_id=? AND entry_id=?
        AND entry_version=? AND topic=? ORDER BY rowid DESC LIMIT 1`).get(project,entry,version,hit.topic);
      // Only an ordered change on the same Watch can establish a recurrence.
      // A repost or a second feed provides no proof that the requirement reverted.
      const recurrence = check && prior && db.prepare(`SELECT 1 FROM project_observations o
        JOIN project_sources s USING(project_id,link_id) JOIN watch_events e ON e.event_id=s.source_id
        JOIN watch_checks c USING(watch_id,check_id)
        WHERE o.project_id=? AND o.impact_id=? AND s.kind='watch' AND e.watch_id=? AND c.seq<?`)
        .get(project,prior.impact_id!,check.watch,check.seq);
      let impact = String(prior?.impact_id ?? "");
      if (!prior || recurrence) {
        impact = mintId("impact");
        db.prepare(`INSERT INTO project_impacts(project_id,impact_id,entry_id,entry_version,topic,occurrence,
          level,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?)`).run(project,impact,entry,version,hit.topic,
            id,hit.level,hit.reason,now);
      }
      observe.run(project,id + ":" + entry,link,impact,hit.startByte,hit.endByte,now);
    }
    observe.run(project,id,link,null,null,null,now);
    return true;
  });
}
