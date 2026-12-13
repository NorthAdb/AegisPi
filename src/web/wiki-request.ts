type WikiRequest =
  | { operation: "search"; query: string; limit: number }
  | { operation: "locate"; ref: string };

// Decode after the byte limit middleware. Invalid UTF-8 must not be silently
// converted into a different query or handle.
export async function wikiRequest(operation: "search" | "locate", request: Request): Promise<WikiRequest | null> {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return null;
  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await request.arrayBuffer()));
  } catch { return null; }
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const keys = Object.keys(input);
  const { query, limit = 5, ref } = input as Record<string, unknown>;
  if (operation === "locate") {
    if (keys.length !== 1 || typeof ref !== "string" || !ref.trim()) return null;
    return { operation, ref };
  }
  if (keys.some(k => k !== "query" && k !== "limit") ||
      typeof query !== "string" || !query.trim() || /[\uD800-\uDFFF]/u.test(query) || Buffer.byteLength(query) > 1024 ||
      typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 5) return null;
  return { operation, query, limit };
}
