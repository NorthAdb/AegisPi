import { randomUUID } from "node:crypto";
import { canonicalJson } from "../governance/canonical.ts";

export interface ProjectionEvent {
  seq: number;
  streamInstanceId: string;
  event: "snapshot" | "delta" | "partial";
  cursor: string;
  occurredAt: number;
  revocationWatermark: string;
  payload: Record<string, unknown>;
}

export interface ProjectionSnapshotEnvelope<TSnapshot extends Record<string, unknown>> {
  snapshot: TSnapshot;
  cursor: string;
  streamInstanceId: string;
  seq: number;
}

export interface ProjectionSubscriber {
  id: string;
  tokenDigest: string;
  principalId: string;
  runtimeEpoch: string;
  conversationId: string;
  queue: Array<{ event: string; id?: string; data: string }>;
  closed: boolean;
  wake: (() => void) | null;
  close: (reason?: string) => void;
}

export interface ProjectionSourceAttach {
  detach: () => void;
}

export interface ProjectionHubOptions<TSnapshot extends Record<string, unknown>> {
  buildSnapshot: (params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
  }) => Promise<TSnapshot | null>;
  /** W2-S2: Live source-read revocation watermark so historical frames & subscriptions invalidate immediately on revocation. */
  getRevocationWatermark?: (params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
  }) => string;
  attachPiObserver?: (params: {
    runtimeEpoch: string;
    conversationId: string;
    onUpdate: (kind: "pi_view" | "pi_task_graph", detail?: Record<string, unknown>) => void;
    onEnd: (reason: string) => void;
  }) => Promise<ProjectionSourceAttach | null>;
  maxHistory?: number;
  maxClientQueue?: number;
  now?: () => number;
}

interface ConversationProjection<TSnapshot extends Record<string, unknown>> {
  key: string;
  principalId: string;
  runtimeEpoch: string;
  conversationId: string;
  streamInstanceId: string;
  seq: number;
  latestSnapshot: TSnapshot;
  latestSnapshotDigest: string;
  lastRevocationWatermark: string;
  events: ProjectionEvent[];
  subscribers: Set<ProjectionSubscriber>;
  piAttach: ProjectionSourceAttach | null;
  invalidated: boolean;
  invalidationReason: string | null;
  rebuilding: Promise<void> | null;
  pendingRefresh: { reason: string; detail?: Record<string, unknown>; forcedEventKind?: "delta" | "partial" } | null;
  refreshGeneration: number;
}

export function formatCursor(streamInstanceId: string, seq: number): string {
  return `${streamInstanceId}:${seq}`;
}

export function parseCursor(raw: string | null | undefined): { streamInstanceId: string; seq: number } | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const idx = trimmed.lastIndexOf(":");
  if (idx <= 0) return null;
  const streamInstanceId = trimmed.slice(0, idx);
  const seqStr = trimmed.slice(idx + 1);
  if (!/^\d+$/.test(seqStr)) return null;
  const seq = Number(seqStr);
  if (!Number.isSafeInteger(seq) || seq < 0) return null;
  return { streamInstanceId, seq };
}

export class ConversationProjectionHub<TSnapshot extends Record<string, unknown>> {
  readonly #options: ProjectionHubOptions<TSnapshot>;
  readonly #projections = new Map<string, ConversationProjection<TSnapshot>>();
  readonly #initializing = new Map<string, {
    runtimeEpoch: string;
    cancel(): void;
    ready: Promise<ConversationProjection<TSnapshot> | null>;
  }>();
  #closed = false;
  #maxHistory: number;
  #maxClientQueue: number;
  readonly #now: () => number;

  constructor(options: ProjectionHubOptions<TSnapshot>) {
    this.#options = options;
    this.#maxHistory = options.maxHistory ?? 200;
    this.#maxClientQueue = options.maxClientQueue ?? 32;
    this.#now = options.now ?? (() => Date.now());
  }

  setLimits(opts: { maxHistory?: number; maxClientQueue?: number }): void {
    if (typeof opts.maxHistory === "number" && opts.maxHistory >= 1) {
      this.#maxHistory = opts.maxHistory;
    }
    if (typeof opts.maxClientQueue === "number" && opts.maxClientQueue >= 1) {
      this.#maxClientQueue = opts.maxClientQueue;
    }
  }

  #keyOf(principalId: string, runtimeEpoch: string, conversationId: string): string {
    return `${principalId}|${runtimeEpoch}|${conversationId}`;
  }

  #readRevocationWatermark(principalId: string, runtimeEpoch: string, conversationId: string): string {
    return (
      this.#options.getRevocationWatermark?.({
        principalId,
        runtimeEpoch,
        conversationId,
      }) ?? ""
    );
  }

  async #getOrInitProjection(
    principalId: string,
    runtimeEpoch: string,
    conversationId: string,
  ): Promise<ConversationProjection<TSnapshot> | null> {
    if (this.#closed) return null;
    const key = this.#keyOf(principalId, runtimeEpoch, conversationId);
    const inflight = this.#initializing.get(key);
    if (inflight) return inflight.ready;
    const existing = this.#projections.get(key);
    if (existing) return existing;

    const identity = { principalId, runtimeEpoch, conversationId };
    let cancelled = false;
    let buffered = false;
    let viewTimer: ReturnType<typeof setTimeout> | undefined;
    let observer: ProjectionSourceAttach | null = null;
    let proj: ConversationProjection<TSnapshot> | undefined;
    const detach = () => {
      cancelled = true;
      clearTimeout(viewTimer);
      const handle = observer;
      observer = null;
      try {
        handle?.detach();
      } catch {
        // A failed source close must not prevent purging history and subscriber queues.
        console.warn("projection_detach_failed");
      }
    };
    const cancel = (reason: string) => {
      if (proj) this.#invalidateProjection(proj, reason);
      else detach();
    };
    const refresh = (kind: string, detail?: Record<string, unknown>) => {
      viewTimer = undefined;
      if (!proj || cancelled) return;
      // Failed refreshes already close the stream. Observer callbacks have no caller to reject to.
      void this.#refreshProjection(proj, kind, detail).catch(() => {});
    };
    const initialize = async () => {
      if (cancelled) return null;
      // Subscribe before reading. One dirty bit is sufficient because reconciliation reads all state.
      observer = await this.#options.attachPiObserver?.({
        runtimeEpoch, conversationId,
        onUpdate: (kind, detail) => {
          if (cancelled) return;
          if (!proj) {
            buffered = true;
          } else if (kind === "pi_view" && (detail?.streaming === true || typeof detail?.entries === "number")) {
            viewTimer ??= setTimeout(() => refresh(kind), 40);
          } else {
            clearTimeout(viewTimer);
            refresh(kind, detail);
          }
        },
        onEnd: reason => cancel(`source_observer_ended:${reason}`),
      }) ?? null;
      if (cancelled) return null;

      const watermark = () => this.#readRevocationWatermark(principalId, runtimeEpoch, conversationId);
      let revision = watermark();
      let snapshot = await this.#options.buildSnapshot(identity);
      if (!snapshot || cancelled) return null;
      const after = watermark();
      if (after !== revision) {
        revision = after;
        snapshot = await this.#options.buildSnapshot(identity);
        if (!snapshot || cancelled || watermark() !== revision) return null;
      }

      const streamInstanceId = `str_${randomUUID().slice(0, 12)}`;
      const seq = 1;
      const cursor = formatCursor(streamInstanceId, seq);
      const stamped = { ...snapshot, streamInstanceId, seq, cursor, snapshotVersion: seq };
      proj = {
        key, ...identity, streamInstanceId, seq,
        latestSnapshot: stamped,
        latestSnapshotDigest: canonicalJson(snapshot),
        lastRevocationWatermark: revision,
        events: [{
          seq, streamInstanceId, event: "snapshot", cursor, occurredAt: this.#now(),
          revocationWatermark: revision, payload: stamped,
        }],
        subscribers: new Set(),
        piAttach: { detach },
        invalidated: false,
        invalidationReason: null,
        rebuilding: null,
        pendingRefresh: null,
        refreshGeneration: 0,
      };
      if (buffered) await this.#refreshProjection(proj, "buffered_reconcile");
      if (cancelled || proj.invalidated) return null;
      this.#projections.set(key, proj);
      return proj;
    };

    // Register cancellation before calling into either source, including synchronous callbacks.
    const pending = {
      runtimeEpoch, cancel: () => cancel("initialization_cancelled"),
      ready: Promise.resolve().then(initialize),
    };
    this.#initializing.set(key, pending);
    try {
      return await pending.ready;
    } finally {
      this.#initializing.delete(key);
      if (!proj || this.#projections.get(key) !== proj) detach();
    }
  }

  async getSnapshotAndCursor(params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
  }): Promise<ProjectionSnapshotEnvelope<TSnapshot> | null> {
    const proj = await this.#getOrInitProjection(
      params.principalId,
      params.runtimeEpoch,
      params.conversationId,
    );
    if (!proj) return null;
    // Always reconcile latest committed governance/SDK state before copying snapshot & cursor atomically
    await this.#refreshProjection(proj, "snapshot_read");
    if (proj.invalidated) {
      if (proj.invalidationReason !== "source_read_revoked") return null;
      // Re-init fresh stream instance after invalidation
      const rebuilt = await this.#getOrInitProjection(
        params.principalId,
        params.runtimeEpoch,
        params.conversationId,
      );
      if (!rebuilt || rebuilt.invalidated) return null;
      return {
        snapshot: structuredClone(rebuilt.latestSnapshot),
        cursor: formatCursor(rebuilt.streamInstanceId, rebuilt.seq),
        streamInstanceId: rebuilt.streamInstanceId,
        seq: rebuilt.seq,
      };
    }
    return {
      snapshot: structuredClone(proj.latestSnapshot),
      cursor: formatCursor(proj.streamInstanceId, proj.seq),
      streamInstanceId: proj.streamInstanceId,
      seq: proj.seq,
    };
  }

  async notifyConversationChanged(params: {
    runtimeEpoch: string;
    conversationId: string;
    reason?: string;
    eventKind?: "delta" | "partial";
    detail?: Record<string, unknown>;
  }): Promise<void> {
    const targets: Array<ConversationProjection<TSnapshot>> = [];
    for (const proj of this.#projections.values()) {
      if (
        !proj.invalidated &&
        proj.runtimeEpoch === params.runtimeEpoch &&
        proj.conversationId === params.conversationId
      ) {
        targets.push(proj);
      }
    }
    for (const proj of targets) {
      await this.#refreshProjection(
        proj,
        params.reason ?? "governance_mutation",
        params.detail,
        params.eventKind,
      );
    }
  }

  async notifyAllActive(reason = "global_mutation"): Promise<void> {
    // A global change makes idle history stale. Reconnect through a new authorized snapshot.
    const failures: unknown[] = [];
    for (const proj of [...this.#projections.values()]) {
      if (!proj.subscribers.size && !proj.rebuilding) this.#invalidateProjection(proj, "idle");
      else {
        try {
          await this.#refreshProjection(proj, reason);
        } catch (error) {
          // A broken source cannot suppress another conversation's revocation.
          failures.push(error);
        }
      }
    }
    if (failures.length) throw new AggregateError(failures, "projection_refresh_failed");
  }

  async #refreshProjection(
    proj: ConversationProjection<TSnapshot>,
    reason: string,
    detail?: Record<string, unknown>,
    forcedEventKind?: "delta" | "partial",
  ): Promise<void> {
    if (proj.invalidated) return;
    // W2-S4: Strictly serialize refreshes per conversation!
    // If a refresh is already in flight, coalesce into pendingRefresh and await the full drain
    // so an older async buildSnapshot() can NEVER publish a higher seq after a newer read!
    if (proj.rebuilding) {
      proj.pendingRefresh = {
        reason,
        detail,
        forcedEventKind: forcedEventKind ?? proj.pendingRefresh?.forcedEventKind,
      };
      await proj.rebuilding;
      return;
    }

    const runLoop = async (): Promise<void> => {
      let curReason = reason;
      let curDetail = detail;
      let curForced = forcedEventKind;

      for (;;) {
        if (proj.invalidated) return;
        const watermarkBefore = this.#readRevocationWatermark(
          proj.principalId,
          proj.runtimeEpoch,
          proj.conversationId,
        );
        if (watermarkBefore !== proj.lastRevocationWatermark) {
          // W2-S2: Immediately purge pre-revocation buffered history and terminate existing streams!
          this.#invalidateProjection(proj, "source_read_revoked");
          return;
        }
        const myGen = ++proj.refreshGeneration;
        const fresh = await this.#options.buildSnapshot({
          principalId: proj.principalId,
          runtimeEpoch: proj.runtimeEpoch,
          conversationId: proj.conversationId,
        });
        if (proj.invalidated) return;
        const watermarkAfter = this.#readRevocationWatermark(
          proj.principalId,
          proj.runtimeEpoch,
          proj.conversationId,
        );
        if (watermarkAfter !== proj.lastRevocationWatermark) {
          this.#invalidateProjection(proj, "source_read_revoked");
          return;
        }
        // If another newer generation somehow advanced, discard stale result
        if (myGen !== proj.refreshGeneration) {
          if (!proj.pendingRefresh) return;
        } else if (!fresh) {
          this.#invalidateProjection(proj, "acl_revoked_or_removed");
          return;
        } else {
          const freshDigest = canonicalJson(fresh);
          if (freshDigest !== proj.latestSnapshotDigest || curForced) {
            const nextSeq = proj.seq + 1;
            const cursor = formatCursor(proj.streamInstanceId, nextSeq);
            const stampedSnap = {
              ...fresh,
              streamInstanceId: proj.streamInstanceId,
              seq: nextSeq,
              cursor,
              snapshotVersion: nextSeq,
            } as TSnapshot;

            const ev: ProjectionEvent = {
              seq: nextSeq,
              streamInstanceId: proj.streamInstanceId,
              event: curForced ?? "delta",
              cursor,
              occurredAt: this.#now(),
              revocationWatermark: watermarkAfter,
              payload: {
                reason: curReason,
                ...(curDetail ? { detail: curDetail } : {}),
                snapshot: stampedSnap,
              },
            };

            proj.seq = nextSeq;
            proj.latestSnapshot = stampedSnap;
            proj.latestSnapshotDigest = freshDigest;
            proj.events.push(ev);
            if (proj.events.length > this.#maxHistory) {
              proj.events.splice(0, proj.events.length - this.#maxHistory);
            }

            const serialized = JSON.stringify(ev.payload);
            for (const sub of [...proj.subscribers]) {
              this.#enqueueFrame(proj, sub, {
                event: ev.event,
                id: ev.cursor,
                data: serialized,
              });
            }
          }
        }

        const next = proj.pendingRefresh;
        if (!next) break;
        proj.pendingRefresh = null;
        curReason = next.reason;
        curDetail = next.detail;
        curForced = next.forcedEventKind;
      }
    };

    const p = runLoop();
    proj.rebuilding = p;
    try {
      await p;
    } catch (error) {
      this.#invalidateProjection(proj, "snapshot_refresh_failed");
      throw error;
    } finally {
      if (proj.rebuilding === p) {
        proj.rebuilding = null;
      }
    }
  }

  #enqueueFrame(
    proj: ConversationProjection<TSnapshot>,
    sub: ProjectionSubscriber,
    frame: { event: string; id?: string; data: string },
  ): void {
    if (sub.closed) return;
    if (sub.queue.length >= this.#maxClientQueue) {
      // Slow-client protection: terminate with resync and close subscription
      sub.queue.length = 0;
      sub.queue.push({
        event: "resync",
        data: JSON.stringify({
          reason: "slow_client_queue_overflow",
          streamInstanceId: proj.streamInstanceId,
          currentSeq: proj.seq,
          maxClientQueue: this.#maxClientQueue,
        }),
      });
      sub.closed = true;
      proj.subscribers.delete(sub);
      sub.wake?.();
      return;
    }
    sub.queue.push(frame);
    sub.wake?.();
  }

  /**
   * Test-only deterministic injection for V05: push a synthetic frame (e.g. duplicate seq, skipped seq gap, or partial text)
   * directly into active subscribers of a conversation.
   */
  injectFrameForTest(params: {
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
    event: string;
    id?: string;
    payload: Record<string, unknown>;
  }): number {
    const key = this.#keyOf(params.principalId, params.runtimeEpoch, params.conversationId);
    const proj = this.#projections.get(key);
    if (!proj) return 0;
    const data = JSON.stringify(params.payload);
    let delivered = 0;
    for (const sub of [...proj.subscribers]) {
      this.#enqueueFrame(proj, sub, { event: params.event, id: params.id, data });
      delivered++;
    }
    return delivered;
  }

  async openSubscription(params: {
    tokenDigest: string;
    principalId: string;
    runtimeEpoch: string;
    conversationId: string;
    cursorRaw?: string | null;
  }): Promise<
    | { ok: false; resyncReason: string; streamInstanceId?: string; currentSeq?: number }
    | {
        ok: true;
        subscriber: ProjectionSubscriber;
        unsubscribe: () => void;
        revocationWatermark: string;
      }
  > {
    const preWatermark = this.#readRevocationWatermark(
      params.principalId,
      params.runtimeEpoch,
      params.conversationId,
    );
    const proj = await this.#getOrInitProjection(
      params.principalId,
      params.runtimeEpoch,
      params.conversationId,
    );
    if (!proj) {
      return { ok: false, resyncReason: "forbidden_or_not_found" };
    }

    if (proj.lastRevocationWatermark !== preWatermark) {
      // W2-S2: Revocation occurred before this subscription attached -> purge old history & force resync!
      this.#invalidateProjection(proj, "source_read_revoked");
      return {
        ok: false,
        resyncReason: "source_read_revoked",
        streamInstanceId: proj.streamInstanceId,
        currentSeq: proj.seq,
      };
    }

    // Reconcile latest state so events committed right before subscribe are present in proj.events
    await this.#refreshProjection(proj, "pre_subscribe_sync");
    if (proj.invalidated) {
      return {
        ok: false,
        resyncReason: proj.invalidationReason ?? "projection_invalidated",
        streamInstanceId: proj.streamInstanceId,
        currentSeq: proj.seq,
      };
    }

    const postWatermark = this.#readRevocationWatermark(
      params.principalId,
      params.runtimeEpoch,
      params.conversationId,
    );
    if (postWatermark !== proj.lastRevocationWatermark || postWatermark !== preWatermark) {
      this.#invalidateProjection(proj, "source_read_revoked");
      return {
        ok: false,
        resyncReason: "source_read_revoked",
        streamInstanceId: proj.streamInstanceId,
        currentSeq: proj.seq,
      };
    }

    const queue: Array<{ event: string; id?: string; data: string }> = [];

    if (params.cursorRaw) {
      const parsed = parseCursor(params.cursorRaw);
      if (!parsed) {
        return {
          ok: false,
          resyncReason: "malformed_cursor",
          streamInstanceId: proj.streamInstanceId,
          currentSeq: proj.seq,
        };
      }
      if (parsed.streamInstanceId !== proj.streamInstanceId) {
        return {
          ok: false,
          resyncReason: "stream_instance_changed",
          streamInstanceId: proj.streamInstanceId,
          currentSeq: proj.seq,
        };
      }
      if (parsed.seq > proj.seq) {
        return {
          ok: false,
          resyncReason: "cursor_ahead_of_server",
          streamInstanceId: proj.streamInstanceId,
          currentSeq: proj.seq,
        };
      }
      const oldestSeq = proj.events[0]?.seq ?? proj.seq;
      // If client is behind oldest buffered event - 1, intermediate events were evicted -> force resync!
      if (parsed.seq < oldestSeq - 1) {
        return {
          ok: false,
          resyncReason: "cursor_history_evicted",
          streamInstanceId: proj.streamInstanceId,
          currentSeq: proj.seq,
        };
      }
      // Replay every missed event strictly in order (seq > parsed.seq) ONLY if all match current revocation watermark!
      for (const ev of proj.events) {
        if (ev.seq > parsed.seq) {
          if (ev.revocationWatermark !== postWatermark) {
            this.#invalidateProjection(proj, "source_read_revoked");
            return {
              ok: false,
              resyncReason: "source_read_revoked",
              streamInstanceId: proj.streamInstanceId,
              currentSeq: proj.seq,
            };
          }
          queue.push({
            event: ev.event,
            id: ev.cursor,
            data: JSON.stringify(ev.payload),
          });
        }
      }
    } else {
      // Fresh subscription without cursor gets current authoritative snapshot first
      queue.push({
        event: "snapshot",
        id: formatCursor(proj.streamInstanceId, proj.seq),
        data: JSON.stringify(proj.latestSnapshot),
      });
    }

    const sub: ProjectionSubscriber = {
      id: `sub_${randomUUID().slice(0, 8)}`,
      tokenDigest: params.tokenDigest,
      principalId: params.principalId,
      runtimeEpoch: params.runtimeEpoch,
      conversationId: params.conversationId,
      queue,
      closed: false,
      wake: null,
      close: () => {
        if (sub.closed) return;
        sub.closed = true;
        proj.subscribers.delete(sub);
        sub.wake?.();
      },
    };
    proj.subscribers.add(sub);

    return {
      ok: true,
      subscriber: sub,
      unsubscribe: () => sub.close(),
      revocationWatermark: postWatermark,
    };
  }

  #invalidateProjection(proj: ConversationProjection<TSnapshot>, reason: string): void {
    if (proj.invalidated) return;
    proj.invalidated = true;
    proj.invalidationReason = reason;
    proj.events.length = 0;
    proj.piAttach?.detach();
    proj.piAttach = null;
    for (const sub of [...proj.subscribers]) {
      sub.queue.length = 0;
      sub.queue.push({
        event: "resync",
        data: JSON.stringify({
          reason,
          streamInstanceId: proj.streamInstanceId,
          currentSeq: proj.seq,
        }),
      });
      sub.closed = true;
      sub.wake?.();
    }
    proj.subscribers.clear();
    if (this.#projections.get(proj.key) === proj) this.#projections.delete(proj.key);
  }

  invalidateEpoch(runtimeEpoch: string, reason = "epoch_rotated"): void {
    for (const init of this.#initializing.values()) {
      if (init.runtimeEpoch === runtimeEpoch) init.cancel();
    }
    for (const proj of [...this.#projections.values()]) {
      if (proj.runtimeEpoch === runtimeEpoch) {
        this.#invalidateProjection(proj, reason);
      }
    }
  }

  invalidateConversation(
    params: { principalId: string; runtimeEpoch: string; conversationId: string },
    reason = "source_read_revoked",
  ): void {
    const key = this.#keyOf(params.principalId, params.runtimeEpoch, params.conversationId);
    this.#initializing.get(key)?.cancel();
    const proj = this.#projections.get(key);
    if (proj) {
      this.#invalidateProjection(proj, reason);
    }
  }

  closeStreamsForSession(tokenDigest: string): void {
    for (const proj of this.#projections.values()) {
      for (const sub of [...proj.subscribers]) {
        if (sub.tokenDigest === tokenDigest) {
          sub.queue.length = 0;
          sub.closed = true;
          proj.subscribers.delete(sub);
          sub.wake?.();
        }
      }
    }
  }

  closeStreamsForPrincipal(principalId: string): void {
    for (const proj of this.#projections.values()) {
      if (proj.principalId !== principalId) continue;
      for (const sub of [...proj.subscribers]) {
        sub.queue.length = 0;
        sub.closed = true;
        proj.subscribers.delete(sub);
        sub.wake?.();
      }
    }
  }

  closeAll(): void {
    this.#closed = true;
    for (const init of this.#initializing.values()) init.cancel();
    for (const proj of [...this.#projections.values()]) {
      proj.invalidated = true;
      proj.piAttach?.detach();
      for (const sub of [...proj.subscribers]) {
        sub.queue.length = 0;
        sub.closed = true;
        sub.wake?.();
      }
      proj.subscribers.clear();
    }
    this.#projections.clear();
  }
}
