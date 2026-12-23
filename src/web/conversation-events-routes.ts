import { streamSSE } from "hono/streaming";
import { conversationRevocationWatermark } from "./conversation-sources.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerConversationEvents(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "projectionHub" | "verifyConversationAccess" | "isWebClosing">) {
  const { config, nowFn, projectionHub, verifyConversationAccess, isWebClosing } = services;

  // V05: Principal-, epoch-, and conversation-scoped SSE with cursor continuity & Last-Event-ID
  app.get("/api/conversations/:id/events", async (c) => {
    const session = c.get("authSession");
    const convIdStr = c.req.param("id");
    const requestedEpoch = c.req.query("epoch");
    const targetEpoch =
      requestedEpoch && requestedEpoch.trim().length > 0 ? requestedEpoch.trim() : config.host.runtimeEpoch;
    const cursorRaw = c.req.header("last-event-id") ?? c.req.query("cursor") ?? null;

    if (!verifyConversationAccess(targetEpoch, convIdStr, session.principalId)) {
      return c.json({ error: "forbidden_or_not_found" }, 403);
    }

    const subRes = await projectionHub.openSubscription({
      tokenDigest: session.tokenDigest,
      principalId: session.principalId,
      runtimeEpoch: targetEpoch,
      conversationId: convIdStr,
      cursorRaw,
    });

    if (!subRes.ok) {
      if (subRes.resyncReason === "forbidden_or_not_found") {
        return c.json({ error: "forbidden_or_not_found" }, 403);
      }
      return streamSSE(c, async (stream) => {
        await stream.writeSSE({
          event: "resync",
          data: JSON.stringify({
            reason: subRes.resyncReason,
            streamInstanceId: subRes.streamInstanceId ?? null,
            currentSeq: subRes.currentSeq ?? null,
          }),
        });
      });
    }

    const { subscriber, unsubscribe, revocationWatermark: initialSourceRevokeWatermark } = subRes;
    if (isWebClosing()) {
      unsubscribe();
      return c.json({ error: "host_restarting" }, 503);
    }
    const isSessionAndAclStillValid = (): boolean => {
      const stillValid = config.host.govDb
        .prepare("SELECT revoked_at, expires_at FROM sessions WHERE token_digest = ?")
        .get(session.tokenDigest) as { revoked_at: number | null; expires_at: number } | undefined;
      if (!stillValid || stillValid.revoked_at !== null || nowFn() >= stillValid.expires_at) {
        return false;
      }
      return verifyConversationAccess(targetEpoch, convIdStr, session.principalId);
    };

    const hasSourceBeenRevokedSinceOpen = () => conversationRevocationWatermark(config.host, {
      principalId: session.principalId, runtimeEpoch: targetEpoch, conversationId: convIdStr,
    }, nowFn()) !== initialSourceRevokeWatermark;

    return streamSSE(c, async (stream) => {
      stream.onAbort(() => {
        unsubscribe();
      });
      let heartbeatAt = 0;
      try {
        for (;;) {
          if (isWebClosing()) break;
          if (!isSessionAndAclStillValid()) {
            break;
          }
          if (hasSourceBeenRevokedSinceOpen()) {
            // W2-S2: Immediately terminate old stream with 0 restricted business frames and invalidate cached projection!
            subscriber.queue.length = 0;
            projectionHub.invalidateConversation(
              { principalId: session.principalId, runtimeEpoch: targetEpoch, conversationId: convIdStr },
              "source_read_revoked",
            );
            await stream.writeSSE({
              event: "resync",
              data: JSON.stringify({ reason: "source_read_revoked" }),
            });
            return;
          }
          while (subscriber.queue.length > 0) {
            if (!isSessionAndAclStillValid()) {
              subscriber.queue.length = 0;
              return;
            }
            if (hasSourceBeenRevokedSinceOpen()) {
              subscriber.queue.length = 0;
              projectionHub.invalidateConversation(
                { principalId: session.principalId, runtimeEpoch: targetEpoch, conversationId: convIdStr },
                "source_read_revoked",
              );
              await stream.writeSSE({
                event: "resync",
                data: JSON.stringify({ reason: "source_read_revoked" }),
              });
              return;
            }
            const frame = subscriber.queue.shift()!;
            await stream.writeSSE({
              event: frame.event,
              ...(frame.id ? { id: frame.id } : {}),
              data: frame.data,
            });
            if (frame.event === "resync") {
              return;
            }
          }
          if (subscriber.closed) break;
          if (Date.now() >= heartbeatAt) {
            // A single SSE comment line flushes the connection without
            // creating a frame, advancing the cursor or dispatching data.
            await stream.write(": keepalive\n");
            heartbeatAt = Date.now() + 15_000;
          }
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 100);
            subscriber.wake = () => {
              clearTimeout(t);
              subscriber.wake = null;
              resolve();
            };
          });
        }
      } finally {
        unsubscribe();
      }
    });
  });
}
