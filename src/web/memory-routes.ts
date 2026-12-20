import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import {
  deleteMemoryNoteWithTombstone,
  freezeDomainL0Snapshot,
  isNoteAccessible,
  recallMemory,
  MemoryWriteError,
  memoryConsole,
  type MemoryNoteRow,
} from "../runtime/console-facade.ts";
import { sha256Hex } from "../governance/canonical.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import {
  checkSourceReadAuthorized,
  grantModelDisclosure,
  listDestinationDisclosureGrants,
  matchesMemoryDisclosureGrant,
  memoryModelSourceId,
  revokeModelDisclosureGrant,
} from "../governance/policy.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerMemory(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "projectionHub" | "canManageSettings" | "checkOperatorSettings" | "memoryScope" | "stageThreeMemory" | "isMemoryClosing" | "activeRouterDestination">) {
  const { config, nowFn, projectionHub, canManageSettings, checkOperatorSettings, memoryScope, stageThreeMemory, isMemoryClosing, activeRouterDestination } = services;

  const readable = (note: MemoryNoteRow, principalId: string, scopeId: string, now: number) =>
    checkSourceReadAuthorized(config.host.govDb, { principalId, scopeId, sourceType: "memory",
      resourceId: "memory:" + note.domain, operation: "read" }).ok &&
    isNoteAccessible(config.host.govDb, note, { principalId, scopeId, now });

  const memoryDisclosureContext = (principalId: string) => {
    const stageThree = config.host.config.egressPolicy?.stage === 3;
    const model = stageThree ? activeRouterDestination(principalId) : config.operatorConnections?.active.model;
    if (!model || !config.host.config.l0RequiresDisclosure) return null;
    const scopeId = config.host.config.defaultScopeId ?? "scope:default";
    const domain = config.host.config.defaultMemoryDomain ?? "default";
    const { provider, modelId, baseUrl } = model;
    const target = { principalId, scopeId, provider, modelId, baseUrl };
    const grants = listDestinationDisclosureGrants(config.host.govDb, { ...target, slotName: "router" });
    const snapshot = freezeDomainL0Snapshot(config.host.govDb, { principalId, scopeId, domain, now: nowFn() });
    const additional = stageThree && hasActiveScopeAccess(config.host.govDb, scopeId, principalId)
      ? (config.host.govDb.prepare(`
          SELECT * FROM memory_notes WHERE principal_id = ? AND scope_id = ? AND tier IN ('L1', 'L2')
            AND deleted_at IS NULL AND quarantined = 0 AND (expires_at IS NULL OR expires_at > ?)
          ORDER BY created_at DESC LIMIT 100
        `).all(principalId, scopeId, nowFn()) as unknown as MemoryNoteRow[])
        .filter((note) => readable(note, principalId, scopeId, nowFn()))
        .map((note) => ({ noteId: note.note_id, title: note.title, version: note.version, contentDigest: note.content_digest, tier: note.tier }))
      : [];
    const notes = [...snapshot.notes.map((note) => ({ ...note, tier: "L0" })), ...additional].map((note) => {
      const sourceId = memoryModelSourceId(note.noteId, note.version);
      const grant = grants.find((row) => row.source_type === "memory" && row.source_id === sourceId &&
        row.provider === provider && row.model_id === modelId && row.base_url === baseUrl && row.slot_name === "*");
      const authorized = grants.some((row) => matchesMemoryDisclosureGrant(row, `memory:${note.noteId}`, `v${note.version}`));
      const confirmation = sha256Hex(JSON.stringify({ ...target, sourceId, content: note.contentDigest }));
      return { noteId: note.noteId, title: note.title, version: note.version, tier: note.tier, authorized, confirmation, sourceId, grant };
    });
    return { target, notes };
  };

  app.get("/api/memory/model-context", (c) => {
    const session = c.get("authSession");
    const context = memoryDisclosureContext(session.principalId);
    if (!context) return c.json({ available: false });
    const { provider, modelId, baseUrl, scopeId } = context.target;
    const canManage = canManageSettings(session.principalId);
    c.header("cache-control", "no-store");
    return c.json({
      available: true, provider, modelId, baseUrl, scopeId, canManage,
      notes: context.notes.map(({ noteId, title, version, tier, authorized, confirmation, grant }) => ({
        noteId, title, version, tier, authorized,
        ...(canManage ? { confirmation, managedGrant: Boolean(grant) } : {}),
      })),
    });
  });

  app.put("/api/memory/model-context/:noteId", checkOperatorSettings, bodyLimit({ maxSize: 2048 }), async (c) => {
    const context = memoryDisclosureContext(c.get("authSession").principalId);
    const note = context?.notes.find((entry) => entry.noteId === c.req.param("noteId"));
    if (!context || !note) return c.json({ ok: false, error: "memory_unavailable" }, 404);
    const input = await c.req.json<{ authorized?: boolean; confirmation?: string }>().catch(() => null);
    if (!input || typeof input.authorized !== "boolean" || input.confirmation !== note.confirmation) {
      return c.json({ ok: false, error: "memory_confirmation_required" }, 409);
    }
    // Re-resolve after parsing the body to guard against concurrency, expiry and source changes.
    const current = memoryDisclosureContext(c.get("authSession").principalId);
    const entry = current?.notes.find((item) => item.confirmation === note.confirmation);
    if (!current || !entry) return c.json({ ok: false, error: "memory_confirmation_required" }, 409);
    const now = nowFn();
    if (input.authorized && !entry.grant) {
      grantModelDisclosure(config.host.govDb, { ...current.target, sourceType: "memory", sourceId: entry.sourceId, slotName: "*", now });
    } else if (!input.authorized && entry.grant) {
      revokeModelDisclosureGrant(config.host.govDb, { grantId: entry.grant.grant_id, now, reason: "operator_revoked_memory_disclosure" });
    }
    return c.json({ ok: true });
  });

  app.get("/api/memory/events", (c) => {
    if (!stageThreeMemory) return c.json({ error: "stage3_required" }, 404);
    const session = c.get("authSession");
    const scopeId = c.req.query("scopeId") ?? memoryScope;
    const runtimeEpoch = config.host.runtimeEpoch;
    if (!hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) {
      return c.json({ error: "memory_forbidden" }, 403);
    }
    return streamSSE(c, async (stream) => {
      let previous = "";
      while (!isMemoryClosing() && !stream.aborted && config.host.runtimeEpoch === runtimeEpoch) {
        const now = nowFn();
        const live = config.host.govDb.prepare("SELECT 1 FROM sessions WHERE token_digest = ? AND revoked_at IS NULL AND expires_at > ?")
          .get(session.tokenDigest, now);
        if (!live || !hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) break;
        const review = memoryConsole(config.host, session.principalId, scopeId, now).review();
        const digest = sha256Hex(JSON.stringify(review));
        if (digest !== previous) {
          await stream.writeSSE({ event: "memory_changed", data: "{}" });
          previous = digest;
        }
        await stream.sleep(1000);
      }
    });
  });

  app.post("/api/memory", bodyLimit({ maxSize: 64_000 }), async (c) => {
    if (!stageThreeMemory) return c.json({ ok: false, error: "stage3_required" }, 404);
    const body: unknown = await c.req.json().catch(() => null);
    const scope = body && typeof body === "object" && "scopeId" in body ? body.scopeId : memoryScope;
    if (typeof scope !== "string") return c.json({ ok: false, error: "invalid_memory_scope" }, 400);
    const principalId = c.get("authSession").principalId;
    if (!hasActiveScopeAccess(config.host.govDb, scope, principalId)) return c.json({ ok: false, error: "memory_forbidden" }, 403);
    try {
      const receipt = memoryConsole(config.host, principalId, scope, nowFn()).write(body);
      await projectionHub.notifyAllActive("memory_saved");
      return c.json({ ok: true, ...receipt });
    } catch (error) {
      if (!(error instanceof MemoryWriteError)) throw error;
      return c.json({ ok: false, error: error.message }, error.status);
    }
  });

  app.post("/api/memory/dreaming/suggestions/:id/decide", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (!stageThreeMemory) return c.json({ ok: false, error: "stage3_required" }, 404);
    const body = await c.req.json<{ action?: unknown; revision?: unknown; scopeId?: unknown }>().catch(() => null);
    const scope = body?.scopeId ?? memoryScope;
    if (!body || (body.action !== "accept" && body.action !== "ignore") || typeof body.revision !== "string" ||
        typeof scope !== "string") return c.json({ ok: false, error: "invalid_dreaming_decision" }, 400);
    try {
      const decision = memoryConsole(config.host, c.get("authSession").principalId, scope, nowFn())
        .decide(c.req.param("id"), body.action, body.revision);
      await projectionHub.notifyAllActive("dreaming_decided");
      return c.json({ ok: true, ...decision });
    } catch (error) {
      if (!(error instanceof MemoryWriteError)) throw error;
      return c.json({ ok: false, error: error.message }, error.status);
    }
  });

  app.post("/api/memory/:noteId/restore", bodyLimit({ maxSize: 2048 }), async (c) => {
    if (!stageThreeMemory) return c.json({ ok: false, error: "stage3_required" }, 404);
    const body = await c.req.json<{ scopeId?: unknown; version?: unknown }>().catch(() => null);
    if (!body || typeof body.scopeId !== "string" || typeof body.version !== "number" ||
        !Number.isSafeInteger(body.version) || body.version < 1) return c.json({ ok: false, error: "invalid_memory" }, 400);
    try {
      memoryConsole(config.host, c.get("authSession").principalId, body.scopeId, nowFn()).restore(c.req.param("noteId"), body.version);
      await projectionHub.notifyAllActive("memory_restored");
      return c.json({ ok: true });
    } catch (error) {
      if (!(error instanceof MemoryWriteError)) throw error;
      return c.json({ ok: false, error: error.message }, error.status);
    }
  });

  app.get("/api/memory", (c) => {
    const session = c.get("authSession");
    const query = (c.req.query("q") ?? "").trim();
    const domain = c.req.query("domain") ?? config.host.config.defaultMemoryDomain ?? "default";
    const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
    const now = nowFn();
    if (stageThreeMemory && !hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId)) {
      return c.json({ ok: false, error: "memory_forbidden" }, 403);
    }
    const review = stageThreeMemory ? memoryConsole(config.host, session.principalId, scopeId, now).review() : undefined;

    const l0 = freezeDomainL0Snapshot(config.host.govDb, {
      principalId: session.principalId,
      scopeId,
      domain,
      now,
    });

    let notes: Array<{
      noteId: string;
      domain: string;
      tier: string;
      title: string;
      body: string;
      version: number;
      contentDigest: string;
      createdAt: number;
    }> = [];

    if (query.length > 0) {
      const rec = recallMemory(config.host.govDb, {
        principalId: session.principalId,
        scopeId,
        domain: c.req.query("domain") ? domain : undefined,
        query,
        maxHops: 2,
        now,
      });
      if (rec.ok) {
        notes = rec.items.map((item) => ({
          noteId: item.noteId,
          domain: item.domain,
          tier: item.tier,
          title: item.title,
          body: item.body,
          version: item.version,
          contentDigest: item.contentDigest,
          createdAt: now,
        }));
      }
    } else {
      const rawRows = config.host.govDb
        .prepare(
          `SELECT * FROM memory_notes
            WHERE principal_id = ? AND scope_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND quarantined = 0
              AND (expires_at IS NULL OR expires_at > ?)
            ORDER BY created_at DESC
            LIMIT 100`,
        )
        .all(session.principalId, scopeId, now) as unknown as MemoryNoteRow[];
      notes = rawRows.filter((n) => {
        if (!stageThreeMemory && !n.note_id.startsWith("dream:")) return true;
        return hasActiveScopeAccess(config.host.govDb, scopeId, session.principalId) &&
          readable(n, session.principalId, scopeId, now);
      }).map((n) => ({
        noteId: n.note_id,
        domain: n.domain,
        tier: n.tier,
        title: n.title,
        body: n.body,
        version: n.version,
        contentDigest: n.content_digest,
        createdAt: n.created_at,
      }));
    }

    const tombstones = config.host.govDb
      .prepare(
        `SELECT t.note_id, t.deleted_at, t.reason, n.title, n.domain
           FROM memory_tombstones t
           LEFT JOIN memory_notes n ON n.note_id = t.note_id
          WHERE ${stageThreeMemory ? "n.principal_id = ? AND n.scope_id = ?" : "n.principal_id = ? OR n.principal_id IS NULL"}
          ORDER BY t.deleted_at DESC
          LIMIT 50`,
      )
      .all(...(stageThreeMemory ? [session.principalId, scopeId] : [session.principalId])) as Array<{
      note_id: string;
      deleted_at: number;
      reason: string;
      title: string | null;
      domain: string | null;
    }>;

    return c.json({
      ok: true,
      ...(review ? { review, scopeId } : {}),
      l0Snapshot: {
        domain: l0.domain,
        noteCount: l0.notes.length,
        budgetStatus: l0.budgetStatus,
        renderedText: l0.renderedText,
        snapshotDigest: sha256Hex(l0.renderedText),
      },
      notes,
      tombstones: tombstones.map((t) => ({
        noteId: t.note_id,
        title: t.title ?? t.note_id,
        domain: t.domain ?? "unknown",
        deletedAt: t.deleted_at,
        reason: t.reason,
        ftsCleaned: !Boolean(
          config.host.govDb.prepare("SELECT 1 AS ok FROM memory_notes_fts WHERE note_id = ?").get(t.note_id),
        ),
      })),
    });
  });

  app.post("/api/memory/:noteId/forget", async (c) => {
    const session = c.get("authSession");
    const noteId = c.req.param("noteId");
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    const existing = config.host.govDb
      .prepare("SELECT note_id, principal_id, deleted_at, scope_id FROM memory_notes WHERE note_id = ?")
      .get(noteId) as { note_id: string; principal_id: string; deleted_at: number | null; scope_id: string } | undefined;
    if (!existing) {
      return c.json({ ok: false, error: "memory_note_not_found" }, 404);
    }
    if (existing.principal_id !== session.principalId ||
        (stageThreeMemory && !hasActiveScopeAccess(config.host.govDb, existing.scope_id, session.principalId))) {
      return c.json({ ok: false, error: "forbidden" }, 403);
    }
    const now = nowFn();
    deleteMemoryNoteWithTombstone(config.host.govDb, {
      noteId,
      reason: body.reason ?? "user_forgotten_in_console",
      now,
    });
    const tombstone = config.host.govDb
      .prepare("SELECT * FROM memory_tombstones WHERE note_id = ?")
      .get(noteId) as { note_id: string; deleted_at: number; reason: string } | undefined;
    const ftsRemaining = config.host.govDb
      .prepare("SELECT count(*) AS n FROM memory_notes_fts WHERE note_id = ?")
      .get(noteId) as { n: number };
    await projectionHub.notifyAllActive("memory_forgotten");
    return c.json({
      ok: true,
      noteId,
      tombstoneRecorded: Boolean(tombstone),
      deletedAt: tombstone?.deleted_at ?? now,
      ftsCleaned: ftsRemaining.n === 0,
      receipt: `tombstone:${noteId}@${tombstone?.deleted_at ?? now}`,
    });
  });
}
