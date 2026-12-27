import type { DatabaseSync } from "node:sqlite";
import { canonicalJson, sha256Hex } from "../../governance/canonical.ts";
import { withImmediateTx, writeAuditEvent } from "../../governance/db.ts";
import { checkSourceReadAuthorized, grantSourceRead } from "../../governance/policy.ts";

export interface SkillRow {
  skill_id: string;
  name: string;
  summary: string;
  active_version: number;
  state: "ACTIVE" | "REVOKED";
  revoked_at: number | null;
  revoke_reason: string | null;
  created_at: number;
  updated_at: number;
}

export interface SkillVersionRow {
  skill_id: string;
  version: number;
  summary: string;
  body: string;
  body_sha256: string;
  reviewed_by: string;
  created_at: number;
}

export interface SkillIndexEntry {
  skillId: string;
  name: string;
  summary: string;
  version: number;
  state: "ACTIVE" | "REVOKED";
  versions: number[];
}

export interface LockedSkillSet {
  skillSetHash: string;
  skills: Array<{ skillId: string; name: string; summary: string; version: number }>;
  renderedL1Index: string;
}

export function registerSkillVersion(
  db: DatabaseSync,
  params: {
    skillId: string;
    name: string;
    version: number;
    summary: string;
    body: string;
    reviewedBy: string;
    activate?: boolean;
    now: number;
  },
): { skill: SkillRow; version: SkillVersionRow } {
  const bodySha256 = sha256Hex(params.body);

  return withImmediateTx(db, () => {
    const existing = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(params.skillId) as
      | SkillRow
      | undefined;
    if (!existing) {
      db.prepare(
        `INSERT INTO skills(skill_id, name, summary, active_version, state, revoked_at, revoke_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'ACTIVE', NULL, NULL, ?, ?)`,
      ).run(params.skillId, params.name, params.summary, params.version, params.now, params.now);
    } else if (params.activate !== false) {
      db.prepare(
        `UPDATE skills
            SET name = ?, summary = ?, active_version = ?, state = 'ACTIVE', revoked_at = NULL, revoke_reason = NULL, updated_at = ?
          WHERE skill_id = ?`,
      ).run(params.name, params.summary, params.version, params.now, params.skillId);
    }

    db.prepare(
      `INSERT INTO skill_versions(skill_id, version, summary, body, body_sha256, reviewed_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(skill_id, version) DO UPDATE SET
         summary = excluded.summary,
         body = excluded.body,
         body_sha256 = excluded.body_sha256,
         reviewed_by = excluded.reviewed_by`,
    ).run(
      params.skillId,
      params.version,
      params.summary,
      params.body,
      bodySha256,
      params.reviewedBy,
      params.now,
    );

    writeAuditEvent(db, {
      entityType: "skill",
      entityId: params.skillId,
      eventKey: `register:${params.skillId}:v${params.version}:${bodySha256.slice(0, 12)}`,
      eventType: "skill_version_registered",
      occurredAt: params.now,
      details: {
        skillId: params.skillId,
        version: params.version,
        bodySha256,
        reviewedBy: params.reviewedBy,
      },
    });

    const skill = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(params.skillId) as unknown as SkillRow;
    const version = db
      .prepare("SELECT * FROM skill_versions WHERE skill_id = ? AND version = ?")
      .get(params.skillId, params.version) as unknown as SkillVersionRow;
    return { skill, version };
  });
}

export function ensureDefaultSkills(
  db: DatabaseSync,
  now: number,
  opts?: { defaultPrincipalId?: string; defaultScopeId?: string },
): void {
  const existing = db.prepare("SELECT skill_id FROM skills WHERE skill_id = ?").get("weekly-brief-helper");
  if (!existing) {
    registerSkillVersion(db, {
      skillId: "weekly-brief-helper",
      name: "Weekly Brief & Schedule Diff Helper",
      version: 1,
      summary: "Compare email updates and repository milestones and draft structured status replies.",
      body: [
        "# Weekly Brief & Schedule Diff Helper (v1)",
        "",
        "## Level 2 Instructions (On-Demand Disclosure)",
        "1. Read authorized project memory notes first to identify the target repository and milestone dates.",
        "2. Fetch only the authorized latest email via read-only IMAP (BODY.PEEK) and authorized repo files via pinned GitHub MCP.",
        "3. List every date or milestone mismatch clearly with source citations (UID + repo ref/path).",
        "4. If an outbound email reply is requested, draft a concise plain-text reply and park for explicit Tier 2 approval.",
      ].join("\n"),
      reviewedBy: "host-security-review",
      activate: true,
      now,
    });
  }
  if (opts?.defaultPrincipalId && opts?.defaultScopeId) {
    const existingGrant = db
      .prepare(
        `SELECT grant_id FROM source_read_grants
          WHERE principal_id = ? AND scope_id = ? AND source_type = 'skill' AND resource_id = 'skill:weekly-brief-helper'
          LIMIT 1`,
      )
      .get(opts.defaultPrincipalId, opts.defaultScopeId);
    if (!existingGrant) {
      grantSourceRead(db, {
        principalId: opts.defaultPrincipalId,
        scopeId: opts.defaultScopeId,
        sourceType: "skill",
        resourceId: "skill:weekly-brief-helper",
        operations: ["read_body"],
        now,
      });
    }
  }
}

export function listSkillsIndex(db: DatabaseSync): SkillIndexEntry[] {
  const skills = db.prepare("SELECT * FROM skills ORDER BY skill_id ASC").all() as unknown as SkillRow[];
  return skills.map((s) => {
    const versionRows = db
      .prepare("SELECT version FROM skill_versions WHERE skill_id = ? ORDER BY version ASC")
      .all(s.skill_id) as Array<{ version: number }>;
    return {
      skillId: s.skill_id,
      name: s.name,
      summary: s.summary,
      version: s.active_version,
      state: s.state,
      versions: versionRows.map((v) => v.version),
    };
  });
}

export function computeActiveSkillSetHash(db: DatabaseSync): LockedSkillSet {
  const active = db
    .prepare("SELECT skill_id, name, summary, active_version FROM skills WHERE state = 'ACTIVE' ORDER BY skill_id ASC")
    .all() as Array<{ skill_id: string; name: string; summary: string; active_version: number }>;
  const items = active.map((a) => ({
    skillId: a.skill_id,
    name: a.name,
    summary: a.summary,
    version: a.active_version,
  }));
  const skillSetHash = sha256Hex(canonicalJson(items));
  const renderedL1Index =
    items.length === 0
      ? ""
      : [
          `# Active Skills Index (L1 Disclosure Only, skill_set_hash=${skillSetHash.slice(0, 12)})`,
          ...items.map((i) => `- [${i.skillId} v${i.version}] ${i.name}: ${i.summary}`),
        ].join("\n");
  return { skillSetHash, skills: items, renderedL1Index };
}

/**
 * Locks the active task/run's skill_set_hash (S2-P1-2: keyed by lockKey = conversation+run so
 * in-flight tasks stay locked while subsequent new tasks in the SAME conversation get updated versions!),
 * while dynamically excluding any skill that has been REVOKED since lock time.
 */
export function getOrLockConversationSkillSet(
  db: DatabaseSync,
  params: { runtimeEpoch: string; conversationId: string; lockKey?: string; now: number },
): LockedSkillSet {
  const effectiveLockKey = params.lockKey ?? params.conversationId;
  const existing = db
    .prepare(
      "SELECT skill_set_hash, locked_skills_json FROM conversation_skill_locks WHERE runtime_epoch = ? AND conversation_id = ?",
    )
    .get(params.runtimeEpoch, effectiveLockKey) as
    | { skill_set_hash: string; locked_skills_json: string }
    | undefined;

  if (!existing) {
    const computed = computeActiveSkillSetHash(db);
    withImmediateTx(db, () => {
      db.prepare(
        `INSERT OR IGNORE INTO conversation_skill_locks(runtime_epoch, conversation_id, skill_set_hash, locked_skills_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(
        params.runtimeEpoch,
        effectiveLockKey,
        computed.skillSetHash,
        JSON.stringify(computed.skills),
        params.now,
      );
    });
    return computed;
  }

  const locked = JSON.parse(existing.locked_skills_json) as Array<{
    skillId: string;
    name: string;
    summary: string;
    version: number;
  }>;
  const liveStates = new Map<string, string>();
  for (const row of db.prepare("SELECT skill_id, state FROM skills").all() as Array<{ skill_id: string; state: string }>) {
    liveStates.set(row.skill_id, row.state);
  }
  const activeLocked = locked.filter((s) => liveStates.get(s.skillId) === "ACTIVE");
  const renderedL1Index =
    activeLocked.length === 0
      ? ""
      : [
          `# Active Skills Index (L1 Disclosure Only, skill_set_hash=${existing.skill_set_hash.slice(0, 12)})`,
          ...activeLocked.map((i) => `- [${i.skillId} v${i.version}] ${i.name}: ${i.summary}`),
        ].join("\n");
  return {
    skillSetHash: existing.skill_set_hash,
    skills: activeLocked,
    renderedL1Index,
  };
}

/**
 * On-demand skill body disclosure.
 * S2-P0-3d: Enforces live principal+scope `skill` `read_body` authorization AND refuses immediately if REVOKED.
 */
export function readSkillDisclosure(
  db: DatabaseSync,
  params: {
    skillId: string;
    principalId: string;
    scopeId: string;
    runtimeEpoch?: string;
    conversationId?: string;
    lockKey?: string;
    requestedVersion?: number;
  },
):
  | {
      ok: true;
      skillId: string;
      name: string;
      version: number;
      summary: string;
      body: string;
      bodySha256: string;
    }
  | { ok: false; code: string; reason: string } {
  const auth = checkSourceReadAuthorized(db, {
    principalId: params.principalId,
    scopeId: params.scopeId,
    sourceType: "skill",
    resourceId: `skill:${params.skillId}`,
    operation: "read_body",
  });
  if (!auth.ok) {
    return {
      ok: false,
      code: "skill_read_denied",
      reason: `Principal ${params.principalId} lacks active read_body authorization for skill ${params.skillId} in scope ${params.scopeId}`,
    };
  }

  const skill = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(params.skillId) as
    | SkillRow
    | undefined;
  if (!skill) {
    return { ok: false, code: "skill_not_found", reason: `Skill not found: ${params.skillId}` };
  }
  if (skill.state === "REVOKED") {
    return {
      ok: false,
      code: "skill_revoked",
      reason: `Skill ${params.skillId} has been revoked (${skill.revoke_reason ?? "revoked"})`,
    };
  }

  let versionToRead = params.requestedVersion ?? skill.active_version;
  const effectiveLockKey = params.lockKey ?? params.conversationId;
  if (params.runtimeEpoch && effectiveLockKey && params.requestedVersion === undefined) {
    const lock = db
      .prepare(
        "SELECT locked_skills_json FROM conversation_skill_locks WHERE runtime_epoch = ? AND conversation_id = ?",
      )
      .get(params.runtimeEpoch, effectiveLockKey) as { locked_skills_json: string } | undefined;
    if (lock) {
      const locked = JSON.parse(lock.locked_skills_json) as Array<{ skillId: string; version: number }>;
      const match = locked.find((l) => l.skillId === params.skillId);
      if (match) {
        versionToRead = match.version;
      }
    }
  }

  const ver = db
    .prepare("SELECT * FROM skill_versions WHERE skill_id = ? AND version = ?")
    .get(params.skillId, versionToRead) as SkillVersionRow | undefined;
  if (!ver) {
    return {
      ok: false,
      code: "skill_version_not_found",
      reason: `Skill ${params.skillId} v${versionToRead} not found`,
    };
  }

  return {
    ok: true,
    skillId: skill.skill_id,
    name: skill.name,
    version: ver.version,
    summary: ver.summary,
    body: ver.body,
    bodySha256: ver.body_sha256,
  };
}

export function setSkillActiveVersion(
  db: DatabaseSync,
  params: { skillId: string; version: number; actorId: string; now: number },
): { ok: true; skill: SkillRow } | { ok: false; code: string; reason: string } {
  return withImmediateTx(db, () => {
    const ver = db
      .prepare("SELECT * FROM skill_versions WHERE skill_id = ? AND version = ?")
      .get(params.skillId, params.version) as SkillVersionRow | undefined;
    if (!ver) {
      return { ok: false, code: "skill_version_not_found", reason: `Skill ${params.skillId} v${params.version} not found` };
    }
    db.prepare(
      `UPDATE skills
          SET active_version = ?, summary = ?, state = 'ACTIVE', revoked_at = NULL, revoke_reason = NULL, updated_at = ?
        WHERE skill_id = ?`,
    ).run(params.version, ver.summary, params.now, params.skillId);
    writeAuditEvent(db, {
      entityType: "skill",
      entityId: params.skillId,
      eventKey: `activate:${params.skillId}:v${params.version}:${params.now}`,
      eventType: "skill_version_activated",
      occurredAt: params.now,
      details: { version: params.version, actorId: params.actorId },
    });
    const skill = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(params.skillId) as unknown as SkillRow;
    return { ok: true, skill };
  });
}

export function revokeSkill(
  db: DatabaseSync,
  params: { skillId: string; actorId: string; reason: string; now: number },
): { ok: true; skill: SkillRow } | { ok: false; code: string; reason: string } {
  return withImmediateTx(db, () => {
    const existing = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(params.skillId) as
      | SkillRow
      | undefined;
    if (!existing) {
      return { ok: false, code: "skill_not_found", reason: `Skill not found: ${params.skillId}` };
    }
    db.prepare(
      `UPDATE skills
          SET state = 'REVOKED', revoked_at = ?, revoke_reason = ?, updated_at = ?
        WHERE skill_id = ?`,
    ).run(params.now, params.reason, params.now, params.skillId);
    writeAuditEvent(db, {
      entityType: "skill",
      entityId: params.skillId,
      eventKey: `revoke:${params.skillId}:${params.now}`,
      eventType: "skill_revoked",
      occurredAt: params.now,
      details: { actorId: params.actorId, reason: params.reason },
    });
    const skill = db.prepare("SELECT * FROM skills WHERE skill_id = ?").get(params.skillId) as unknown as SkillRow;
    return { ok: true, skill };
  });
}

export function insertReviewedSkillVersionInTx(db: DatabaseSync, input: {
  skillId: string; summary: string; body: string; actorId: string; now: number;
}): number {
  const row = db.prepare("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM skill_versions WHERE skill_id = ?").get(input.skillId);
  const version = Number(row?.next);
  db.prepare(`
    INSERT INTO skill_versions(skill_id,version,summary,body,body_sha256,reviewed_by,created_at)
    VALUES (?,?,?,?,?,?,?)
  `).run(input.skillId, version, input.summary, input.body, sha256Hex(input.body), input.actorId, input.now);
  return version;
}

export function switchSkillVersionInTx(db: DatabaseSync, input: {
  skillId: string; expectedVersion: number; version: number; now: number;
}): boolean {
  const target = db.prepare("SELECT summary, body, body_sha256 FROM skill_versions WHERE skill_id = ? AND version = ?")
    .get(input.skillId, input.version);
  if (typeof target?.body !== "string" || sha256Hex(target.body) !== target.body_sha256) return false;
  // Version selection and security revocation are independent.
  return db.prepare(`
    UPDATE skills SET active_version = ?, summary = ?, updated_at = ? WHERE skill_id = ? AND active_version = ?
  `).run(input.version, target.summary ?? "", input.now, input.skillId, input.expectedVersion).changes === 1;
}
