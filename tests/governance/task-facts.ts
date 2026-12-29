import assert from "node:assert/strict";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { readTaskFacts } from "../../src/governance/task-facts.ts";
import { registerOrLookupChatCommand,recordChatCommandAdmitted } from "../../src/governance/chat-commands.ts";
import { startOrUpdateConversationRun,finishConversationRun } from "../../src/governance/runs.ts";

const {db}=openGovernanceDb(":memory:");
const id={principalId:"one",scopeId:"scope",runtimeEpoch:"epoch",conversationId:"1"};
try {
  db.exec(`INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json)
    VALUES('scope',1,1,'["one","two"]');
    INSERT INTO runtime_epochs(runtime_epoch,trace_identity,status) VALUES('epoch','trace','ACTIVE');
    INSERT INTO conversation_scopes VALUES('epoch','1','scope','one',1),('epoch','2','scope','one',1)`);
  const now=Date.now(),chatKey="first",content="SYNTHETIC_BODY";
  const first=registerOrLookupChatCommand(db,{...id,now,chatKey,content}).command;
  const read=()=>readTaskFacts(db,id,chatKey);
  assert.equal(read()?.admission,"REGISTERED");
  assert.equal(read()?.run,null);
  assert.equal(readTaskFacts(db,{...id,principalId:"two"},chatKey),undefined);
  assert.equal(readTaskFacts(db,{...id,conversationId:"2"},chatKey)?.admission,"UNKNOWN");
  assert.equal(readTaskFacts(db,{...id,runtimeEpoch:"old"},chatKey),undefined);
  assert.equal(registerOrLookupChatCommand(db,{...id,now,chatKey,content:"conflict"}).action,"conflict");
  recordChatCommandAdmitted(db,{commandId:first.command_id,submissionId:42,now});
  assert.equal(read()?.run,null);
  const start={...id,runId:"run",now,submissionIds:[42]};
  startOrUpdateConversationRun(db,start);
  startOrUpdateConversationRun(db,{...start,submissionIds:[42,43]});
  startOrUpdateConversationRun(db,{...start,submissionIds:[]});
  assert.equal(read()?.run?.inputs,2);
  assert.equal(read()?.run?.answer,"unknown");
  assert.equal(read()?.run?.cost.attributed,false);
  finishConversationRun(db,{runId:"run",status:"DONE",answerEntryId:10,now});
  const changes=()=>db.prepare("SELECT total_changes() n").get()?.n;
  const before=changes();
  db.exec("PRAGMA query_only=ON");
  const result=read();
  assert.equal(result?.run?.answer,"recorded");
  assert.equal(result?.run?.delivery,"unknown");
  assert(!JSON.stringify(result).includes(content));
  assert.deepEqual(read(),result);
  assert.equal(changes(),before);
  db.exec("PRAGMA query_only=OFF");
  startOrUpdateConversationRun(db,{...start,runId:"ambiguous"});
  assert.equal(read()?.run,null);
  db.exec("UPDATE scopes SET cancelled=1");
  assert.equal(read(),undefined);
  console.log("PASS pending admission, competing keys, partial commit, grouped inputs, zero writes, ambiguity and revocation");
} finally {db.close()}
