import { lookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isPublicIpv4, validateAcquisitionUrl } from "./destination.mjs";

const plan = JSON.parse(readFileSync("/plan/plan.json", "utf8"));
const allowed = new Map(plan.entries.map((entry) => [validateAcquisitionUrl(entry.url).href, entry.maxSizeBytes]));
let accepted = 0;

const server = createServer({ maxHeaderSize: 8192, requestTimeout: 10000 }, async (request, response) => {
  try {
    const route = new URL(request.url, "http://proxy");
    const url = route.searchParams.get("url");
    const limit = allowed.get(url);
    if (request.method !== "GET" || route.pathname !== "/object" || !Number.isSafeInteger(limit) ||
        limit <= 0 || limit > 8 * 1024 * 1024 || ++accepted > allowed.size * 6) {
      response.writeHead(403).end();
      return;
    }
    const target = validateAcquisitionUrl(url);
    const peers = await lookup(target.hostname, { family: 4, all: true });
    if (peers.length === 0 || peers.some((peer) => !isPublicIpv4(peer.address))) {
      response.writeHead(403).end();
      return;
    }
    const address = peers[0].address;
    const upstreamRequest = target.protocol === "https:" ? httpsRequest : httpRequest;
    const upstream = await new Promise((resolve, reject) => {
      const req = upstreamRequest(target, {
        agent: false,
        signal: AbortSignal.timeout(30000),
        lookup(_host, options, callback) {
          if (options.all) callback(null, [{ address, family: 4 }]);
          else callback(null, address, 4);
        },
      }, resolve);
      req.on("error", reject);
      response.on("close", () => req.destroy());
      req.end();
    });
    if (upstream.socket.remoteAddress !== address || !isPublicIpv4(upstream.socket.remoteAddress)) {
      upstream.destroy();
      response.writeHead(403).end();
      return;
    }
    const headers = { "x-aegis-connected-ip": address };
    if (typeof upstream.headers.location === "string") headers.location = upstream.headers.location;
    response.writeHead(upstream.statusCode, headers);
    let bytes = 0;
    await pipeline(upstream, new Transform({
      transform(chunk, _encoding, callback) {
        bytes += chunk.length;
        callback(bytes > limit ? new Error("proxy byte limit") : null, bytes > limit ? undefined : chunk);
      },
    }), response);
  } catch {
    if (!response.headersSent) response.writeHead(502).end();
    else response.destroy();
  }
});
server.maxConnections = 4;
server.listen(8080, "0.0.0.0");
