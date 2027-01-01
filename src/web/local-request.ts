import type { WebServerConfig } from "./server.ts";
import type { IncomingMessage } from "node:http";

export const desktopRequests=new WeakSet<Request>();
export const isDesktop=(request:Request)=>desktopRequests.has(request);

// Hono's node adapter supplies the socket. Never infer locality from a caller
// field, the request URL or an X-Forwarded-For chain.
export function directConsole(config:WebServerConfig,env:unknown,request:Request) {
  const peer = (env as {incoming?:IncomingMessage}|undefined)?.incoming?.socket;
  let forwarded = false;
  request.headers.forEach((_,key)=>{ if (/^(?:forwarded|via|x-forwarded.*|x-real-ip|x-original.*)$/i.test(key)) forwarded=true; });
  return !forwarded && !config.mobileHttps?.enabled && (config.bindHost ?? "127.0.0.1")==="127.0.0.1" &&
    peer?.localAddress==="127.0.0.1" && peer.remoteAddress==="127.0.0.1" &&
    (isDesktop(request) || request.headers.get("origin")==="http://127.0.0.1:"+peer.localPort);
}
