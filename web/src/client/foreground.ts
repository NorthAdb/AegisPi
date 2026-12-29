import { AUTH_ENDED } from "./tab-drafts";

// Held only by the initiating document. Navigation inside the app does not
// destroy it. Reload, pagehide and logout end it even if a view has unmounted.
export function keepForeground(conversation:string,runtimeEpoch:string,chatKey:string) {
  const proof=Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,"0")).join("");
  const identity={runtimeEpoch,chatKey,proof};
  const url="/api/conversations/"+encodeURIComponent(conversation)+"/presence";
  const controller=new AbortController();
  const post=(body:object,closing=false)=>fetch(url,{
    method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",
    headers:{"content-type":"application/json"},body:JSON.stringify({...identity,...body}),
    keepalive:closing,signal:closing ? undefined : AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])
  });
  function release(){
    window.removeEventListener("pagehide",close);
    window.removeEventListener(AUTH_ENDED,close);
    window.removeEventListener("offline",close);
  }
  function close(){
    release();
    controller.abort();
    void post({close:true},true).catch(()=>{});
  }
  window.addEventListener("pagehide",close);
  window.addEventListener(AUTH_ENDED,close);
  window.addEventListener("offline",close);
  async function watch(){
    let answer:string|undefined;
    try {
      while (!controller.signal.aborted) {
        const res=await post({answer});
        if (!res.ok) break;
        const data=await res.json();
        if (!data.ok || typeof data.challenge!=="string") break;
        answer=data.challenge;
      }
    } catch {close()}
    finally {release()}
  }
  return {proof,watch,release};
}
