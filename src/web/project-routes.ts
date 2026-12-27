import { directConsole } from "./local-request.ts";
import { bodyLimit } from "hono/body-limit";
import { projectConsole, ProjectError } from "../runtime/project-console.ts";
import { createHandoffs } from "../runtime/project-handoff.ts";
import { parseCookieHeader, validateWebSession } from "./auth.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerProjects(app: WebApp, services: RouteServices, credentials: readonly string[]) {
  const { config, workflowEnabled, cookieName, nowFn, isWebClosing } = services;
  const handoff = createHandoffs();
  for (const operation of ["list", "detail", "save","search","highlight","handoff","context","withdraw","quote"] as const) {
    app.post("/api/projects/" + operation, bodyLimit({ maxSize: 128 * 1024,
      onError: c => c.json({ ok: false, error: "too_large" }, 413) }), async c => {
      c.header("cache-control", "no-store");
      if (!workflowEnabled) return c.json({ ok: false, error: "stage2_required" }, 404);
      const origin = c.req.header("origin");
      if (!origin || new URL(origin).host !== c.req.header("host"))
        return c.json({ ok: false, error: "invalid_origin" }, 403);
      if (new URL(c.req.url).search || c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
        return c.json({ ok: false, error: "invalid_project_input" }, 400);
      const session = c.get("authSession");
      const token = parseCookieHeader(c.req.header("cookie"))[cookieName];
      const current = () => {
        if (isWebClosing()) return false;
        const live = validateWebSession(config.host.govDb, token, nowFn());
        return live?.principalId === session.principalId && live.tokenDigest === session.tokenDigest;
      };
      let input: unknown;
      try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await c.req.raw.arrayBuffer())); }
      catch { return c.json({ ok: false, error: "invalid_project_input" }, 400); }
      if (!current()) return c.json({ ok: false, error: "unauthorized" }, 401);
      try {
        const result = await projectConsole(config.host, session.principalId, current, [...credentials, token!], operation, input,
          (project,fields,authority) => handoff(project,fields,session.tokenDigest,nowFn(),authority),session.tokenDigest,config.cognitive?.quoteCheck,c.req.raw.signal,directConsole(config,c.env,c.req.raw));
        return c.json({ ok: true, ...result });
      } catch (error) {
        if (error instanceof ProjectError) return c.json({ ok: false, error: error.message }, error.status);
        return c.json({ ok: false, error: "project_unavailable" }, 503);
      }
    });
  }
}
