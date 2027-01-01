import { bodyLimit } from "hono/body-limit";
import { getRequestListener } from "@hono/node-server";
import { createServer } from "node:https";
import { createHash,createHmac,randomBytes,X509Certificate } from "node:crypto";
import { existsSync,lstatSync,mkdirSync,realpathSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { buildIdentity } from "../governance/generation.ts";
import { desktopDevice } from "../governance/desktop-device.ts";
import { generateSelfSignedTlsCert } from "./loopback-cert.ts";
import { constantTimeTokenMatch,validateWebSession,createWebSession,LoginRateLimiter,parseCookieHeader,SESSION_COOKIE_NAME } from "./auth.ts";
import { directConsole,desktopRequests,isDesktop } from "./local-request.ts";
import type { WebApp } from "./route-services.ts";
import type { WebServerConfig } from "./server.ts";

const cookie="__Host-aegis-desktop";
const random=()=>randomBytes(32).toString("hex");

async function openBrowser(root:string,url:string,pin:string) {
  const win=process.platform==="win32";
  const exe=(win ? ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe","C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"]
    : ["/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"]).find(f=>existsSync(f));
  if (!exe || (!win && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) throw Error("desktop_unavailable");
  const profile=join(root,"desktop-browser");
  if (!existsSync(profile)) mkdirSync(profile,{mode:0o700});
  const info=lstatSync(profile);
  if (!info.isDirectory() || realpathSync.native(profile)!==profile ||
      (!win && (info.uid!==process.getuid?.() || (info.mode&0o077)))) throw Error("profile_invalid");
  const env:NodeJS.ProcessEnv={};
  for (const key of ["SystemRoot","WINDIR","USERPROFILE","LOCALAPPDATA","APPDATA","TEMP","TMP","HOME","DISPLAY",
    "WAYLAND_DISPLAY","XAUTHORITY","XDG_RUNTIME_DIR","DBUS_SESSION_BUS_ADDRESS","LANG"]) if(process.env[key])env[key]=process.env[key];
  if (!win) env.PATH="/usr/bin:/bin";
  const child=spawn(exe,["--user-data-dir="+profile,"--ignore-certificate-errors-spki-list="+pin,
    "--no-first-run","--no-default-browser-check","--disable-sync","--disable-extensions","--no-proxy-server",
    "--disable-background-networking","--disable-background-mode","--app="+url],{env,stdio:"ignore",detached:true});
  await once(child,"spawn");
  child.unref();
}

export function registerDesktop(app:WebApp,config:WebServerConfig,principal:string,token:string,port:()=>number,
  open:typeof openBrowser=openBrowser) {
  const db=config.host.govDb;
  const root=realpathSync.native(config.host.config.dataDir);
  const build=buildIdentity();
  const instance=createHash("sha256").update(JSON.stringify([root,build,config.host.runtimeEpoch,principal])).digest("hex");
  const hostname="ap-"+instance.slice(0,24)+".localhost";
  const tlsPort=32000+parseInt(instance.slice(24,28),16)%14000;
  const origin="https://"+hostname+":"+tlsPort;
  const rotation=db.prepare("SELECT max(seq) seq FROM audit_events WHERE entity_type='console_principal' AND entity_id=? AND event_type='console_token_rotated_sessions_revoked'").get(principal)?.seq;
  const binding=createHmac("sha256",token).update("device:"+instance+":"+rotation).digest("hex");
  const device=desktopDevice(db,binding,principal);
  const rate=new LoginRateLimiter(12,60000);
  let ticket:{nonce:string;expires:number}|undefined;
  let listener:ReturnType<typeof createServer>|undefined;
  let pin="",closed=false,busy=false;
  // Browser cookie is a per-process lookup handle. It cannot authenticate to HTTP.
  const sessions=new Map<string,{raw:string;expires:number}>();
  const listen=async()=>{
    if (listener) return;
    const cert=generateSelfSignedTlsCert({commonName:hostname,leafOnly:true});
    const x509=new X509Certificate(cert.certPem);
    if (x509.ca || !x509.checkHost(hostname) || !x509.verify(x509.publicKey)) throw Error("invalid_certificate");
    pin=createHash("sha256").update(x509.publicKey.export({format:"der",type:"spki"})).digest("base64");
    const handler=getRequestListener((request,env)=>{
      const headers=request.headers;
      const site=headers.get("origin");
      let forwarded=false;
      headers.forEach((_,name)=>{if (/^(forwarded|via|x-forwarded.*|x-real-ip|x-original.*)$/i.test(name)) forwarded=true});
      if (closed || headers.get("host")!==hostname+":"+tlsPort || new URL(request.url).origin!==origin ||
          (site && site!==origin) || (request.method!=="GET" && request.method!=="HEAD" && site!==origin) ||
          forwarded)
        return new Response(null,{status:403});
      const id=parseCookieHeader(headers.get("cookie") ?? "")[cookie];
      const session=id && sessions.get(id);
      headers.delete("cookie");
      if (session && session.expires>Date.now()) headers.set("cookie",SESSION_COOKIE_NAME+"="+session.raw);
      desktopRequests.add(request);
      return app.fetch(request,env);
    });
    const server=createServer({cert:cert.certPem,key:cert.keyPem,minVersion:"TLSv1.2"},(req,res)=>{
      if (req.socket.remoteAddress!=="127.0.0.1") {res.writeHead(403).end();return}
      void handler(req,res).catch(()=>res.destroy());
    });
    server.listen(tlsPort,"127.0.0.1");
    await once(server,"listening");
    if (closed) {server.close();throw Error("closed")}
    listener=server;
  };
  const limit=bodyLimit({maxSize:2048});
  app.post("/api/auth/open-desktop",limit,async c=>{
    if (closed || busy || isDesktop(c.req.raw) || !directConsole(config,c.env,c.req.raw) ||
        !config.host.isAcceptingCommands || !rate.checkAndRecord("launcher",Date.now())) return c.json({ok:false},403);
    const body=await c.req.json().catch(()=>null);
    if (!body || typeof body!=="object") return c.json({ok:false},400);
    if (!Object.keys(body).length) {
      ticket={nonce:random(),expires:Date.now()+10000};
      return c.json({nonce:ticket.nonce});
    }
    if (!ticket || ticket.expires<=Date.now() || body.nonce!==ticket.nonce || typeof body.proof!=="string")
      return c.json({ok:false},403);
    const sign=(role:string)=>createHmac("sha256",token).update(JSON.stringify(
      ["desktop-v1",role,body.nonce,root,build,port()])).digest("hex");
    if (!constantTimeTokenMatch(sign("open"),body.proof)) return c.json({ok:false},403);
    ticket=undefined;busy=true;
    try {
      await listen();
      device.arm();
      await open(root,origin+"/desktop",pin);
      return c.json({proof:sign("started")});
    } catch {device.cancel();return c.json({ok:false},503)}
    finally {busy=false}
  });
  app.post("/api/auth/desktop/challenge",c=>{
    const claim=isDesktop(c.req.raw) && device.challenge();
    return claim ? c.json(claim) : c.json({ok:false},403);
  });
  app.post("/api/auth/desktop/finish",limit,async c=>{
    if (!isDesktop(c.req.raw) || !rate.checkAndRecord("device",Date.now())) return c.json({ok:false},403);
    const body=await c.req.json().catch(()=>null);
    if (closed || !config.host.isAcceptingCommands || !body || typeof body.challenge!=="string" ||
        typeof body.spki!=="string" || typeof body.signature!=="string") return c.json({ok:false},403);
    const manual=typeof body.token==="string" && constantTimeTokenMatch(token,body.token);
    if ((body.token!==undefined && !manual) || !device.consume(body.challenge,body.spki,body.signature,manual))
      return c.json({ok:false},403);
    if (manual) sessions.clear();
    for(const [id,info] of sessions) if (info.expires<=Date.now()) sessions.delete(id);
    const active=parseCookieHeader(c.req.header("cookie"))[SESSION_COOKIE_NAME];
    if (!manual && active && validateWebSession(db,active,Date.now())?.principalId===principal) return c.json({ok:true});
    if (sessions.size>=32) return c.json({ok:false},429);
    const session=createWebSession(db,{principalId:principal,now:Date.now()});
    device.bind(session.tokenDigest);
    const alias=random();
    sessions.set(alias,{raw:session.rawToken,expires:session.expiresAt});
    c.header("set-cookie",cookie+"="+alias+"; Path=/; Secure; HttpOnly; SameSite=Strict");
    return c.json({ok:true});
  });
  return {
    status:device.status,
    lock(remove=false){
      ticket=undefined;device.lock(remove);sessions.clear();
    },
    close(){
      closed=true;ticket=undefined;device.cancel();sessions.clear();
      listener?.close();listener?.closeAllConnections();
    },
  };
}
