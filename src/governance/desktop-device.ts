import { createPublicKey, randomBytes, verify } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { withImmediateTx,writeAuditEvent } from "./db.ts";

// One paired profile per installation. Events contain public keys only.
// A fresh launch is never reconstructed from the database.
export function desktopDevice(db:DatabaseSync, binding:string, principalId:string, now=Date.now) {
  let pending:{value:string;expires:number}|undefined;
  const latest=()=>db.prepare(`SELECT event_type,evidence_ref FROM audit_events
    WHERE entity_type='desktop_device' AND entity_id=? ORDER BY seq DESC LIMIT 1`).get(binding);
  function record(eventType:string,publicKey?:string) {
    if (!writeAuditEvent(db,{entityType:"desktop_device",entityId:binding,eventType,
      eventKey:randomBytes(16).toString("hex"),occurredAt:now(),evidenceRef:publicKey})) throw Error("pairing_unavailable");
  }
  function invalidate() {
    pending=undefined;
    // Invalidate all previously issued desktop sessions, even after a restart.
    db.prepare(`UPDATE sessions SET revoked_at=? WHERE principal_id=? AND revoked_at IS NULL AND token_digest IN
      (SELECT evidence_ref FROM audit_events WHERE entity_type='desktop_session' AND entity_id=?)`).run(now(),principalId,binding);
  }
  return {
    status:()=>latest()?.event_type ?? "unpaired",
    arm(){
      pending={value:randomBytes(32).toString("hex"),expires:now()+30000};
    },
    challenge(){
      if (!pending || now()>=pending.expires) return;
      return {challenge:pending.value,paired:latest()?.event_type==="paired"};
    },
    cancel(){pending=undefined},
    lock(remove=false){
      withImmediateTx(db,()=>{
        const stored=latest();
        invalidate();
        if (stored) record(remove?"removed":"locked",remove ? undefined : String(stored.evidence_ref ?? ""));
      });
    },
    consume(challenge:string,spki:string,signature:string,manual:boolean) {
      if (!pending || pending.expires<=now() || challenge!==pending.value ||
          !/^[\da-f]{64}$/.test(challenge) || !/^[A-Za-z0-9+/]{122}==$/.test(spki) ||
          !/^[A-Za-z0-9+/]{86}==$/.test(signature)) return false;
      try {
        const key=createPublicKey({key:Buffer.from(spki,"base64"),type:"spki",format:"der"});
        if (key.asymmetricKeyType!=="ec" || key.asymmetricKeyDetails?.namedCurve!=="prime256v1" ||
            !verify("sha256",Buffer.from("AegisPi desktop v1 "+challenge),
              {key,dsaEncoding:"ieee-p1363"},Buffer.from(signature,"base64"))) return false;
      } catch {return false}
      const previous=latest();
      if (!manual && (previous?.event_type!=="paired" || spki!==previous.evidence_ref)) return false;
      if (!pending || pending.expires<=now()) return false;
      pending=undefined;
      if (manual) withImmediateTx(db,()=>{invalidate();record("paired",spki)});
      return true;
    },
    bind(digest:string) {
      if (!writeAuditEvent(db,{entityType:"desktop_session",entityId:binding,eventKey:randomBytes(16).toString("hex"),
        eventType:"issued",occurredAt:now(),evidenceRef:digest})) throw Error("session_unavailable");
    },
  };
}
