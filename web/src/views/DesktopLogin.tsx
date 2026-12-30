import { useEffect, useState } from "react";
import { reqJson } from "../client/request";

const base64=(value:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(value)));
async function device(create:boolean) {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open("aegis-desktop-v1",1);
    open.onupgradeneeded=()=>open.result.createObjectStore("browser");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>resolve(open.result);
  });
  try {
    const pair=create ? await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]) : null;
    return await new Promise<CryptoKeyPair|undefined>((resolve,reject)=>{
      const tx=db.transaction("browser",pair?"readwrite":"readonly");
      const store=tx.objectStore("browser");
      if (pair) store.put(pair,"device");
      const request=store.get("device");
      tx.oncomplete=()=>resolve(request.result);
      tx.onabort=()=>reject(tx.error);
    });
  } finally {db.close()}
}
async function enter(token?:string) {
  if (!isSecureContext || location.protocol!=="https:" || !/^ap-[a-f0-9]{24}\.localhost$/.test(location.hostname)) throw Error();
  const {data}=await reqJson<{challenge?:string;paired?:boolean}>("/api/auth/desktop/challenge",{method:"POST"});
  if (!data.challenge) throw Error();
  if (!token && !data.paired) return false;
  const pair=await device(!!token);
  if (!pair || pair.privateKey.extractable) return false;
  const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,
    new TextEncoder().encode("AegisPi desktop v1 "+data.challenge));
  const res=await reqJson<{ok:boolean}>("/api/auth/desktop/finish",{method:"POST",body:JSON.stringify({
    challenge:data.challenge,spki:base64(await crypto.subtle.exportKey("spki",pair.publicKey)),signature:base64(signature),token,
  })});
  if (res.data.ok) {location.replace("/");return true}
  return false;
}

export function DesktopLogin(){
  const [phase,setPhase]=useState<"checking"|"manual"|"expired"|"error">("checking");
  const [token,setToken]=useState("");
  useEffect(()=>{
    document.title="AegisPi · "+(phase==="checking" ? "正在核对本机启动" :
      phase==="expired" ? "请重新打开" : phase==="error" ? "登记未完成" : "本机登录");
  },[phase]);
  useEffect(()=>{void enter().then(ok=>{if(!ok)setPhase("manual")}).catch(()=>setPhase("expired"))},[]);
  return <main className="login-screen"><section className="login-card space-y-4">
    <h1 className="text-xl font-semibold">AegisPi · 本机桌面</h1>
    {phase==="checking" ? <p role="status">正在核对本机启动与浏览器登记…</p> : phase==="expired" ?
      <p role="alert">本次启动已失效或无法验证。请关闭窗口，从本机快捷方式重新打开。也可以使用原手工登录入口。</p> :
      <form className="space-y-3" onSubmit={e=>{
        e.preventDefault();setPhase("checking");setToken("");
        void enter(token).then(ok=>{if(!ok)setPhase("error")}).catch(()=>setPhase("expired"));
      }}>
        <p>首次登记、解锁或更换浏览器需确认一次。只在自己的电脑上操作。确认将替换此前登记的浏览器，并使原桌面会话失效。</p>
        <label>本机控制台口令<input type="password" className="block w-full rounded border p-2" autoComplete="off"
          value={token} onChange={e=>setToken(e.target.value)} /></label>
        {phase==="error" && <p role="alert">登记未完成，请核对口令与本次启动。</p>}
        <button type="submit" disabled={!token} className="rounded bg-ink px-4 py-2 text-surface">确认登记并进入</button>
      </form>}
  </section></main>
}
