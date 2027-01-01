import assert from "node:assert/strict";
import { generateKeyPairSync,sign } from "node:crypto";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { desktopDevice } from "../../src/governance/desktop-device.ts";
import { createWebSession,validateWebSession } from "../../src/web/auth.ts";

const {db}=openGovernanceDb(":memory:");
try {
  let now=100;
  const device=desktopDevice(db,"installation","owner",()=>now);
  const make=()=>generateKeyPairSync("ec",{namedCurve:"prime256v1"});
  const registered=make(),foreign=make();
  function proof(challenge:string,pair=registered) {
    const spki=pair.publicKey.export({format:"der",type:"spki"}).toString("base64");
    const signature=sign("sha256",Buffer.from("AegisPi desktop v1 "+challenge),
      {key:pair.privateKey,dsaEncoding:"ieee-p1363"}).toString("base64");
    return (manual=false)=>device.consume(challenge,spki,signature,manual);
  }
  device.arm();
  const pair=proof(device.challenge()!.challenge);
  assert(!pair());assert(pair(true));assert(!pair(true));
  device.arm();
  const race=proof(device.challenge()!.challenge);
  assert(!proof(device.challenge()!.challenge,foreign)());
  assert.deepEqual(await Promise.all([Promise.resolve().then(()=>race()),Promise.resolve().then(()=>race())]),[true,false]);
  device.arm();
  const stale=proof(device.challenge()!.challenge);
  now+=30000;assert(!stale());
  const prior=createWebSession(db,{principalId:"owner",now});
  device.bind(prior.tokenDigest);
  device.arm();
  const outstanding=proof(device.challenge()!.challenge);
  device.lock();
  assert(!outstanding());
  assert.equal(validateWebSession(db,prior.rawToken,now),null);
  device.arm();assert(!proof(device.challenge()!.challenge)());
  device.lock(true);
  const restart=desktopDevice(db,"installation","owner",()=>now);
  assert.equal(restart.status(),"removed");
  assert.equal(restart.challenge(),undefined);
  assert.equal(desktopDevice(db,"other","owner").status(),"unpaired");
  console.log("PASS no implicit enrollment, wrong key, concurrent consumption, expiry, lock and removal");
} finally {db.close()}
