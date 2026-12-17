import { listAuthorizedAuditLog, type AuditLogCategory } from "../governance/runs.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerAudit(app: WebApp, services: Pick<RouteServices,
  "config">) {
  const { config } = services;

  // --- §3.5 Topbar Authorized Audit Log ---
  app.get("/api/audit-log", (c) => {
    const session = c.get("authSession");
    const date = c.req.query("date") || undefined;
    const categoryRaw = c.req.query("category");
    const validCategories = new Set<AuditLogCategory>([
      "approval",
      "effect",
      "decision",
      "routine",
      "permission",
      "budget",
      "todo",
      "persona",
    ]);
    const category =
      categoryRaw && validCategories.has(categoryRaw as AuditLogCategory)
        ? (categoryRaw as AuditLogCategory)
        : undefined;
    const includeAll = c.req.query("includeAll") === "1" || c.req.query("includeAll") === "true";
    const beforeSeqRaw = c.req.query("beforeSeq");
    const beforeSeq = beforeSeqRaw && /^\d+$/.test(beforeSeqRaw) ? Number(beforeSeqRaw) : undefined;
    const limitRaw = c.req.query("limit");
    const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : 40;

    const result = listAuthorizedAuditLog(config.host.govDb, {
      principalId: session.principalId,
      activeRuntimeEpoch: config.host.runtimeEpoch,
      date,
      category,
      includeAll,
      beforeSeq,
      runId: c.req.query("runId"),
      triggerId: c.req.query("triggerId"),
      limit,
    });
    return c.json({ ok: true, ...result });
  });
}
