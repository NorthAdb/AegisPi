import { bodyLimit } from "hono/body-limit";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerAttachments(app: WebApp, services: Pick<RouteServices,
  "config" | "verifyActiveEpochConversationAccess">) {
  const { config, verifyActiveEpochConversationAccess } = services;

  app.post("/api/conversations/:id/attachments", bodyLimit({ maxSize: 4_718_592 }), async (c) => {
    if (!config.host.attachmentsAvailable) return c.json({ error: "attachments_unavailable" }, 404);
    let filename: string;
    try { filename = decodeURIComponent(c.req.header("x-attachment-filename") ?? ""); }
    catch { return c.json({ error: "invalid_attachment_filename" }, 400); }
    const target = { runtimeEpoch: c.req.header("x-runtime-epoch") ?? "",
      conversationId: c.req.param("id"), principalId: c.get("authSession").principalId };
    if (target.runtimeEpoch !== config.host.runtimeEpoch || !verifyActiveEpochConversationAccess(target.conversationId, target.principalId)) {
      return c.json({ error: "attachment_forbidden" }, 403);
    }
    const file = config.host.uploadAttachment(target, filename, c.req.header("content-type") ?? "",
      Buffer.from(await c.req.arrayBuffer()));
    if (!file) return c.json({ error: "attachment_forbidden" }, 403);
    if ("error" in file) return c.json(file, file.error === "attachment_upload_failed" ? 500 : 400);
    return c.json({ ok: true, attachment: file }, 201);
  });

  app.get("/api/attachments/:id", (c) => {
    if (!config.host.attachmentsAvailable) return c.json({ error: "attachments_unavailable" }, 404);
    const file = config.host.accessAttachment(c.req.param("id"), c.get("authSession").principalId);
    if (!file) return c.json({ error: "attachment_forbidden" }, 403);
    const image = file.metadata.kind === "image";
    return c.body(new Uint8Array(file.bytes), 200, {
      "content-type": image ? file.metadata.mimeType : "application/octet-stream",
      "content-disposition": image ? "inline" : `attachment; filename*=UTF-8''${encodeURIComponent(file.metadata.filename).replace(/['()*]/g, (s) => "%" + s.charCodeAt(0).toString(16))}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    });
  });

  app.delete("/api/attachments/:id", (c) => {
    if (!config.host.attachmentsAvailable) return c.json({ error: "attachments_unavailable" }, 404);
    if (!config.host.accessAttachment(c.req.param("id"), c.get("authSession").principalId, true)) {
      return c.json({ error: "attachment_forbidden" }, 403);
    }
    return c.json({ ok: true });
  });
}
