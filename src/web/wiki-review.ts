import { randomBytes } from "node:crypto";

type ReviewScope = { session: string; scopeId: string; policy: string; id: string };
type Ticket = ReviewScope & { expires: number; reviewDigest: string };
type Action = "review" | "rebuild" | "apply" | "reject";

// Body limit and authentication are enforced by the host. Legacy clients send
// either no body or {} for decisions. Neither counts as an evidence review.
export async function wikiDecision(action: Action, request: Request): Promise<{ reviewRef?: string } | null> {
  try {
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength && (action === "apply" || action === "reject")) return {};
    const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") return null;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const fields = Object.keys(body);
    if (fields.length === 0) return {};
    if (action !== "apply" || fields.length !== 1 || fields[0] !== "reviewRef") return null;
    const { reviewRef } = body as Record<string, unknown>;
    // Opaque 32-byte base64url handles have no embedded delimiters. Reject
    // duplicate keys too, rather than accepting a last-key-wins decision.
    if (typeof reviewRef !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(reviewRef) || text.includes(",")) return null;
    return { reviewRef };
  } catch { return null; }
}

// Per-server, non-persistent proof of which review this session fetched.
// policy is the host's principal + scope + Vault + policy revision digest.
// Reuse is deliberate: the runtime checks the revision and returns the same
// receipt after a lost HTTP response. No path, source text or Diff is cached.
export function createWikiReviewRefs(now: () => number) {
  const tickets = new Map<string, Ticket>();
  return {
    issue(scope: ReviewScope, reviewDigest: string) {
      const ref = randomBytes(32).toString("base64url");
      if (tickets.size >= 1024) tickets.delete(tickets.keys().next().value!);
      tickets.set(ref, { ...scope, reviewDigest, expires: now() + 15 * 60_000 });
      return ref;
    },
    resolve(scope: ReviewScope, ref: string) {
      const ticket = tickets.get(ref);
      if (!ticket || ticket.session !== scope.session || ticket.scopeId !== scope.scopeId || ticket.id !== scope.id) return null;
      if (ticket.expires <= now() || ticket.policy !== scope.policy) {
        tickets.delete(ref);
        return null;
      }
      return ticket.reviewDigest;
    },
    logout(session: string) {
      for (const [ref, ticket] of tickets) if (ticket.session === session) tickets.delete(ref);
    },
    clear() { tickets.clear(); },
  };
}
