import { readResearchSource } from "../capabilities/cognitive/research-sources.ts";
import { factsOf } from "../capabilities/cognitive/wiki-facts.ts";
import { wikiRecordOrigins } from "../capabilities/cognitive/wiki-provenance.ts";
import { observationGaps } from "../capabilities/cognitive/project-observation.ts";
import { rejectWebSecret } from "../capabilities/web/reader.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { createCognitiveStore, type CognitiveItem, type CognitiveOwner } from "../governance/cognitive-store.ts";
import { excludeBackgroundConversations, hasInteractiveConversation } from "../governance/conversation-authority.ts";
import { CREDENTIAL_REDACTION } from "../governance/leak-scanner.ts";
import { findRelatedConversationIdsByOwnerTask, verifyAllConversationSourcesReadAuthorized } from "../governance/policy.ts";
import type { ProjectOwner } from "../governance/project-store.ts";
import type { Candidate } from "../governance/project-links.ts";
import { getResearchTask, researchSnapshots } from "../governance/research.ts";
import { scanMemoryText } from "../governance/scanner.ts";
import { vaultSourceAt, vaultVersion } from "../governance/vault-ledger.ts";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import { createWatchStore } from "../governance/watch.ts";
import { versionMeets } from "../governance/watch-version.ts";
import type { AegisHostRuntime } from "./harness.ts";
import { createResearchEvidence } from "./research-evidence.ts";
import { createWatchEvidence } from "./watch-evidence.ts";

// The picker projects a bounded excerpt. A local read grants neither
// automatic matching nor model disclosure or export.
export type { Candidate };

const sessions = `FROM conversation_scopes c WHERE c.principal_id=? AND c.scope_id=? AND c.runtime_epoch=?
  ${excludeBackgroundConversations}`;
const pageSize = 20;

export function projectSources(host: AegisHostRuntime, owner: ProjectOwner) {
  const db = host.govDb;
  const store = createCognitiveStore(db);
  const now = () => host.config.now?.() ?? Date.now();
  const enabled = () => hasActiveScopeAccess(db, owner.scopeId, owner.principalId);
  const active = () => host.config.vaultWorkspace?.binding(db, owner);
  function binding() {
    try { return active()?.id ?? null; } catch { return null; }
  }
  function guard(text: string) {
    host.config.webSearch?.guard(text);
    if (text.includes(CREDENTIAL_REDACTION)) throw Error("project_source_blocked");
    rejectWebSecret(text, [...host.config.vault.registeredSecretMarkersForAudit(),
      ...(host.config.consoleCredentials?.values() ?? [])]);
  }
  function conversation(id: string, pinned?: string): Candidate | null {
    const epoch = host.runtimeEpoch;
    const target = { ...owner, runtimeEpoch: epoch, conversationId: id };
    if (!db.prepare(`SELECT 1 ${sessions} AND c.conversation_id=?`).get(owner.principalId, owner.scopeId, epoch, id) ||
        !hasInteractiveConversation(db, target) || !verifyAllConversationSourcesReadAuthorized(db, {
          ...target, conversationIds: findRelatedConversationIdsByOwnerTask(db, epoch, id), now: now(),
        }).ok) return null;
    const title = host.getConversationTitle(target, owner.scopeId) ?? "会话 #" + id;
    guard(title);
    // Only use sanitized, indexed messages. Pin the entry rather than the
    // transcript's moving tail. Losing the index cannot rebind an excerpt.
    const ref = { kind: "conversation", id, title, binding: null, epoch, automatic: false };
    if (pinned === "empty") return { ...ref, version: "empty", text: "" };
    const msg = db.prepare(`SELECT entry_id,message FROM conversation_messages_fts
      WHERE runtime_epoch=? AND principal_id=? AND conversation_id=?
      AND (? IS NULL OR CAST(entry_id AS INTEGER)=CAST(? AS INTEGER)) ORDER BY CAST(entry_id AS INTEGER) DESC LIMIT 1`)
      .get(epoch, owner.principalId, id, pinned ?? null, pinned?.split(":")[0] ?? null);
    if (!msg) return pinned ? null : { ...ref, version: "empty", text: "" };
    const text = String(msg.message);
    guard(text);
    const version = msg.entry_id + ":" + sha256Hex(text);
    return pinned && version !== pinned ? null : { ...ref, version, text };
  }

  // The local readers above/below re-open the files. Check the exact
  // versions from that read, including shared parents, before matching.
  function normalTree(identity: CognitiveOwner, root: string) {
    const seen = new Set<string>(), pending = new Set<string>();
    function normal(id: string): boolean {
      if (seen.has(id)) return true;
      if (pending.has(id) || pending.size >= 64) return false;
      const v = vaultVersion(db, identity, id);
      if (!v?.current || v.kind !== "file" || v.restriction !== "normal") return false;
      pending.add(id);
      if (!v.parents.every(normal)) return false;
      pending.delete(id);
      seen.add(id);
      return true;
    }
    return normal(root);
  }

  function watch(identity: CognitiveOwner, id: string, event: boolean): Candidate | null {
    const row = event ? db.prepare("SELECT * FROM watch_events WHERE event_id=?").get(id) : null;
    if (event && !row) return null;
    const repo = createWatchStore(db);
    const w = repo.get(identity, row ? String(row.watch_id) : id);
    if (!w || w.runtimeEpoch !== host.runtimeEpoch) return null;
    guard(w.url);
    guard(canonicalJson(w.rule));
    const basis = createWatchEvidence(host, identity, guard).resolve(w.origin, w.originSnapshot);
    const ref = { kind: "watch", id, title: w.rule.subject, binding: identity.vaultBinding, epoch: w.runtimeEpoch };
    if (!row) return { ...ref, version: String(w.ruleVersion), text: "", automatic: false };

    const check = repo.check(w, String(row.check_id));
    if (!check || check.eventId !== id || check.status !== "finished" || !check.versionId ||
        check.versionId !== row.version_id || check.ruleVersion !== row.rule_version ||
        (check.outcome !== "met" && check.outcome !== "unmet") || row.kind === "rule") return null;
    const snapshot = repo.snapshot(w, check.versionId);
    const a = check.assessment;
    if (!snapshot || !a?.quote || a.startByte === null || a.endByte === null || a.startByte < 0 ||
        a.endByte > Buffer.byteLength(snapshot.text) ||
        Buffer.from(snapshot.text).subarray(a.startByte, a.endByte).toString("utf8") !== a.quote) return null;
    guard(snapshot.text);
    // A content event names the last body, a confirmation the last known
    // measurement. Follow this Watch's checks (siblings can share a URL).
    const history = db.prepare(`SELECT check_id,seq,rule_version,previous_version_id,version_id,outcome
      FROM watch_checks WHERE watch_id=? AND seq<? ORDER BY seq DESC`).iterate(w.watchId, check.seq);
    let expected = check.previousVersionId;
    let seq = check.seq;
    let prior: ReturnType<typeof repo.check> = null;
    for (const step of history) {
      if (step.seq !== --seq || step.rule_version !== check.ruleVersion || !expected) return null;
      if (step.version_id !== null) {
        if (step.version_id !== expected || !repo.snapshot(w, expected)) return null;
        if (step.outcome !== "unknown") {
          prior = repo.check(w, String(step.check_id));
          break;
        }
      } else if (step.previous_version_id !== expected ||
          (step.outcome !== "unknown" && step.outcome !== "interrupted")) return null;
      expected = step.previous_version_id as string | null;
    }
    if (!prior?.assessment || prior.assessment.value === null ||
        row.previous_version_id !== (row.kind === "confirmed" ? prior.versionId : check.previousVersionId)) return null;
    // Validate the shared version lineage without reading sibling bodies.
    let version = snapshot.version;
    let cursor = snapshot.versionId;
    const chain = db.prepare(`SELECT version_id,version,parent_version_id FROM watch_versions
      WHERE principal_id=? AND scope_id=? AND vault_binding=? AND source_id=? AND version<=?
      ORDER BY version DESC`).iterate(w.principalId, w.scopeId, w.vaultBinding, w.sourceId, version);
    for (const v of chain) {
      if (v.version !== version-- || v.version_id !== cursor) return null;
      if (cursor === prior.versionId) break;
      cursor = String(v.parent_version_id);
    }
    if (cursor !== prior.versionId) return null;
    const priorValue = prior.assessment.value;
    const same = typeof priorValue === "string" && typeof a.value === "string"
      ? versionMeets({ ...check.rule, threshold: priorValue, operator: "eq" }, a.value) : priorValue === a.value;
    if (same && prior.assessment.status === a.status) return null;

    // Revalidation above checked every file. An operator's right to read a
    // private source does not grant permission to run matching against it.
    let normal = false;
    if (w.origin.kind === "wiki") {
      // A later approved append may preserve the original decision while
      // adding a restricted dependency to the current page.
      const published = vaultVersion(db, identity, basis.versionId);
      const current = published && vaultSourceAt(db, identity, published.path);
      normal = Boolean(current && published?.restriction === "normal" &&
        published.parents.every(id => normalTree(identity, id)) && normalTree(identity, current.versionId));
    } else {
      const task = getResearchTask(db, w.origin);
      normal = Boolean(task && classifyVaultPrivacy(task.request.question) === "normal" &&
        researchSnapshots(db, task).every(s => s.restriction === "normal" &&
          (s.kind === "web" ? !s.parents.length : normalTree(identity, s.versionId))));
    }
    const automatic = normal && repo.canRun(w) && check.ruleVersion === w.ruleVersion && basis.state === "current" &&
      snapshot.coverage !== "truncated" && classifyVaultPrivacy(snapshot.text) === "normal" &&
      scanMemoryText(snapshot.text, { capacityChars: 256 * 1024 }).clean;
    return { ...ref, version: check.versionId, text: snapshot.text, automatic };
  }

  function resolve(kind: string, id: string, pinned?: string): Candidate | null {
    if (!enabled() || !id || id.length > 256) return null;
    try {
      if (kind === "conversation") return conversation(id, pinned);
      const vault = active();
      if (!vault) return null;
      const identity = { ...owner, vaultBinding: vault.id };
      const standard = vault.trustProfile === "standard";
      if (kind === "material" || kind === "wiki") {
        const item = kind === "material" ? store.getItem(identity, id) : null;
        if (kind === "material" && (!item || (item.status !== "READY" &&
            !(item.status === "FAILED" && item.injection_warnings_json === "[]")))) return null;
        const snapshot = readResearchSource({ db, owner: identity, root: vault.root, guard, now },
          item ? "item" : "wiki", id);
        const title = item?.title ?? id;
        guard(title);
        const automatic = standard && item?.status === "READY" && item.injection_warnings_json === "[]" &&
          snapshot.coverage !== "truncated" && normalTree(identity, snapshot.versionId);
        return { kind, id, title, version: snapshot.versionId, binding: vault.id, epoch: null, text: snapshot.content, automatic };
      }
      if (!standard) return null;
      if (kind === "watch" || kind === "watch-event") return watch(identity, id, kind === "watch-event");
      if (kind !== "research") return null;
      const row = db.prepare(`SELECT revision FROM research_tasks WHERE principal_id=? AND scope_id=?
        AND vault_binding=? AND runtime_epoch=? AND task_id=? ORDER BY revision DESC LIMIT 1`)
        .get(owner.principalId, owner.scopeId, vault.id, host.runtimeEpoch, id);
      if (!row) return null;
      const task = getResearchTask(db, { taskId: id, revision: Number(row.revision) });
      if (!task) return null;
      createResearchEvidence(host, identity).check(task);
      return { kind, id, title: task.request.question, version: String(task.revision), binding: vault.id,
        epoch: task.runtimeEpoch, text: "", automatic: false };
    } catch { return null; }
  }

  function search(kind: string, query: string, offset: number): Candidate[] {
    if (!enabled() || !Number.isSafeInteger(offset) || offset < 0 || query.length > 256) return [];
    const keys = [owner.principalId, owner.scopeId];
    const vaultBinding = kind === "conversation" ? null : binding();
    if (kind !== "conversation" && !vaultBinding) return [];
    if (kind === "material" && vaultBinding) {
      const verified = new WeakMap<CognitiveItem, Candidate>();
      return store.listItems({ ...owner, vaultBinding }, { materialQuery: query, view: "all", offset, limit: pageSize }, item => {
        const result = resolve(kind, item.item_id);
        if (!result || result.binding !== vaultBinding) return false;
        verified.set(item, result);
        return true;
      }).map(item => verified.get(item)!);
    }
    const partition = "WHERE principal_id=? AND scope_id=? AND vault_binding=?";
    const sql = kind === "conversation" ? `SELECT c.conversation_id AS id ${sessions} ORDER BY c.created_at DESC,id`
      : kind === "wiki" ? `SELECT DISTINCT target_rel_path AS id FROM wiki_all_proposals ${partition} AND status='APPLIED' ORDER BY id`
      : kind === "research" ? `SELECT task_id AS id FROM research_tasks ${partition} GROUP BY task_id ORDER BY max(updated_at) DESC,id`
      : kind === "watch" ? `SELECT watch_id AS id FROM watches ${partition} ORDER BY updated_at DESC,id` : null;
    if (!sql) return [];
    const page: Candidate[] = [];
    const term = query.trim().toLowerCase();
    for (const row of db.prepare(sql).iterate(...keys, vaultBinding ?? host.runtimeEpoch)) {
      const result = resolve(kind, String(row.id));
      if (!result || result.binding !== vaultBinding || !result.title.toLowerCase().includes(term)) continue;
      if (offset > 0) { offset--; continue; }
      page.push(result);
      if (page.length === pageSize) break;
    }
    return page;
  }
  // Derive navigation from host events. No message or report is copied into
  // the timeline, and following a page turn never transfers disclosure rights.
  function activities(c:Candidate) {
    const events: {label:string; at:number; version:string}[] = [];
    const keys = [owner.principalId,owner.scopeId] as const;
    if (c.kind === "conversation") {
      for (const r of db.prepare(`SELECT run_id,started_at FROM conversation_runs WHERE principal_id=?
        AND scope_id=? AND runtime_epoch=? AND conversation_id=? ORDER BY started_at DESC LIMIT 20`)
        .all(...keys,c.epoch,c.id)) events.push({label:"对话轮次",at:Number(r.started_at),version:String(r.run_id)});
      for (const r of db.prepare(`SELECT occurred_at,json_extract(details_json,'$.conversationId') child
        FROM audit_events WHERE entity_type='conversation_handoff' AND entity_id=?
          AND event_type='conversation_handoff_created' AND json_extract(details_json,'$.runtimeEpoch')=?
          AND json_extract(details_json,'$.principalId')=? AND json_extract(details_json,'$.scopeId')=?
        ORDER BY seq DESC LIMIT 20`).all(c.id,c.epoch,...keys)) {
        const child = resolve("conversation",String(r.child));
        if (child) events.push({label:"翻页到 " + child.title,at:Number(r.occurred_at),version:child.id});
      }
    } else if (c.binding) {
      const identity = {...owner,vaultBinding:c.binding};
      if (c.kind === "watch") {
        for (const r of db.prepare(`SELECT seq,finished_at,version_id FROM watch_checks WHERE watch_id=?
          AND rule_version=? AND status='finished' AND version_id IS NOT NULL ORDER BY seq DESC LIMIT 20`)
          .all(c.id,Number(c.version))) events.push({label:"关注检查 #"+r.seq,at:Number(r.finished_at),version:String(r.version_id)});
      } else if (c.kind === "research") {
        const task = getResearchTask(db,{taskId:c.id,revision:Number(c.version)});
        if (task) events.push({label:"研究任务更新",at:task.updatedAt,version:c.version});
      } else if (c.kind === "material") {
        const item = store.getItem(identity,c.id);
        if (item?.fetched_at) events.push({label:"资料归档",at:item.fetched_at,version:c.version});
      } else if (c.kind === "wiki") {
        const vault = active();
        if (!vault || vault.id!==c.binding) return [];
        const page = readResearchSource({db,owner:identity,root:vault.root,guard,now},"wiki",c.id);
        if (page.versionId!==c.version) return [];
        const origins = wikiRecordOrigins(db,identity,c.id,page);
        for (const fact of factsOf(page,origins)) {
          if (fact.origin!=="project_verified" || !fact.record || observationGaps(fact,now()).length) continue;
          const record = fact.record;
          events.push({label:"已验证 · "+record.project+" · "+record.claim,at:Date.parse(record.time!),version:record.commit!});
        }
      }
      if (c.kind==="material" || c.kind==="wiki") {
        const filter = c.kind==="material" ? "origin_kind='ingest' AND origin_id=?" : "target_rel_path=?";
        for (const r of db.prepare(`SELECT proposal_id,decided_at,target_rel_path,proposed_content FROM wiki_all_proposals
          WHERE principal_id=? AND scope_id=? AND vault_binding=? AND status='APPLIED' AND ${filter}
          ORDER BY decided_at DESC LIMIT 20`).all(...keys,c.binding,c.id)) {
          const page = resolve("wiki",String(r.target_rel_path));
          if (page && page.text===r.proposed_content)
            events.push({label:"已采纳修订 · "+page.title,at:Number(r.decided_at),version:String(r.proposal_id)});
        }
      }
    }
    return events.sort((a,b) => b.at-a.at);
  }
  return { search, resolve, binding, activities };
}
