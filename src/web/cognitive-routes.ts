import { wikiRequest } from "./wiki-request.ts";
import { wikiDecision } from "./wiki-review.ts";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import {
  cognitiveConsole,
  cognitiveSources,
  cognitiveStatuses,
  cognitiveVerdicts,
  type CognitiveEvent,
} from "../runtime/console-facade.ts";
import { hasActiveScopeAccess } from "../governance/access.ts";
import { parseCookieHeader, validateWebSession } from "./auth.ts";
import type { WebEnv, WebApp, RouteServices } from "./route-services.ts";

export function registerCognitive(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "workflowEnabled" | "cookieName" | "wikiHttp" | "reviewRefs" | "todoStreams">) {
  const { config, nowFn, workflowEnabled, cookieName, wikiHttp, reviewRefs, todoStreams } = services;

  type V3Context = Context<WebEnv>;
  type V3Console = ReturnType<typeof cognitiveConsole>;
  const withCognitive = (action: (c: V3Context, service: V3Console) => Response | Promise<Response>) =>
    async (c: V3Context) => {
      if (!config.cognitive || !workflowEnabled) return c.json({ ok: false, error: "cognitive_unavailable" }, 404);
      const { principalId } = c.get("authSession");
      const scopeId = c.req.query("scopeId") ?? config.host.config.defaultScopeId ?? "scope:default";
      if (!hasActiveScopeAccess(config.host.govDb, scopeId, principalId)) return c.json({ ok: false, error: "cognitive_forbidden" }, 403);
      let service: V3Console;
      try { service = cognitiveConsole(config.cognitive, principalId, scopeId); }
      catch { return c.json({ ok: false, error: "cognitive_vault_unavailable" }, 403); }
      try { return await action(c, service); }
      catch (error) {
        const code = error instanceof Error ? error.message : "";
        if (code === "wiki_search_busy") return c.json({ ok: false, error: code }, 429);
        if (code === "wiki_access_changed") return c.json({ ok: false, error: code }, 409);
        if (["capture_count_invalid", "capture_size_invalid", "invalid_web_url", "web_sensitive_data_blocked",
          "cognitive_sensitive_data_blocked", "cognitive_filter_invalid", "radar_source_invalid", "radar_content_blocked",
          "radar_url_private_blocked", "radar_dns_unavailable"].includes(code)) {
          return c.json({ ok: false, error: code }, 400);
        }
        if (["cognitive_item_not_ready", "wiki_metadata_conflict", "capture_vault_binding_changed",
          "cognitive_retry_quarantined", "cognitive_retry_invalid", "cognitive_retry_source_missing"].includes(code)) {
          return c.json({ ok: false, error: code }, 409);
        }
        if (["wiki_review_required", "wiki_revision_stale", "wiki_revision_unknown"].includes(code)) {
          return c.json({ ok: false, error: code }, 409);
        }
        if (code === "workspace_file_missing" || code === "wiki_review_unavailable") {
          return c.json({ ok: false, error: "not_found" }, 404);
        }
        return c.json({ ok: false, error: "cognitive_request_denied" }, 403);
      }
    };
  async function readTaskRequest(c: V3Context, invalid: "watch_invalid" | "research_invalid") {
    const origin = c.req.header("origin");
    if (!origin || new URL(origin).host !== c.req.header("host")) return c.json({ ok: false, error: "invalid_origin" }, 403);
    if (Object.keys(c.req.query()).some(key => key !== "scopeId") ||
        c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return c.json({ ok: false, error: invalid }, 400);
    }
    let body: unknown;
    try { body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await c.req.raw.arrayBuffer())); }
    catch { return c.json({ ok: false, error: invalid }, 400); }
    const current = () => validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName],
      nowFn())?.tokenDigest === c.get("authSession").tokenDigest;
    return { body, current };
  }

  for (const operation of ["options", "choices", "preview", "create", "receipt", "list", "detail", "check", "revise", "cancel", "locate"]) {
    app.post("/api/v3/watch/" + operation, bodyLimit({ maxSize: 64 * 1024,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const input = await readTaskRequest(c, "watch_invalid");
      if (input instanceof Response) return input;
      if (!input.current()) return c.json({ error: "unauthorized" }, 401);
      const { body, current } = input;
      return withCognitive(async (ctx, service) => {
        if (!service.canCapture) return ctx.json({ ok: false, error: "watch_blocked" }, 403);
        try {
          const result = await service.radar.watch(operation, body);
          if (!current()) return ctx.json({ error: "unauthorized" }, 401);
          return ctx.json(result);
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (code === "watch_invalid" || code === "watch_address_blocked") return ctx.json({ ok: false, error: code }, 400);
          if (code === "watch_not_found") return ctx.json({ ok: false, error: code }, 404);
          if (["watch_stale", "watch_busy", "watch_rate_limited", "watch_receipt_conflict"].includes(code)) {
            return ctx.json({ ok: false, error: code }, 409);
          }
          if (code === "host_unavailable" || code === "watch_unavailable") return ctx.json({ ok: false, error: "watch_unavailable" }, 503);
          return ctx.json({ ok: false, error: "watch_blocked" }, 403);
        }
      })(c);
    });
  }
  for (const operation of ["options", "list", "create", "receipt", "detail", "cancel", "pause", "resume", "locate"]) {
    app.post("/api/v3/research/" + operation, bodyLimit({ maxSize: 64 * 1024,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const input = await readTaskRequest(c, "research_invalid");
      if (input instanceof Response) return input;
      if (!input.current()) return c.json({ error: "unauthorized" }, 401);
      const { body } = input;
      return withCognitive((ctx, service) => {
        if (!service.canCapture) return ctx.json({ ok: false, error: "research_unavailable" }, 403);
        try { return ctx.json(service.research(operation, body)); }
        catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (code === "research_invalid") return ctx.json({ ok: false, error: code }, 400);
          if (code === "research_not_found") return ctx.json({ ok: false, error: code }, 404);
          if (code === "research_receipt_conflict" || code === "research_stale") return ctx.json({ ok: false, error: code }, 409);
          if (code === "research_unavailable") return ctx.json({ ok: false, error: code }, 503);
          return ctx.json({ ok: false, error: "research_blocked" }, 403);
        }
      })(c);
    });
  }
  const cognitivePagination = (c: V3Context) => {
    const limit = Number(c.req.query("limit") ?? 25);
    const offset = Number(c.req.query("offset") ?? 0);
    if (!Number.isInteger(limit) || !Number.isSafeInteger(offset) || limit < 1 || limit > 50 || offset < 0) {
      throw new Error("cognitive_filter_invalid");
    }
    return { limit, offset };
  };
  app.post("/api/v3/cognitive/capture-batch", bodyLimit({ maxSize: 2 * 1024 * 1024 }), withCognitive(async (c, service) => {
    const body = await c.req.json().catch(() => null) as { text?: unknown; preview?: unknown; mode?: unknown } | null;
    if (typeof body?.text !== "string") return c.json({ ok: false, error: "capture_size_invalid" }, 400);
    const mode = body.mode ?? "auto";
    if (mode !== "auto" && mode !== "briefing" && mode !== "batch" && mode !== "note") throw new Error("cognitive_filter_invalid");
    if (body.preview === true) return c.json({ ok: true, ...service.preview(body.text, mode) });
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    return c.json({ ok: true, items: service.capture(body.text, mode) }, 202);
  }));
  app.get("/api/v3/cognitive/items", withCognitive((c, service) => {
    const status = c.req.query("status");
    const verdict = c.req.query("verdict");
    const sourceKind = c.req.query("source_kind");
    if ((status !== undefined && !cognitiveStatuses.some((value) => value === status)) ||
        (verdict !== undefined && !cognitiveVerdicts.some((value) => value === verdict)) ||
        (sourceKind !== undefined && !cognitiveSources.some((value) => value === sourceKind))) {
      throw new Error("cognitive_filter_invalid");
    }
    const view = (["active", "dismissed", "failed", "all"] as const).find((value) => value === (c.req.query("view") ?? "active"));
    if (!view) throw new Error("cognitive_filter_invalid");
    return c.json({ ok: true, canCapture: service.canCapture, items: service.items({
      ...cognitivePagination(c), status, verdict, sourceKind, view, hideSkipped: c.req.query("hideSkipped") === "1",
    }) });
  }));
  // Search text belongs in the request body, outside URL histories and logs.
  app.post("/api/v3/cognitive/items/search", bodyLimit({ maxSize: 2048 }), withCognitive(async (c, service) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.query !== "string" || body.query.length > 128 || /[\u0000-\u001f]/u.test(body.query)) {
      throw new Error("cognitive_filter_invalid");
    }
    return c.json({ ok: true, items: service.items({
      ...cognitivePagination(c), view: "all", materialQuery: body.query.trim(),
    }) });
  }));
  app.get("/api/v3/cognitive/items/:id", withCognitive((c, service) => {
    const item = service.item(c.req.param("id") ?? "");
    return item ? c.json({ ok: true, item }) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/cognitive/items/dismiss-skipped", withCognitive((c, service) =>
    c.json({ ok: true, count: service.dismissSkipped() })));
  app.post("/api/v3/cognitive/items/:id/dismiss", bodyLimit({ maxSize: 1024 }), withCognitive(async (c, service) => {
    const body = await c.req.json<{ dismissed?: unknown }>().catch(() => null);
    if (typeof body?.dismissed !== "boolean") return c.json({ ok: false, error: "cognitive_filter_invalid" }, 400);
    const item = service.dismiss(c.req.param("id") ?? "", body.dismissed);
    return item ? c.json({ ok: true, item }) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/cognitive/items/:id/review-summary", bodyLimit({ maxSize: 1024 }), withCognitive(async (c, service) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const body = await c.req.json<{ digest?: unknown }>().catch(() => null);
    service.reviewSummary(c.req.param("id") ?? "", body?.digest);
    return c.json({ ok: true }, 202);
  }));
  app.post("/api/v3/cognitive/items/:id/supplement", bodyLimit({ maxSize: 512 * 1024 }), withCognitive(async (c, service) => {
    if (!service.canCapture) return c.json({ ok: false, error: "cognitive_forbidden" }, 403);
    const body = await c.req.json().catch(() => null);
    if (typeof body?.text !== "string" || !body.text.trim() || Object.keys(body).length !== 1)
      throw new Error("cognitive_filter_invalid");
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const result = service.supplement(c.req.param("id") ?? "", body.text);
    return c.json({ ok: true, ...result }, result.duplicate ? 200 : 202);
  }));
  app.post("/api/v3/cognitive/items/:id/retry", withCognitive((c, service) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const item = service.retry(c.req.param("id") ?? "");
    return item ? c.json({ ok: true, item }, 202) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/cognitive/items/:id/compile-wiki", withCognitive((c, service) => {
    if (!config.host.isAcceptingCommands) return c.json({ ok: false, error: "host_unavailable" }, 503);
    const item = service.compile(c.req.param("id") ?? "");
    return item ? c.json({ ok: true, item }, 202) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.post("/api/v3/wiki/proposals/:id/heading", bodyLimit({ maxSize: 1024 }), withCognitive(async (c, service) => {
    if (!service.canCapture || !config.host.isAcceptingCommands) return c.json({ ok: false }, 403);
    const body = await c.req.json<{ heading?: unknown }>().catch(() => null);
    return c.json({ ok: true, proposal: service.retitle(c.req.param("id") ?? "", body?.heading) });
  }));
  app.get("/api/v3/wiki/proposals", withCognitive((c, service) => {
    const filters = cognitivePagination(c);
    const status = c.req.query("status") ?? null;
    const states = ["PENDING", "APPLIED", "CONFLICT_SAVED", "REJECTED", "SUPERSEDED",
      "NEEDS_REVIEW", "WRITING", "UNKNOWN"] as const;
    if (status !== null && !states.some((value) => value === status)) throw new Error("cognitive_filter_invalid");
    const origin = c.req.query("origin_kind");
    if (origin !== undefined && origin !== "lint" && origin !== "ingest") throw new Error("cognitive_filter_invalid");
    const proposals = service.proposals(states.find((value) => value === status) ?? null, filters.limit, filters.offset, origin);
    // Count only rows the current principal can still open. Bound file rechecks for large inboxes.
    if (c.req.query("includePending") === "1" && status === null && !origin) {
      const awaiting = service.proposals("PENDING", 100, 0).length;
      const pendingCount = awaiting === 100 ? 100 : awaiting + service.proposals("NEEDS_REVIEW", 100 - awaiting, 0).length;
      return c.json({ ok: true, proposals, pendingCount });
    }
    return c.json({ ok: true, proposals });
  }));
  for (const action of ["review", "rebuild", "apply", "reject"] as const) {
    app.post("/api/v3/wiki/proposals/:id/" + action, bodyLimit({ maxSize: 8192,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host")?.toLowerCase()) {
        return c.json({ ok: false, error: "invalid_origin" }, 403);
      }
      const input = await wikiDecision(action, c.req.raw);
      // Do not carry a session, scope or binding across an asynchronous body read.
      const session = validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName], nowFn());
      if (!session) return c.json({ error: "unauthorized" }, 401);
      return withCognitive((ctx, service) => {
        if (action !== "reject" && !service.canCapture) return ctx.json({ ok: false, error: "cognitive_forbidden" }, 403);
        if (!input || Object.keys(ctx.req.query()).some(key => key !== "scopeId") ||
            (ctx.req.queries("scopeId")?.length ?? 0) > 1) return ctx.json({ ok: false, error: "invalid_request" }, 400);
        if (!config.host.isAcceptingCommands) return ctx.json({ ok: false, error: "host_unavailable" }, 503);
        const id = ctx.req.param("id") ?? "";
        const unavailable = () => ctx.json({ ok: false, error: "not_found" }, 404);
        if (action === "rebuild") {
          const item = service.rebuild(id);
          return item ? ctx.json({ ok: true, item }, 202) : unavailable();
        }
        const scope = { session: session.tokenDigest, scopeId: service.owner.scopeId, id, policy: service.reviewEpoch() };
        if (action === "review") {
          const result = service.review(id);
          if (!result || service.reviewEpoch() !== scope.policy) return unavailable();
          const { reviewDigest, ...proposal } = result;
          const reviewRef = proposal.canApply && proposal.status === "PENDING" && reviewDigest
            ? reviewRefs.issue(scope, reviewDigest) : null;
          return ctx.json({ ok: true, proposal, reviewRef });
        }
        const digest = input.reviewRef ? reviewRefs.resolve(scope, input.reviewRef) : undefined;
        if (digest === null) return unavailable();
        // Only the runtime may identify a newly created, compatible lint fix.
        // Ingest approvals without a reviewed revision are rejected there.
        const proposal = action === "apply" ? service.apply(id, digest) : service.reject(id);
        if (!proposal) return unavailable();
        if (proposal.status === "WRITING" || proposal.status === "UNKNOWN") {
          return ctx.json({ ok: false, error: "wiki_revision_unknown" }, 409);
        }
        if (action === "apply" ? proposal.status !== "APPLIED" && proposal.status !== "CONFLICT_SAVED"
          : proposal.status !== "REJECTED") return ctx.json({ ok: false, error: "wiki_revision_stale" }, 409);
        return ctx.json({ ok: true, proposal });
      })(c);
    });
  }
  for (const operation of ["search", "locate"] as const) {
    app.post("/api/v3/wiki/" + operation, bodyLimit({ maxSize: 8192,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host")) return c.json({ ok: false, error: "invalid_origin" }, 403);
      const input = await wikiRequest(operation, c.req.raw);
      const session = validateWebSession(config.host.govDb, parseCookieHeader(c.req.header("cookie"))[cookieName], nowFn());
      if (!session) return c.json({ error: "unauthorized" }, 401);
      return withCognitive(async (ctx, service) => {
        if (!service.canCapture) return ctx.json({ ok: false, error: "cognitive_forbidden" }, 403);
        if (!input || Object.keys(ctx.req.query()).some(key => key !== "scopeId")) {
          return ctx.json({ ok: false, error: "invalid_request" }, 400);
        }
        if (input.operation === "search") {
          const token = parseCookieHeader(ctx.req.header("cookie"))[cookieName];
          return ctx.json(await wikiHttp.search(service, session.tokenDigest, input.query, input.limit, () => {
            const current = validateWebSession(config.host.govDb, token, nowFn());
            if (ctx.req.raw.signal.aborted || current?.tokenDigest !== session.tokenDigest ||
                current.principalId !== service.owner.principalId ||
                !hasActiveScopeAccess(config.host.govDb, service.owner.scopeId, current.principalId)) {
              throw new Error("wiki_access_changed");
            }
          }));
        }
        const result = wikiHttp.locate(service, session.tokenDigest, input.ref);
        if (typeof result === "string") return ctx.json({ ok: false, error: result }, result === "not_found" ? 404 : 409);
        return ctx.json(result);
      })(c);
    });
  }
  app.get("/api/v3/wiki/tree", withCognitive((c, service) => {
    const directory = c.req.query("directory");
    const selected = (["raw", "wiki", "briefings", "_conflicts"] as const).find((value) => value === directory);
    if (directory !== undefined && !selected) return c.json({ ok: false, error: "vault_path_forbidden" }, 403);
    return c.json({ ok: true, files: c.req.query("titles") === "1" ? service.titledTree(selected) : service.tree(selected) });
  }));
  app.get("/api/v3/wiki/file", withCognitive((c, service) => {
    const file = service.file(c.req.query("path") ?? "");
    return c.json({ ok: true, file });
  }));
  app.post("/api/v3/radar/briefing/refresh", withCognitive(async (c, service) => {
    await service.radar.refreshBriefing();
    return c.json({ ok: true, ...service.radar.inbox() });
  }));
  app.get("/api/v3/wiki/lint/status", withCognitive((c, service) =>
    c.json({ ok: true, ...service.radar.lintStatus(), canRun: service.canCapture })));
  app.post("/api/v3/wiki/lint/run", withCognitive(async (c, service) => {
    await service.radar.lint();
    return c.json({ ok: true, ...service.radar.lintStatus() });
  }));
  app.get("/api/v3/radar/inbox", withCognitive((c, service) => c.json({ ok: true, ...service.radar.inbox() })));
  app.get("/api/v3/radar/grok-focus-prompt", withCognitive((c, service) => c.json({ ok: true, prompt: service.radar.focus() })));
  app.get("/api/v3/radar/sources", withCognitive((c, service) => c.json({ ok: true, sources: service.radar.sources() })));
  app.get("/api/v3/cognitive/costs", withCognitive((c, service) => c.json({ ok: true, ...service.radar.costs() })));
  app.post("/api/v3/radar/sources", bodyLimit({ maxSize: 8192 }), withCognitive(async (c, service) => {
    const source = await service.radar.save(await c.req.json().catch(() => null));
    return c.json({ ok: true, source }, 201);
  }));
  app.patch("/api/v3/radar/sources/:id", bodyLimit({ maxSize: 8192 }), withCognitive(async (c, service) => {
    const source = await service.radar.save(await c.req.json().catch(() => null), c.req.param("id") ?? "");
    return source ? c.json({ ok: true, source }) : c.json({ ok: false, error: "not_found" }, 404);
  }));
  app.delete("/api/v3/radar/sources/:id", withCognitive((c, service) =>
    service.radar.delete(c.req.param("id") ?? "") ? c.json({ ok: true }) : c.json({ ok: false, error: "not_found" }, 404)));
  app.post("/api/v3/radar/sources/:id/pull", withCognitive(async (c, service) => {
    const result = await service.radar.pull(c.req.param("id") ?? "");
    if (!result) return c.json({ ok: false, error: "not_found" }, 404);
    return result.state === "failed" ? c.json({ ok: false, error: result.errorCode ?? "radar_pull_failed" }, 502) : c.json({ ok: true, ...result });
  }));
  app.get("/api/v3/cognitive/events", withCognitive((c, service) => {
    const session = c.get("authSession");
    const epoch = config.host.runtimeEpoch;
    return streamSSE(c, async (stream) => {
      const pending = new Map<string, { event: CognitiveEvent; id: string }>();
      let wake: (() => void) | undefined;
      const abort = () => stream.abort();
      todoStreams.set(abort, session.tokenDigest);
      stream.onAbort(() => wake?.());
      const off = config.cognitive!.subscribe((owner, event, id) => {
        if (owner.principalId !== service.owner.principalId || owner.scopeId !== service.owner.scopeId ||
            owner.vaultBinding !== service.owner.vaultBinding) return;
        if (pending.size >= 100) { abort(); return; }
        pending.set(event + id, { event, id });
        wake?.();
      });
      try {
        await stream.writeSSE({ event: "cognitive_snapshot", data: "{}" });
        while (!stream.aborted && config.host.runtimeEpoch === epoch) {
          const live = config.host.govDb.prepare("SELECT 1 FROM sessions WHERE token_digest = ? AND revoked_at IS NULL AND expires_at > ?")
            .get(session.tokenDigest, nowFn());
          if (!live) break;
          try {
            const active = cognitiveConsole(config.cognitive!, session.principalId, service.owner.scopeId);
            if (active.owner.vaultBinding !== service.owner.vaultBinding) break;
          } catch { break; }
          const events = [...pending.values()];
          pending.clear();
          for (const { event, id } of events) await stream.writeSSE({ event, data: event === "research_updated" || event === "watch_updated" ? "{}" : JSON.stringify({ id }) });
          if (!events.length) await stream.writeSSE({ event: "heartbeat", data: "{}" });
          if (!pending.size && !stream.aborted) await new Promise<void>((resolve) => {
            const timeout = setTimeout(() => wake?.(), 8_000);
            wake = () => { clearTimeout(timeout); wake = undefined; resolve(); };
          });
        }
      } finally {
        off();
        todoStreams.delete(abort);
      }
    });
  }));
}
