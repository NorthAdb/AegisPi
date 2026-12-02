import { readFileSync } from "node:fs";
import path from "node:path";
import { atomicOperatorWrite, openOperatorCredentials } from "../../governance/operator-credentials.ts";
import { parseWebUrl, readWebResponse, WebReadError, type WebHttpFixture } from "./http.ts";
import { cleanWebText, clipWebText, rejectWebSecret, scanWebText } from "./reader.ts";

const endpoints = {
  brave: "https://api.search.brave.com/res/v1/web/search",
  tavily: "https://api.tavily.com/search",
} as const;
type Provider = keyof typeof endpoints | "searxng";
type SearchSettings =
  | { provider: "searxng"; endpoint: string; allowPrivate: boolean }
  | { provider: keyof typeof endpoints; credentialRef: string };

function parseSearxngEndpoint(value: unknown): URL {
  if (typeof value !== "string" || !value.length || value.length > 1024 || /[?#]/.test(value)) {
    throw new WebReadError("invalid_search_endpoint");
  }
  return parseWebUrl(value);
}

interface SearchFixture extends WebHttpFixture {
  endpoints?: Partial<Record<keyof typeof endpoints, string>>;
}

export function openWebSearch(dataDir: string, fixture?: SearchFixture) {
  const file = path.join(dataDir, "operator-web-search.json");
  const credentials = openOperatorCredentials(dataDir);
  let settings: SearchSettings | null = null;
  let key: string | undefined;
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as SearchSettings | null;
    if (saved?.provider === "searxng") {
      settings = { provider: "searxng", endpoint: parseSearxngEndpoint(saved.endpoint).href, allowPrivate: saved.allowPrivate === true };
    } else if (saved?.provider === "brave" || saved?.provider === "tavily") {
      key = credentials.resolve(saved.credentialRef);
      settings = saved;
    }
  } catch {
    // A missing or unreadable configuration leaves search disabled until the operator saves it again.
  }

  function status() {
    return {
      provider: settings?.provider ?? null,
      credentialConfigured: Boolean(key),
      ...(settings?.provider === "searxng" ? { endpoint: settings.endpoint, allowPrivate: settings.allowPrivate } : {}),
    };
  }

  function save(raw: unknown): string | undefined {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "invalid_search_settings";
    const fields = raw as Record<string, unknown>;
    const provider = fields["provider"];
    const secret = fields["secret"];
    const previous = settings;
    let next: SearchSettings | null = null;
    let newRef: string | undefined;
    try {
      if (!Object.hasOwn(fields, "provider")) return "invalid_search_settings";
      if (provider !== null && fields["authorize"] !== true) return "search_authorization_required";
      if (provider === "searxng") {
        if (typeof fields["allowPrivate"] !== "boolean") return "invalid_search_settings";
        const endpoint = parseSearxngEndpoint(fields["endpoint"]).href;
        if (key) rejectWebSecret(endpoint, [key]);
        next = { provider, endpoint, allowPrivate: fields["allowPrivate"] };
      } else if (provider === "brave" || provider === "tavily") {
        if (process.platform !== "win32") return "windows_protection_unavailable";
        if (typeof secret !== "string" || !/^[\x21-\x7e]{1,512}$/.test(secret)) return "invalid_credential";
        newRef = credentials.save(secret);
        next = { provider, credentialRef: newRef };
      } else if (provider !== null) return "invalid_search_provider";
      atomicOperatorWrite(file, JSON.stringify(next) + "\n");
    } catch (error) {
      if (newRef) try { credentials.discard(newRef); } catch { /* encrypted orphan */ }
      return error instanceof WebReadError ? "invalid_search_endpoint" : "search_settings_write_failed";
    }
    settings = next;
    key = newRef && typeof secret === "string" ? secret : undefined;
    if (previous && "credentialRef" in previous) {
      try { credentials.discard(previous.credentialRef); } catch { /* encrypted orphan */ }
    }
    return undefined;
  }

  async function search(query: string, signal?: AbortSignal, guard?: (value: string) => void) {
    const current = settings;
    const secret = key;
    if (!current) return { configured: false as const, message: "请在设置 → 连接器 → 网络检索中配置搜索提供方。" };
    if (typeof query !== "string" || !query.trim() || query.length > 600 || /[\x00-\x1f\x7f]/.test(query)) {
      throw new WebReadError("invalid_search_query");
    }
    const protect = (value: string) => {
      guard?.(value);
      if (secret) rejectWebSecret(value, [secret]);
    };
    protect(query);
    const provider: Provider = current.provider;
    const url = parseWebUrl(current.provider === "searxng" ? current.endpoint :
      fixture?.endpoints?.[current.provider] ?? endpoints[current.provider]);
    const headers: Record<string, string> = {};
    let body: string | undefined;
    if (provider === "tavily") {
      headers.authorization = `Bearer ${secret}`;
      headers["content-type"] = "application/json";
      body = JSON.stringify({ query, max_results: 8, search_depth: "basic", include_raw_content: false });
    } else {
      url.searchParams.set("q", query);
      if (provider === "brave") {
        url.searchParams.set("count", "8");
        headers["x-subscription-token"] = secret!;
      } else url.searchParams.set("format", "json");
    }
    const page = await readWebResponse(url, {
      signal, fixture, jsonOnly: true, headers, body,
      allowPrivate: current.provider === "searxng" && current.allowPrivate,
      checkUrl: (destination) => protect(destination.href),
    });
    if (page.truncated) throw new WebReadError("search_response_too_large");
    protect(page.body);
    let response: { web?: { results?: unknown }; results?: unknown };
    try { response = JSON.parse(page.body); } catch { throw new WebReadError("search_response_invalid"); }
    const rows = provider === "brave" ? response?.web?.results : response?.results;
    if (!Array.isArray(rows)) throw new WebReadError("search_response_invalid");
    const results: Array<{ title: string; url: string; snippet: string }> = [];
    const warnings = new Set<ReturnType<typeof scanWebText>[number]>();
    for (const row of rows) {
      if (results.length === 8) break;
      if (!row || typeof row.url !== "string" || typeof row.title !== "string") continue;
      let resultUrl: string;
      try { resultUrl = parseWebUrl(row.url).href; } catch { continue; }
      if (resultUrl.length > 1024) continue;
      const source = provider === "brave" ? row.description : row.content;
      const snippet = typeof source === "string" ? source : "";
      const cleanTitle = cleanWebText(row.title).text;
      const cleanSnippet = cleanWebText(snippet).text;
      protect([cleanTitle, cleanSnippet, resultUrl].join("\n"));
      const result = { title: clipWebText(cleanTitle, 256), url: resultUrl, snippet: clipWebText(cleanSnippet, 768) };
      if (Buffer.byteLength(JSON.stringify([...results, result])) > 7400) break;
      for (const reason of scanWebText(row.title, snippet, cleanTitle, cleanSnippet, resultUrl)) warnings.add(reason);
      results.push(result);
    }
    return { configured: true as const, trust: "untrusted_external_web_data", results,
      ...(warnings.size ? { injectionWarning: [...warnings] } : {}) };
  }

  return { status, save, search, guard: (value: string) => { if (key) rejectWebSecret(value, [key]); } };
}
