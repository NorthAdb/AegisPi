import { lookup } from "node:dns/promises";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

const MAX_BODY = 1024 * 1024;
const MAX_URL = 4096;
const nonPublic = new BlockList();
const explicitPrivate = new BlockList();
const loopback = new BlockList();
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [network, mask] of [
  ["0.0.0.0", 8], ["100.64.0.0", 10], ["169.254.0.0", 16], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3], ["168.63.129.16", 32],
] as const) nonPublic.addSubnet(network, mask, "ipv4");
for (const [network, mask] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) nonPublic.addSubnet(network, mask, "ipv6");
for (const [network, mask] of [
  ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16],
] as const) explicitPrivate.addSubnet(network, mask, "ipv4");
explicitPrivate.addSubnet("fc00::", 7, "ipv6");
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");

export class WebReadError extends Error {
  readonly contentType?: string;
  constructor(code: string, contentType?: string) {
    super(code);
    this.contentType = contentType;
  }
}

export function parseWebUrl(raw: string, base?: URL): URL {
  if (typeof raw !== "string" || raw.length > MAX_URL || /[\\\x00-\x20\x7f]/.test(raw)) {
    throw new WebReadError("invalid_web_url");
  }
  let url: URL;
  try { url = new URL(raw, base); } catch { throw new WebReadError("invalid_web_url"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      /^(?:https?:)?\/\/[^/?#]*@/i.test(raw) || url.href.length > MAX_URL) throw new WebReadError("invalid_web_url");
  url.hash = "";
  return url;
}

type Address = { address: string; family: number };
export interface WebHttpFixture {
  loopbackOrigins?: readonly string[];
  resolve?: (hostname: string) => Promise<Address[]>;
  timeoutMs?: number;
}

async function abortable<T>(load: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let cancel: () => void;
  try {
    return await Promise.race([load, new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    })]);
  } finally {
    signal.removeEventListener("abort", cancel!);
  }
}

async function pinnedAddress(url: URL, signal: AbortSignal, allowPrivate: boolean, fixture?: WebHttpFixture): Promise<Address> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  const addresses = family ? [{ address: host, family }] :
    await abortable(fixture?.resolve?.(host) ?? lookup(host, { all: true }), signal);
  if (!addresses.length) throw new WebReadError("web_dns_failed");
  const allowLoopback = allowPrivate || fixture?.loopbackOrigins?.includes(url.origin);
  for (const entry of addresses) {
    const type = entry.family === 4 ? "ipv4" : "ipv6";
    const valid = isIP(entry.address) === entry.family;
    const publicAddress = !nonPublic.check(entry.address, type) &&
      (type === "ipv4" || globalV6.check(entry.address, type)) &&
      !explicitPrivate.check(entry.address, type) && !loopback.check(entry.address, type);
    // Check IPv6 spelling separately. BlockList can match mapped IPv4 addresses against IPv4 ranges.
    const testLoopback = allowLoopback && (type === "ipv4" ? loopback.check(entry.address, type) : entry.address === "::1");
    const approvedPrivate = allowPrivate && (type === "ipv4" || entry.address.toLowerCase().startsWith("fc") ||
      entry.address.toLowerCase().startsWith("fd")) && explicitPrivate.check(entry.address, type);
    if (!valid || (!publicAddress && !testLoopback && !approvedPrivate)) throw new WebReadError("web_address_blocked");
  }
  return addresses[0]!;
}

// Preview must not disclose a hostname to DNS before the user confirms.
export async function checkLiteralWebAddress(url: URL, fixture?: WebHttpFixture) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (/(?:^|\.)localhost\.?$/iu.test(host)) throw new WebReadError("web_address_blocked");
  if (isIP(host)) await validateWebAddress(url, false, fixture);
}

export async function validateWebAddress(url: URL, allowLoopback = false, fixture?: WebHttpFixture) {
  const policy = allowLoopback ? { ...fixture, loopbackOrigins: [url.origin] } : fixture;
  return pinnedAddress(url, AbortSignal.timeout(5_000), false, policy);
}

// Connect to the address verified by DNS policy while preserving the original TLS hostname.
export function createPinnedModelFetch(origin: string, allowLoopback: boolean, omitAuthorization = false, beforeSend?: () => void): typeof fetch {
  return async (input, init) => {
    const req = new Request(input, init);
    const url = parseWebUrl(req.url);
    if (url.origin !== origin || req.method !== "POST") throw new WebReadError("web_address_blocked");
    const pinned = await pinnedAddress(url, AbortSignal.any([req.signal, AbortSignal.timeout(5_000)]), false,
      allowLoopback ? { loopbackOrigins: [origin] } : undefined);
    const headers: Record<string, string> = {};
    req.headers.forEach((value, key) => { headers[key] = value; });
    delete headers.host;
    delete headers["content-length"];
    if (omitAuthorization) delete headers.authorization;
    headers["accept-encoding"] = "identity";
    const payload = await req.text();
    beforeSend?.();
    const response = await requestPinned(url, pinned, req.signal, { headers, body: payload });
    const responseHeaders = new Headers();
    for (const [name, value] of Object.entries(response.headers)) {
      if (value !== undefined) responseHeaders.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    if (responseHeaders.has("content-encoding") && responseHeaders.get("content-encoding") !== "identity") {
      response.destroy();
      throw new WebReadError("web_content_encoding_unsupported");
    }
    const status = response.statusCode ?? 502;
    const body = status === 204 || status === 205 || status === 304
      ? (response.resume(), null)
      : Readable.toWeb(response) as ReadableStream<Uint8Array>;
    return new Response(body, { status, headers: responseHeaders });
  };
}

export interface WebHttpOptions {
  signal?: AbortSignal;
  fixture?: WebHttpFixture;
  allowPrivate?: boolean;
  maxRedirects?: number;
  maxBodyBytes?: number;
  documentTimeout?: boolean;
  xml?: boolean;
  headers?: Record<string, string>;
  body?: string;
  jsonOnly?: boolean;
  checkUrl?: (url: URL) => void;
  /** Synchronous authority recheck after DNS pinning, before each socket is opened. */
  beforeRequest?: () => void;
}

function requestPinned(url: URL, pinned: Address, signal: AbortSignal, opts: WebHttpOptions): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const handle = request(url, {
      agent: false, family: pinned.family, signal, rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => callback(null, pinned.address, pinned.family),
      method: opts.body === undefined ? "GET" : "POST",
      headers: {
        accept: opts.jsonOnly ? "application/json" : "text/*, application/json, application/xml, application/xhtml+xml",
        "accept-encoding": "identity", ...opts.headers,
        ...(opts.body === undefined ? {} : { "content-length": String(Buffer.byteLength(opts.body)) }),
      },
    }, resolve);
    handle.on("error", reject);
    handle.end(opts.body);
  });
}

export async function readWebResponse(initialUrl: URL, opts: WebHttpOptions = {}) {
  const ceiling = opts.documentTimeout ? 40_000 : 15_000;
  const deadline = AbortSignal.timeout(Math.min(ceiling, opts.fixture?.timeoutMs ?? ceiling));
  const signal = opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline;
  let url = initialUrl;
  try {
    for (let hop = 0; ; hop++) {
      signal.throwIfAborted();
      opts.checkUrl?.(url);
      const address = await pinnedAddress(url, signal, Boolean(opts.allowPrivate), opts.fixture);
      signal.throwIfAborted();
      opts.beforeRequest?.();
      const response = await requestPinned(url, address, signal, opts);
      const status = response.statusCode ?? 0;
      try {
        if ([301, 302, 303, 307, 308].includes(status)) {
          if (hop >= (opts.maxRedirects ?? 0) || !response.headers.location) throw new WebReadError("web_redirect_blocked");
          url = parseWebUrl(response.headers.location, url);
          continue;
        }
        if (opts.jsonOnly && (status < 200 || status >= 300)) throw new WebReadError("search_provider_failed");
        const contentType = (response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
        if (opts.jsonOnly ? contentType !== "application/json" :
            !contentType.startsWith("text/") && !(opts.xml && ["application/atom+xml", "application/rss+xml", "application/rdf+xml"].includes(contentType)) &&
            !["application/json", "application/xml", "application/xhtml+xml"].includes(contentType)) {
          throw new WebReadError("web_content_type_unsupported",
            /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]{1,80}$/.test(contentType) ? contentType : "unknown");
        }
        if (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity") {
          throw new WebReadError("web_content_encoding_unsupported");
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        for await (const chunk of response as AsyncIterable<Buffer>) {
          const remaining = Math.min(opts.maxBodyBytes ?? MAX_BODY, MAX_BODY) - size;
          chunks.push(chunk.subarray(0, remaining));
          size += Math.min(chunk.length, remaining);
          if (chunk.length > remaining) { truncated = true; break; }
        }
        const body = new TextDecoder().decode(Buffer.concat(chunks, size), { stream: truncated });
        return { url: url.href, status, contentType, body, truncated };
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    if (deadline.aborted) throw new WebReadError("web_timeout");
    if (opts.signal?.aborted) throw new WebReadError("web_aborted");
    if (error instanceof WebReadError) throw error;
    throw new WebReadError("web_request_failed");
  }
}
