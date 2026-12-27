import { createRequestAuthorityGuard } from "../../src/runtime/pi-sdk/request-guard.ts";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { CompactionTask } from "@earendil-works/pi-durable";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openGovernanceDb } from "../../src/governance/db.ts";
import { ensureScope, registerConversationScope } from "../../src/governance/approvals.ts";
import {
  BudgetDeniedError,
  getBudgetAccount,
  reserveBudget,
  taskAccountIdFor,
} from "../../src/governance/budget.ts";
import { sha256Hex } from "../../src/governance/canonical.ts";
import { HostCredentialVault, LOCAL_MODEL_CREDENTIAL } from "../../src/governance/credentials.ts";
import { saveAgentPersona, personaSourceId } from "../../src/governance/persona.ts";
import {
  checkConversationModelDisclosure,
  evaluateConversationModelDisclosure,
  grantModelDisclosure,
  grantSourceRead,
  inheritConversationSources,
  memoryModelSourceId,
  recordConversationSource,
  revokeModelDisclosureGrant,
  revokeSourceReadGrant,
  vaultGrantSourceId,
  workspaceModelSourceId,
} from "../../src/governance/policy.ts";
import { forgetProjectConfirmation, rememberProjectConfirmation } from "../../src/governance/project-disclosure.ts";
import {
  isValidToolRoundAuthorityRecord,
  persistQueuedInputAnchor, persistRequestAuthority, readToolRoundAuthority, persistToolRoundAuthority,
  persistRequestAuthorityInTx,
  QUEUED_INPUT_ANCHOR_EVENT_KEY,
  queuedInputAnchorEntityId,
  readQueuedInputAnchor,
  readRequestAuthority,
  readTaskFirstRequestId,
  REQUEST_AUTHORITY_ENTITY_TYPE,
  REQUEST_AUTHORITY_EVENT_KEY,
  RequestAuthorityConflictError,
  TASK_FIRST_REQUEST_EVENT_KEY,
  taskFirstRequestEntityId,
  TOOL_ROUND_AUTHORITY_ENTITY_TYPE,
  verifyRequestAuthorityBinding,
  type RequestAuthorityBinding,
} from "../../src/governance/request-authority.ts";
import { verifyRecordedSourceAuthority } from "../../src/governance/policy.ts";
import { listAuthorizedAuditLog } from "../../src/governance/runs.ts";
import { createVaultWorkspace } from "../../src/runtime/vault-workspace.ts";
import { createHostModelsEgress, type ModelSlotConfig } from "../../src/runtime/models.ts";
import { HostPhaseTelemetry } from "../../src/runtime/telemetry.ts";
import type { TelemetrySpan } from "@earendil-works/pi-telemetry";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const workDir = mkdtempSync(path.join(tmpdir(), "aegis-v411-b1-"));
let receivedCount = 0;
const receivedBodies: string[] = [];

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", () => {
    receivedCount++;
    receivedBodies.push(Buffer.concat(chunks).toString("utf8"));
    res.writeHead(200, { "content-type": "text/event-stream", "connection": "close" });
    res.end(
      'data: {"id":"cmpl-1","object":"chat.completion.chunk","created":1,"model":"m1","choices":[{"index":0,"delta":{"content":"OK_B1"},"finish_reason":null}]}\n\n' +
      'data: {"id":"cmpl-1","object":"chat.completion.chunk","created":1,"model":"m1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120}}\n\n' +
      "data: [DONE]\n\n",
    );
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = (server.address() as { port: number }).port;
const baseUrl = `http://127.0.0.1:${port}/v1`;

function makeDb(name: string) {
  const { db } = openGovernanceDb(path.join(workDir, `${name}.sqlite`));
  const epoch = `ep-${name}`;
  db.prepare("INSERT INTO runtime_epochs(runtime_epoch, trace_identity, status, created_at) VALUES (?, 'tid-1', 'ACTIVE', 1000)").run(epoch);
  ensureScope(db, { scopeId: "scope:default", allowedPrincipals: ["owner"], allowedTools: ["*"], allowedTargets: ["*"] });
  registerConversationScope(db, { runtimeEpoch: epoch, conversationId: "1", scopeId: "scope:default", principalId: "owner", now: 1000 });
  return { db, epoch };
}

try {
  // ---------------- A01: Deterministic selection, unused grant changes, revoke/re-grant ----------------
  for (const exactFirst of [true, false]) {
    const { db, epoch } = makeDb(`a01-${exactFirst ? "ef" : "wf"}`);
    try {
      const digest = sha256Hex("doc-body-v1");
      const rExactParams = {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace" as const, resourceId: "workspace",
        operations: ["read"], constraints: { allowedRelPaths: ["notes/a.md"], operatorWorkspaceRoot: "/ws" }, now: exactFirst ? 1000 : 1002,
      };
      const rWildParams = {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace" as const, resourceId: "workspace",
        operations: ["read"], constraints: { allowedRelPaths: ["*"], operatorWorkspaceRoot: "/ws" }, now: exactFirst ? 1002 : 1000,
      };
      const rExact = exactFirst ? grantSourceRead(db, rExactParams) : (grantSourceRead(db, rWildParams), grantSourceRead(db, rExactParams));
      const rWild = exactFirst ? grantSourceRead(db, rWildParams) : db.prepare(
        "SELECT * FROM source_read_grants WHERE grant_id <> ?",
      ).get(rExact.grant_id) as { grant_id: string };

      recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "1", principalId: "owner", sourceType: "workspace_read",
        sourceId: "workspace:notes/a.md", versionRef: digest, title: "notes/a.md", contentDigest: digest,
        metadata: { operatorWorkspaceRoot: "/ws" }, now: 1003,
      });

      const dExactParams = {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:notes/a.md", digest, "/ws"),
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: exactFirst ? 1004 : 1006,
      };
      const dWildParams = {
        principalId: "owner", scopeId: "scope:default", sourceType: "*", sourceId: "*",
        provider: "*", modelId: "*", baseUrl: "*", slotName: "*", now: exactFirst ? 1006 : 1004,
      };
      const dExact = exactFirst ? grantModelDisclosure(db, dExactParams) : (grantModelDisclosure(db, dWildParams), grantModelDisclosure(db, dExactParams));
      const dWild = exactFirst ? grantModelDisclosure(db, dWildParams) : db.prepare(
        "SELECT * FROM model_disclosure_grants WHERE grant_id <> ?",
      ).get(dExact.grant_id) as { grant_id: string };

      const evalRes = evaluateConversationModelDisclosure(db, {
        runtimeEpoch: epoch, conversationId: "1", principalId: "owner", scopeId: "scope:default",
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 1010,
      });
      assert.equal(evalRes.ok, true);
      assert.equal(evalRes.evidence.length, 1);
      assert.equal(evalRes.evidence[0]!.disclosureGrantId, dExact.grant_id, "exact disclosure grant must win regardless of insertion order");
      assert.equal(evalRes.evidence[0]!.readChain[0]!.readGrantId, rExact.grant_id, "exact read grant must win regardless of insertion order");

      const binding: RequestAuthorityBinding = {
        v: 1, requestId: `mreq_a01_${exactFirst}`, runtimeEpoch: epoch, conversationId: "1",
        ownerTaskId: "t1", piTaskId: "10", piTaskName: "pi.generation", principalId: "owner",
        scopeId: "scope:default", scopeEpoch: 1, purpose: "router", slotName: "router", disclosureSlot: "router",
        provider: "fake-local", modelId: "m1", baseUrl, entryMethod: "streamSimple",
        inheritedRequestIds: [], sources: evalRes.evidence,
      };

      const damaged = structuredClone(binding);
      damaged.sources[0]!.readChain = [];
      assert.equal(verifyRequestAuthorityBinding(db, damaged, { now: 1010 }).ok, false);
      if (exactFirst) {
        let previous = "";
        for (let i = 0; i < 80; i++) {
          const requestId = "long-" + i;
          persistRequestAuthority(db, { ...binding, requestId, piTaskId: String(100 + i),
            inheritedRequestIds: previous ? [previous] : [] }, 1010);
          previous = requestId;
        }
        const tail = readRequestAuthority(db, previous)!;
        const start = performance.now();
        assert.equal(verifyRequestAuthorityBinding(db, tail, { now: 1010 }).ok, true);
        console.log("AUD-07 chain=80 verificationMs", performance.now() - start);
        db.prepare("UPDATE audit_events SET details_json=json_set(details_json,'$.requestId','wrong') WHERE entity_id=?").run("long-0");
        assert.equal(readRequestAuthority(db, "long-0"), null);
        assert.equal(verifyRequestAuthorityBinding(db, tail, { now: 1010 }).ok, false);
        persistToolRoundAuthority(db, { v: 1, runtimeEpoch: epoch, conversationId: "1", generationTaskId: "179",
          assistantEntryId: 88, requestId: previous, toolTaskIds: ["180"] }, 1010);
        db.prepare("UPDATE audit_events SET details_json=json_set(details_json,'$.generationTaskId','178') WHERE entity_type=?")
          .run(TOOL_ROUND_AUTHORITY_ENTITY_TYPE);
        assert.equal(readToolRoundAuthority(db, epoch, "1", "179"), null);
      }

      // Revoking unused wildcard grants MUST NOT break bound request!
      assert.equal(revokeModelDisclosureGrant(db, { grantId: dWild.grant_id, reason: "unused_wild", now: 1011 }), 1);
      assert.equal(revokeSourceReadGrant(db, { grantId: rWild.grant_id, reason: "unused_read_wild", now: 1012 }), true);
      assert.equal(verifyRequestAuthorityBinding(db, binding, { now: 1013, currentRuntimeEpoch: epoch, checkCurrentSources: true }).ok, true);

      // Adding a new unused wildcard grant MUST NOT break bound request!
      grantModelDisclosure(db, { ...dWildParams, now: 1014 });
      assert.equal(verifyRequestAuthorityBinding(db, binding, { now: 1015, currentRuntimeEpoch: epoch, checkCurrentSources: true }).ok, true);

      // Simulate the durable summarize checkpoint: beforeCompact runs only
      // on selection, the resumed egress uses a fresh guard with no hook state.
      persistRequestAuthority(db, { ...binding, firstEntryId: 41 }, 1015);
      const guard = () => createRequestAuthorityGuard({ govDb: db, getRuntimeEpoch: () => epoch,
        getHarness: () => null, now: () => 1018 });
      const compact = { runtimeEpoch: epoch, conversationId: "1", ownerTaskId: "t1", piTaskId: 302,
        piTaskName: CompactionTask.definition.name, purpose: "compaction" as const };
      assert.equal(guard().resolveRequestLineage(compact).ok, false);
      const hooks = guard().extension.hooks?.find(h => h.task === compact.piTaskName)?.handlers as
        { beforeCompact: (input: unknown, runtime: unknown, context: unknown) => Promise<unknown> };
      await hooks.beforeCompact({}, { taskId: 302, conversationId: 1,
        snapshot: async () => ({ run: { first: 41 } }) }, BACKGROUND_CONTEXT);
      const valid = guard().resolveRequestLineage(compact);
      assert.ok(valid.ok && valid.inheritedRequestIds.includes(binding.requestId));

      // Revoking the selected disclosure grant MUST invalidate old binding even though wildcard + immediate replacement exist!
      assert.equal(revokeModelDisclosureGrant(db, { grantId: dExact.grant_id, reason: "revoke_exact", now: 1016 }), 1);
      grantModelDisclosure(db, { ...dExactParams, now: 1017 });
      assert.equal(checkConversationModelDisclosure(db, {
        runtimeEpoch: epoch, conversationId: "1", principalId: "owner", scopeId: "scope:default",
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 1018,
      }).ok, true, "ordinary check still allows new request under replacement grant");
      assert.equal(verifyRequestAuthorityBinding(db, binding, { now: 1018, currentRuntimeEpoch: epoch, checkCurrentSources: true }).ok, false, "old binding must NOT resurrect under wildcard or re-granted disclosure");

      assert.equal(guard().resolveRequestLineage(compact).ok, false, "restarted compaction may not switch grant");
      console.log("PASS AUD-02");
      // Read-grant revoke + immediate re-grant on a fresh binding
      const eval2 = evaluateConversationModelDisclosure(db, {
        runtimeEpoch: epoch, conversationId: "1", principalId: "owner", scopeId: "scope:default",
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 1019,
      });
      assert.equal(eval2.ok, true);
      const binding2: RequestAuthorityBinding = { ...binding, requestId: `mreq_a01_r_${exactFirst}`, sources: eval2.evidence };
      assert.equal(revokeSourceReadGrant(db, { grantId: rExact.grant_id, reason: "revoke_read", now: 1020 }), true);
      grantSourceRead(db, { ...rExactParams, now: 1021 });
      assert.equal(verifyRequestAuthorityBinding(db, binding2, { now: 1022, currentRuntimeEpoch: epoch, checkCurrentSources: true }).ok, false, "old binding must NOT resurrect under re-granted read permission");
    } finally {
      db.close();
    }
  }
  console.log("PASS A01");

  // ---------------- A02: Multi-source, parent chain, memory, persona, connection, vault, project, scope epoch ----------------
  {
    const { db, epoch } = makeDb("a02");
    try {
      registerConversationScope(db, { runtimeEpoch: epoch, conversationId: "2", scopeId: "scope:default", principalId: "owner", now: 1000 });
      const vaultDir = path.join(workDir, "vault-a02");
      const dataDirA02 = path.join(workDir, "data-a02");
      mkdirSync(dataDirA02, { recursive: true });
      mkdirSync(path.join(vaultDir, "wiki/topics"), { recursive: true });
      const vaultFile = path.join(vaultDir, "wiki/topics/Private.md");
      writeFileSync(vaultFile, "---\nsensitivity: private\n---\n# Private\nVault secret note.\n", "utf8");
      const vaultWs = createVaultWorkspace({
        preferences: () => ({ trustProfile: "standard", vaultRoot: vaultDir }),
        dataDir: dataDirA02,
        owner: { principalId: "owner", scopeId: "scope:default" },
        legacyRoot: () => undefined,
      });
      vaultWs.attach(db);

      // 1. Parent chain: conv 1 has workspace_read, conv 2 inherits it
      const wsDigest = sha256Hex("parent-ws");
      const wsRead = grantSourceRead(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace", resourceId: "workspace",
        operations: ["read"], constraints: { allowedRelPaths: ["p.md"], operatorWorkspaceRoot: "/ws-a02" }, now: 1000,
      });
      recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "1", principalId: "owner", sourceType: "workspace_read",
        sourceId: "workspace:p.md", versionRef: wsDigest, title: "p.md", contentDigest: wsDigest,
        metadata: { operatorWorkspaceRoot: "/ws-a02" }, now: 1001,
      });
      inheritConversationSources(db, { runtimeEpoch: epoch, fromConversationId: "1", toConversationId: "2", principalId: "owner", now: 1002 });
      const wsDisc = grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:p.md", wsDigest, "/ws-a02"),
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: 1002,
      });

      // 2. Memory source
      const memDigest = sha256Hex("mem-body");
      db.prepare(`
        INSERT INTO memory_notes(note_id, principal_id, scope_id, domain, tier, title, body, content_digest, version, quarantined, created_at, updated_at)
        VALUES ('n1', 'owner', 'scope:default', 'default', 'L1', 'Memo', 'mem-body', ?, 1, 0, 1000, 1000)
      `).run(memDigest);
      grantSourceRead(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "memory", resourceId: "memory:default",
        operations: ["read"], now: 1000,
      });
      recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", sourceType: "memory",
        sourceId: "memory:n1", versionRef: "v1", title: "Memo", contentDigest: memDigest,
        metadata: { domain: "default" }, now: 1003,
      });
      grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "memory",
        sourceId: memoryModelSourceId("n1", 1),
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: 1003,
      });

      // 3. Persona source
      const persona = saveAgentPersona(db, { principalId: "owner", contentText: "Be concise.", now: 1000 });
      recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", sourceType: "persona",
        sourceId: personaSourceId(), versionRef: `v${persona.version}`, title: "Persona",
        contentDigest: persona.contentSha256, metadata: { version: persona.version }, now: 1004,
      });
      const personaDisc = grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "persona",
        sourceId: personaSourceId(), provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: 1004,
      });

      // 4. Operator connection (imap)
      grantSourceRead(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "imap", resourceId: "imap:INBOX",
        operations: ["read"], constraints: { operatorConnectionId: "conn-1" }, now: 1000,
      });
      recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", sourceType: "imap",
        sourceId: "imap:INBOX:1", versionRef: "uid=1", title: "Mail", contentDigest: sha256Hex("mail"),
        metadata: { mailbox: "INBOX", operatorConnectionId: "conn-1" }, now: 1005,
      });
      const imapDisc = grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "imap",
        sourceId: "operator-connection:conn-1", provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: 1005,
      });

      // 5. Vault private file
      const vInfo = vaultWs.disclosureFile(db, { principalId: "owner", scopeId: "scope:default" }, "vault:wiki/topics/Private.md")!;
      const vaultGrant = grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "vault_read",
        sourceId: vaultGrantSourceId({
          principalId: "owner", scopeId: "scope:default", vaultBinding: vInfo.binding,
          provider: "fake-local", modelId: "m1", baseUrl, slotName: "router",
          purpose: "conversation", relPath: "wiki/topics/Private.md",
          versionId: vInfo.versionId, digest: vInfo.contentDigest,
        }),
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 1006,
      });
      const vaultRec = recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", sourceType: "vault_read",
        sourceId: "vault:wiki/topics/Private.md", versionRef: vInfo.versionId, title: "vault:wiki/topics/Private.md",
        contentDigest: vInfo.contentDigest, metadata: { vaultBinding: vInfo.binding, grantIds: [vaultGrant.grant_id] }, now: 1006,
      });
      assert.ok(vaultRec.record_id);

      // 6. Project confirmation
      db.prepare(`
        INSERT INTO projects(project_id, principal_id, scope_id, name, goal, status, state_revision, created_at, updated_at)
        VALUES ('proj-1', 'owner', 'scope:default', 'Project One', 'Goal', 'active', 1, 1000, 1000)
      `).run();
      db.prepare(`
        INSERT INTO project_sources(link_id, project_id, kind, runtime_epoch, source_id, version_ref, entry_id, linked_at)
        VALUES ('lnk-1', 'proj-1', 'conversation', ?, '2', 'v1', NULL, 1000)
      `).run(epoch);
      const projPayload = "Project background payload";
      const projSrc = recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", sourceType: "project_context",
        sourceId: "proj-1", versionRef: "nonce-1", title: "Project One",
        contentDigest: sha256Hex(projPayload), now: 1007,
      });
      rememberProjectConfirmation(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", scopeId: "scope:default",
        recordId: projSrc.record_id, nonce: "nonce-1", projectId: "proj-1", linkId: "lnk-1", scopeEpoch: 1,
        destination: { provider: "fake-local", modelId: "m1", baseUrl, slotName: "router" },
        payload: projPayload, current: () => true,
      });

      const evalAll = evaluateConversationModelDisclosure(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", scopeId: "scope:default",
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 1010,
      });
      assert.equal(evalAll.ok, true, evalAll.ok ? "" : evalAll.reason);
      assert.equal(evalAll.evidence.length, 6);
      const baseBinding: RequestAuthorityBinding = {
        v: 1, requestId: "mreq_a02", runtimeEpoch: epoch, conversationId: "2",
        ownerTaskId: "t2", piTaskId: "20", piTaskName: "pi.generation", principalId: "owner",
        scopeId: "scope:default", scopeEpoch: 1, purpose: "router", slotName: "router", disclosureSlot: "router",
        provider: "fake-local", modelId: "m1", baseUrl, entryMethod: "streamSimple",
        inheritedRequestIds: [], sources: evalAll.evidence,
      };
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1011, currentRuntimeEpoch: epoch, checkCurrentSources: true }).ok, true);

      // Individually test each invalidation condition (rolling back / restoring to test all!)
      // (a) Project confirmation forgotten (simulates restart loss)
      forgetProjectConfirmation(db, projSrc.record_id);
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1012, currentRuntimeEpoch: epoch }).ok, false);
      rememberProjectConfirmation(db, {
        runtimeEpoch: epoch, conversationId: "2", principalId: "owner", scopeId: "scope:default",
        recordId: projSrc.record_id, nonce: "nonce-1", projectId: "proj-1", linkId: "lnk-1", scopeEpoch: 1,
        destination: { provider: "fake-local", modelId: "m1", baseUrl, slotName: "router" },
        payload: projPayload, current: () => true,
      });
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1013, currentRuntimeEpoch: epoch }).ok, true);

      // (b) Memory edited (version bump)
      db.prepare("UPDATE memory_notes SET version = 2, content_digest = ? WHERE note_id = 'n1'").run(sha256Hex("mem-body-v2"));
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1014, currentRuntimeEpoch: epoch }).ok, false);
      db.prepare("UPDATE memory_notes SET version = 1, content_digest = ? WHERE note_id = 'n1'").run(memDigest);
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1015, currentRuntimeEpoch: epoch }).ok, true);

      // (c) Persona grant revoked & re-granted
      revokeModelDisclosureGrant(db, { grantId: personaDisc.grant_id, reason: "persona_revoke", now: 1016 });
      grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "persona",
        sourceId: personaSourceId(), provider: "fake-local", modelId: "m1", baseUrl, slotName: "*", now: 1017,
      });
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1018, currentRuntimeEpoch: epoch }).ok, false);
      db.prepare("UPDATE model_disclosure_grants SET revoked_at = NULL WHERE grant_id = ?").run(personaDisc.grant_id);
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1019, currentRuntimeEpoch: epoch }).ok, true);

      // (d) IMAP connection disclosure grant revoked
      revokeModelDisclosureGrant(db, { grantId: imapDisc.grant_id, reason: "imap_revoke", now: 1020 });
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1021, currentRuntimeEpoch: epoch }).ok, false);
      db.prepare("UPDATE model_disclosure_grants SET revoked_at = NULL WHERE grant_id = ?").run(imapDisc.grant_id);

      // (e) Vault file content changed on disk (digest/version change)
      writeFileSync(vaultFile, "---\nsensitivity: private\n---\n# Private\nModified body.\n", "utf8");
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1022, currentRuntimeEpoch: epoch }).ok, false);
      writeFileSync(vaultFile, "---\nsensitivity: private\n---\n# Private\nVault secret note.\n", "utf8");
      // Note: vault ledger creates a new versionId even when bytes revert (by design!) -> old versionId stays invalid!
      assert.equal(verifyRequestAuthorityBinding(db, baseBinding, { now: 1023, currentRuntimeEpoch: epoch }).ok, false);

      // (f) Scope epoch increment invalidates immediately
      const wsOnlyBinding: RequestAuthorityBinding = {
        ...baseBinding,
        sources: evalAll.evidence.filter((e) => e.sourceType === "workspace_read"),
      };
      assert.equal(verifyRequestAuthorityBinding(db, wsOnlyBinding, { now: 1024, currentRuntimeEpoch: epoch }).ok, true);
      db.prepare("UPDATE scopes SET scope_epoch = 2 WHERE scope_id = 'scope:default'").run();
      assert.equal(verifyRequestAuthorityBinding(db, wsOnlyBinding, { now: 1025, currentRuntimeEpoch: epoch }).ok, false);
      db.prepare("UPDATE scopes SET scope_epoch = 1 WHERE scope_id = 'scope:default'").run();

      // (g) Parent chain read grant revoked
      assert.ok(wsDisc.grant_id);
      revokeSourceReadGrant(db, { grantId: wsRead.grant_id, reason: "parent_read_revoke", now: 1026 });
      assert.equal(verifyRequestAuthorityBinding(db, wsOnlyBinding, { now: 1027, currentRuntimeEpoch: epoch }).ok, false);
    } finally {
      db.close();
    }
  }
  console.log("PASS A02");

  // ---------------- A03: Same-transaction atomicity, conflict rollback, audit isolation ----------------
  {
    const { db, epoch } = makeDb("a03");
    try {
      const makeBinding = (requestId: string, modelId = "m1"): RequestAuthorityBinding => ({
        v: 1, requestId, runtimeEpoch: epoch, conversationId: "1",
        ownerTaskId: "t-a03", piTaskId: "30", piTaskName: "pi.generation", principalId: "owner",
        scopeId: "scope:default", scopeEpoch: 1, purpose: "router", slotName: "router", disclosureSlot: "router",
        provider: "fake-local", modelId, baseUrl, entryMethod: "streamSimple",
        inheritedRequestIds: [], sources: [],
      });

      // (1) Fault BEFORE authority write (injectFaultAfterFirstAccount) rolls back everything
      assert.throws(() => {
        reserveBudget(db, {
          requestId: "mreq_fault_before", runtimeEpoch: epoch, conversationId: "1", ownerTaskId: "t-a03",
          purpose: "router", upperMu: 100, now: 2000, binding: { provider: "fake-local", modelId: "m1" },
          authorityBinding: makeBinding("mreq_fault_before"),
          injectFaultAfterFirstAccount: () => { throw new Error("injected_before_authority"); },
        });
      }, /injected_before_authority/);
      assert.equal(readRequestAuthority(db, "mreq_fault_before"), null);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_reservations WHERE request_id = 'mreq_fault_before'").get()?.n, 0);
      assert.equal(getBudgetAccount(db, taskAccountIdFor("t-a03")), null);

      // (2) Fault AFTER authority write (SQLite AFTER INSERT trigger aborting tx) rolls back accounts + reservation + authority atomically!
      db.exec(`
        CREATE TEMP TRIGGER abort_after_auth_insert
        AFTER INSERT ON audit_events
        WHEN NEW.entity_type = '${REQUEST_AUTHORITY_ENTITY_TYPE}' AND NEW.entity_id = 'mreq_fault_after'
        BEGIN
          SELECT RAISE(ABORT, 'injected_after_authority_write');
        END;
      `);
      assert.throws(() => {
        reserveBudget(db, {
          requestId: "mreq_fault_after", runtimeEpoch: epoch, conversationId: "1", ownerTaskId: "t-a03",
          purpose: "router", upperMu: 100, now: 2001, binding: { provider: "fake-local", modelId: "m1" },
          authorityBinding: makeBinding("mreq_fault_after"),
        });
      }, /injected_after_authority_write/);
      db.exec("DROP TRIGGER abort_after_auth_insert;");
      assert.equal(readRequestAuthority(db, "mreq_fault_after"), null, "authority write must roll back with tx");
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_reservations WHERE request_id = 'mreq_fault_after'").get()?.n, 0);
      assert.equal(getBudgetAccount(db, taskAccountIdFor("t-a03")), null, "task account must roll back cleanly");

      // (3) Budget exceeded denial writes 0 authority records
      assert.throws(() => {
        reserveBudget(db, {
          requestId: "mreq_over_budget", runtimeEpoch: epoch, conversationId: "1", ownerTaskId: "t-a03",
          purpose: "router", upperMu: 500, defaultTaskLimitMu: 100, now: 2002, binding: { provider: "fake-local", modelId: "m1" },
          authorityBinding: makeBinding("mreq_over_budget"),
        });
      }, BudgetDeniedError);
      assert.equal(readRequestAuthority(db, "mreq_over_budget"), null);

      // (4) Normal atomic commit succeeds; binding_json keeps original fields; audit log (incl. includeAll) hides internal events
      const reserved = reserveBudget(db, {
        requestId: "mreq_ok_a03", runtimeEpoch: epoch, conversationId: "1", ownerTaskId: "t-a03",
        purpose: "router", upperMu: 100, now: 2003, binding: { provider: "fake-local", modelId: "m1" },
        authorityBinding: makeBinding("mreq_ok_a03"),
      });
      assert.deepEqual(JSON.parse(reserved.reservation.binding_json), { modelId: "m1", provider: "fake-local" });
      assert.equal(readRequestAuthority(db, "mreq_ok_a03")?.requestId, "mreq_ok_a03");
      assert.equal(readTaskFirstRequestId(db, epoch, "1", "30"), "mreq_ok_a03");

      // (5) Same key + identical content is idempotent in persistRequestAuthorityInTx; same key + different content throws ConflictError & does NOT overwrite!
      persistRequestAuthorityInTx(db, makeBinding("mreq_ok_a03", "m1"), 2004);
      assert.throws(() => {
        persistRequestAuthorityInTx(db, makeBinding("mreq_ok_a03", "m2-tampered"), 2005);
      }, RequestAuthorityConflictError);
      assert.equal(readRequestAuthority(db, "mreq_ok_a03")?.modelId, "m1", "conflict must NOT overwrite stored authority");

      // (6) Pre-existing conflicting authority row for a new requestId rolls back reserveBudget completely!
      persistRequestAuthorityInTx(db, makeBinding("mreq_collide", "m-other"), 2006);
      const heldBefore = getBudgetAccount(db, taskAccountIdFor("t-a03"))!.held_mu;
      assert.throws(() => {
        reserveBudget(db, {
          requestId: "mreq_collide", runtimeEpoch: epoch, conversationId: "1", ownerTaskId: "t-a03",
          purpose: "router", upperMu: 100, now: 2007, binding: { provider: "fake-local", modelId: "m1" },
          authorityBinding: makeBinding("mreq_collide", "m1"),
        });
      }, RequestAuthorityConflictError);
      assert.equal(getBudgetAccount(db, taskAccountIdFor("t-a03"))!.held_mu, heldBefore, "conflict must leave held_mu untouched");
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_reservations WHERE request_id = 'mreq_collide'").get()?.n, 0);
      assert.equal(readRequestAuthority(db, "mreq_collide")?.modelId, "m-other", "original conflicting record must remain intact");

      // (7) User-facing audit log (even with includeAll: true) MUST NOT expose internal authority events
      const auditView = listAuthorizedAuditLog(db, {
        principalId: "owner", activeRuntimeEpoch: epoch, includeAll: true, limit: 100,
      });
      assert.equal(
        auditView.items.some((i) => i.entityType === REQUEST_AUTHORITY_ENTITY_TYPE || i.entityType === TOOL_ROUND_AUTHORITY_ENTITY_TYPE),
        false,
        "internal authority events must never appear in user audit log (even includeAll=true)",
      );
    } finally {
      db.close();
    }
  }
  console.log("PASS A03");

  // ---------------- A04 & A05: Delayed onPayload, ALS loss, pinned endpoint, completeSimple, hot reload, compaction, disabled SDK methods ----------------
  {
    const { db, epoch } = makeDb("a04-a05");
    try {
      const digest = sha256Hex("ws-a04");
      grantSourceRead(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace", resourceId: "workspace",
        operations: ["read"], constraints: { allowedRelPaths: ["a04.md"], operatorWorkspaceRoot: "/ws" }, now: 1000,
      });
      recordConversationSource(db, {
        runtimeEpoch: epoch, conversationId: "1", principalId: "owner", sourceType: "workspace_read",
        sourceId: "workspace:a04.md", versionRef: digest, title: "a04.md", contentDigest: digest,
        metadata: { operatorWorkspaceRoot: "/ws" }, now: 1001,
      });
      let activeGrant = grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:a04.md", digest, "/ws"),
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 1002,
      });

      const vault = new HostCredentialVault();
      vault.registerSlot({ slotId: "cred-1", provider: "fake-local", allowedModelIds: ["m1"], allowedBaseUrls: [baseUrl], priceVersion: "v1" }, "fake-local-secret-123456");
      vault.registerSlot({ slotId: "cred-pinned", provider: "custom-openai", allowedModelIds: ["m1"], allowedBaseUrls: [baseUrl], priceVersion: "v1" }, LOCAL_MODEL_CREDENTIAL);

      const telemetry = new HostPhaseTelemetry();
      const routerSlot: ModelSlotConfig = {
        slotName: "router", provider: "fake-local", modelId: "m1", baseUrl, credentialSlotId: "cred-1",
        contextWindow: 32000, maxTokens: 512, outboundAuthorized: true,
        priceSchedule: { provider: "fake-local", modelId: "m1", priceVersion: "v1", inputPerMTokMu: 1000, outputPerMTokMu: 2000, syntheticFixedUpperMu: 100 },
      };
      const pinnedSlot: ModelSlotConfig = {
        slotName: "worker", provider: "custom-openai", modelId: "m1", baseUrl, credentialSlotId: "cred-pinned",
        contextWindow: 32000, maxTokens: 512, outboundAuthorized: true, standardCatalog: true, allowLoopback: true,
        priceSchedule: { provider: "custom-openai", modelId: "m1", priceVersion: "v1", inputPerMTokMu: 1000, outputPerMTokMu: 2000, allowTokenBoundEstimation: true },
      };

      let currentPurpose: "router" | "worker" | "compaction" = "router";
      let returnNullAuth = false;
      let lastRequestId = "";
      const controller = createHostModelsEgress({
        govDb: db, getRuntimeEpoch: () => epoch, vault, telemetry, slots: [routerSlot, pinnedSlot],

        resolveTaskConversation: () => "1",
        resolveBudgetOwner: () => ({ conversationId: "1", ownerTaskId: "task-a04", purpose: currentPurpose }),
        resolveConversationAuth: () => (returnNullAuth ? null : { principalId: "owner", scopeId: "scope:default" }),
        onReservationRecorded: (info) => { lastRequestId = info.requestId; },
      });
      const { models } = controller;
      const fakeModel = models.getModel("fake-local", "m1")!;
      const pinnedModel = models.getModel("custom-openai", "m1")!;

      const runInSpan = <T>(taskId: number, fn: (span: TelemetrySpan) => Promise<T>) =>
        telemetry.startSpan(
          { name: "pi.durable.phase", attributes: { "task.id": taskId, "task.name": "pi.generation", phase: "request", kind: "run", attempt: 1, resumed: false } },
          fn,
        );

      // (A04-1) Normal control send -> received +1, SETTLED
      const before1 = receivedCount;
      const msg1 = await runInSpan(101, (span) =>
        models.streamSimple(fakeModel, { messages: [{ role: "user", content: "ok", timestamp: 1000 }] }, { telemetry: span }).result(),
      );
      assert.equal(receivedCount - before1, 1);
      assert.equal(msg1.stopReason, "stop");
      assert.equal(db.prepare("SELECT state FROM budget_reservations WHERE request_id = ?").get(lastRequestId)?.state, "SETTLED");

      // (A04-2) 5A worst-case: delayed onPayload + ALS disabled + revoke & immediate re-grant + NO abort notification -> received 0, RELEASED!
      const als = new AsyncLocalStorage<string>();
      const before2 = receivedCount;
      const msg2 = await als.run("ctx-tag", () =>
        runInSpan(102, (span) =>
          models.streamSimple(fakeModel, { messages: [{ role: "user", content: "revoke-regrant-no-als", timestamp: 2000 }] }, {
            telemetry: span,
            onPayload: async (payload) => {
              als.disable();
              revokeModelDisclosureGrant(db, { grantId: activeGrant.grant_id, reason: "5a_revoke", now: 2001 });
              activeGrant = grantModelDisclosure(db, {
                principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
                sourceId: workspaceModelSourceId("workspace:a04.md", digest, "/ws"),
                provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 2002,
              });
              await new Promise((r) => setTimeout(r, 110));
              return payload;
            },
          }).result(),
        ),
      );
      assert.equal(receivedCount - before2, 0, "5A delayed revoke+regrant without ALS/abort must send 0 HTTP requests");
      assert.equal(msg2.stopReason, "aborted");
      assert.equal(msg2.errorMessage, "disclosure_denied");
      const res2 = db.prepare("SELECT state, actual_mu FROM budget_reservations WHERE request_id = ?").get(lastRequestId) as { state: string; actual_mu: number };
      assert.deepEqual({ ...res2 }, { state: "RELEASED", actual_mu: 0 });

      // (A04-3) Missing persisted authority row deleted before send -> received 0, RELEASED!
      const before3 = receivedCount;
      const msg3 = await runInSpan(103, (span) =>
        models.streamSimple(fakeModel, { messages: [{ role: "user", content: "missing-persisted", timestamp: 2100 }] }, {
          telemetry: span,
          onPayload: async (payload) => {
            db.prepare("DELETE FROM audit_events WHERE entity_type = ? AND entity_id = ? AND event_key = ?")
              .run(REQUEST_AUTHORITY_ENTITY_TYPE, lastRequestId, REQUEST_AUTHORITY_EVENT_KEY);
            return payload;
          },
        }).result(),
      );
      assert.equal(receivedCount - before3, 0);
      assert.equal(msg3.stopReason, "aborted");
      assert.equal(db.prepare("SELECT state FROM budget_reservations WHERE request_id = ?").get(lastRequestId)?.state, "RELEASED");

      // (A04-4) completeSimple normal control vs revoke+regrant during onPayload
      const before4a = receivedCount;
      const compOk = await runInSpan(104, (span) =>
        models.completeSimple(fakeModel, { messages: [{ role: "user", content: "complete-ok", timestamp: 2200 }] }, { telemetry: span }),
      );
      assert.equal(receivedCount - before4a, 1);
      assert.equal(compOk.stopReason, "stop");

      const before4b = receivedCount;
      const compRev = await runInSpan(105, (span) =>
        models.completeSimple(fakeModel, { messages: [{ role: "user", content: "complete-rev", timestamp: 2210 }] }, {
          telemetry: span,
          onPayload: async (payload) => {
            revokeModelDisclosureGrant(db, { grantId: activeGrant.grant_id, reason: "complete_revoke", now: 2211 });
            activeGrant = grantModelDisclosure(db, {
              principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
              sourceId: workspaceModelSourceId("workspace:a04.md", digest, "/ws"),
              provider: "fake-local", modelId: "m1", baseUrl, slotName: "router", now: 2212,
            });
            await new Promise((r) => setTimeout(r, 40));
            return payload;
          },
        }),
      );
      assert.equal(receivedCount - before4b, 0);
      assert.equal(compRev.stopReason, "aborted");
      assert.equal(compRev.errorMessage, "disclosure_denied");
      assert.equal(db.prepare("SELECT state FROM budget_reservations WHERE request_id = ?").get(lastRequestId)?.state, "RELEASED");

      // (A04-5) Pinned endpoint (standardCatalog + allowLoopback -> real createPinnedModelFetch DNS & body buffer)
      currentPurpose = "worker";
      let pinnedGrant = grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:a04.md", digest, "/ws"),
        provider: "custom-openai", modelId: "m1", baseUrl, slotName: "worker", now: 2300,
      });
      const beforePinOk = receivedCount;
      const pinOk = await runInSpan(106, (span) =>
        models.streamSimple(pinnedModel, { messages: [{ role: "user", content: "pinned-ok", timestamp: 2300 }] }, { telemetry: span }).result(),
      );
      assert.equal(receivedCount - beforePinOk, 1);
      assert.equal(pinOk.stopReason, "stop");

      const beforePinRev = receivedCount;
      const pinRev = await runInSpan(107, (span) =>
        models.streamSimple(pinnedModel, { messages: [{ role: "user", content: "pinned-rev", timestamp: 2310 }] }, {
          telemetry: span,
          onPayload: async (payload) => {
            revokeModelDisclosureGrant(db, { grantId: pinnedGrant.grant_id, reason: "pinned_revoke", now: 2311 });
            pinnedGrant = grantModelDisclosure(db, {
              principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
              sourceId: workspaceModelSourceId("workspace:a04.md", digest, "/ws"),
              provider: "custom-openai", modelId: "m1", baseUrl, slotName: "worker", now: 2312,
            });
            return payload;
          },
        }).result(),
      );
      assert.equal(receivedCount - beforePinRev, 0, "pinned endpoint must block revoke+regrant before transport send");
      assert.equal(pinRev.stopReason, "aborted");
      assert.equal(db.prepare("SELECT state FROM budget_reservations WHERE request_id = ?").get(lastRequestId)?.state, "RELEASED");

      // (A05-1) Missing conversation auth fails closed (0 send)
      currentPurpose = "router";
      returnNullAuth = true;
      const beforeNullAuth = receivedCount;
      const beforeReservation = lastRequestId;
      const nullAuthMsg = await runInSpan(108, (span) =>
        models.streamSimple(fakeModel, { messages: [{ role: "user", content: "no-auth", timestamp: 2400 }] }, { telemetry: span }).result(),
      );
      returnNullAuth = false;
      assert.equal(receivedCount - beforeNullAuth, 0);
      assert.equal(nullAuthMsg.stopReason, "error");
      assert.match(nullAuthMsg.errorMessage ?? "", /Conversation access or Worker authority/);
      assert.equal(lastRequestId, beforeReservation, "missing identity must fail before reservation");

      // (A05-2) Compaction vs router disclosure slot separation
      currentPurpose = "compaction";
      const beforeCompDeny = receivedCount;
      const compDeny = await runInSpan(109, (span) =>
        models.streamSimple(fakeModel, { messages: [{ role: "user", content: "compact-no-grant", timestamp: 2500 }] }, { telemetry: span }).result(),
      );
      assert.equal(receivedCount - beforeCompDeny, 0, "router-only grant must not authorize compaction disclosure");
      assert.equal(compDeny.stopReason, "error");

      grantModelDisclosure(db, {
        principalId: "owner", scopeId: "scope:default", sourceType: "workspace_read",
        sourceId: workspaceModelSourceId("workspace:a04.md", digest, "/ws"),
        provider: "fake-local", modelId: "m1", baseUrl, slotName: "compaction", now: 2501,
      });
      const beforeCompAllow = receivedCount;
      const compAllow = await runInSpan(110, (span) =>
        models.streamSimple(fakeModel, { messages: [{ role: "user", content: "compact-ok", timestamp: 2502 }] }, { telemetry: span }).result(),
      );
      assert.equal(receivedCount - beforeCompAllow, 1);
      assert.equal(compAllow.stopReason, "stop");
      assert.equal(readRequestAuthority(db, lastRequestId)?.disclosureSlot, "compaction");

      // (A05-3) Hot-swap disabling outboundAuthorized mid-flight blocks send & releases budget
      currentPurpose = "router";
      const beforeHot = receivedCount;
      const hotMsg = await runInSpan(111, (span) =>
        models.streamSimple(fakeModel, { messages: [{ role: "user", content: "hot-swap-off", timestamp: 2600 }] }, {
          telemetry: span,
          onPayload: async (payload) => {
            controller.swapModelSlots([{ ...routerSlot, outboundAuthorized: false }, pinnedSlot]);
            return payload;
          },
        }).result(),
      );
      assert.equal(receivedCount - beforeHot, 0);
      assert.equal(hotMsg.stopReason, "aborted");
      assert.equal(db.prepare("SELECT state FROM budget_reservations WHERE request_id = ?").get(lastRequestId)?.state, "RELEASED");

      // (A05-4) Disabled SDK methods stay blocked with 0 HTTP
      const beforeDisabled = receivedCount;
      for (const method of [
        "stream", "complete", "streamDeferred", "fetchDeferred", "cancelDeferred",
        "generateImages", "classify", "getProviders", "getProvider", "login", "logout", "refresh",
      ] as const) {
        assert.throws(() => (models[method] as () => unknown)(), /Direct Models access is disabled/);
      }
      assert.equal(receivedCount - beforeDisabled, 0);
    } finally {
      db.close();
    }
  }
  console.log("PASS A04 A05");

  // Self-audit hardening regressions:
  {
    const { db, epoch } = makeDb("self-audit");
    try {
      // (1) Corrupt task first:v1 anchor forces persistRequestAuthorityInTx + reserveBudget rollback
      const badTaskId = taskFirstRequestEntityId(epoch, "1", "77");
      db.prepare(
        `INSERT INTO audit_events(entity_type, entity_id, event_key, event_type, occurred_at, details_json)
         VALUES (?, ?, ?, 'internal_task_first_request', 100, '{corrupt')`,
      ).run(REQUEST_AUTHORITY_ENTITY_TYPE, badTaskId, TASK_FIRST_REQUEST_EVENT_KEY);
      assert.throws(
        () =>
          reserveBudget(db, {
            runtimeEpoch: epoch,
            requestId: "req-corrupt-anchor",
            ownerTaskId: "owner-audit",
            conversationId: "1",
            purpose: "router",
            upperMu: 100,
            now: 101,
            binding: { piTaskId: 77 },
            authorityBinding: {
              v: 1,
              requestId: "req-corrupt-anchor",
              runtimeEpoch: epoch,
              conversationId: "1",
              ownerTaskId: "owner-audit",
              piTaskId: "77",
              piTaskName: "pi.generation",
              principalId: "owner",
              scopeId: "scope:default",
              scopeEpoch: 1,
              purpose: "router",
              slotName: "router",
              disclosureSlot: "router",
              provider: "fake-local",
              modelId: "m1",
              baseUrl: "http://127.0.0.1:9",
              entryMethod: "streamSimple",
              inheritedRequestIds: [],
              sources: [],
            },
          }),
        (err) => err instanceof RequestAuthorityConflictError && err.code === "request_authority_conflict",
      );
      assert.equal(
        db.prepare("SELECT 1 FROM budget_reservations WHERE request_id = 'req-corrupt-anchor'").get(),
        undefined,
        "corrupt first:v1 anchor must roll back budget reservation",
      );

      // (2) isValidToolRoundAuthorityRecord rejects unexpected extra keys
      assert.equal(
        isValidToolRoundAuthorityRecord({
          v: 1,
          runtimeEpoch: epoch,
          conversationId: "1",
          generationTaskId: "1",
          assistantEntryId: 2,
          requestId: "req-1",
          toolTaskIds: ["3"],
        }),
        true,
      );
      assert.equal(
        isValidToolRoundAuthorityRecord({
          v: 1,
          runtimeEpoch: epoch,
          conversationId: "1",
          generationTaskId: "1",
          assistantEntryId: 2,
          requestId: "req-1",
          toolTaskIds: ["3"],
          extra: "forbidden",
        }),
        false,
      );

      // (3) verifyRecordedSourceAuthority rejects vault_read evidence missing required fields
      const vaultSrc = recordConversationSource(db, {
        runtimeEpoch: epoch,
        conversationId: "1",
        principalId: "owner",
        sourceType: "vault_read",
        sourceId: "vault:wiki/a.md",
        versionRef: "ver-1",
        title: "a.md",
        contentDigest: sha256Hex("abc"),
        metadata: { vaultBinding: "vb-1", grantIds: [] },
        now: 102,
      });
      // Register a minimal authority so liveRead succeeds and we exercise the pinned-evidence check directly.
      const { registerWorkspaceAuthority } = await import("../../src/governance/policy.ts");
      registerWorkspaceAuthority(db, {
        canReadLegacy: () => true,
        recordVaultReference: () => true,
        vaultAuthorityGrants: () => [],
      });
      const stripped = verifyRecordedSourceAuthority(db, {
        runtimeEpoch: epoch,
        conversationId: "1",
        principalId: "owner",
        scopeId: "scope:default",
        destination: { provider: "fake-local", modelId: "m1", baseUrl: "http://127.0.0.1:9", slotName: "router" },
        evidence: { recordId: vaultSrc.record_id, sourceType: "vault_read", readChain: [] },
        now: 103,
      });
      assert.equal(stripped.ok, false);
      assert.equal(stripped.code, "disclosure_denied");

      // (4) Durable queued input anchor survives reopen, preserves first-writer-wins, excludes from audit list, and rejects corruption
      const savedAnchor = persistQueuedInputAnchor(db, {
        runtimeEpoch: epoch,
        conversationId: "1",
        piRequestId: "pi-req-queued-1",
        activeRunFirstEntryId: 42,
        now: 104,
      });
      assert.equal(savedAnchor, 42);
      assert.equal(readQueuedInputAnchor(db, epoch, "1", "pi-req-queued-1"), 42);
      assert.equal(
        persistQueuedInputAnchor(db, {
          runtimeEpoch: epoch,
          conversationId: "1",
          piRequestId: "pi-req-queued-1",
          activeRunFirstEntryId: 99,
          now: 105,
        }),
        42,
      );
      assert.equal(
        listAuthorizedAuditLog(db, { principalId: "owner", activeRuntimeEpoch: epoch, includeAll: true }).items.some(
          (item) => item.entityType === REQUEST_AUTHORITY_ENTITY_TYPE,
        ),
        false,
        "queued input anchor must remain excluded from audit log even with includeAll=true",
      );
      const corruptQueuedId = queuedInputAnchorEntityId(epoch, "1", "pi-req-queued-bad");
      db.prepare(
        `INSERT INTO audit_events(entity_type, entity_id, event_key, event_type, occurred_at, details_json)
         VALUES (?, ?, ?, 'internal_queued_input_anchor', 106, '{bad')`,
      ).run(REQUEST_AUTHORITY_ENTITY_TYPE, corruptQueuedId, QUEUED_INPUT_ANCHOR_EVENT_KEY);
      assert.throws(
        () =>
          persistQueuedInputAnchor(db, {
            runtimeEpoch: epoch,
            conversationId: "1",
            piRequestId: "pi-req-queued-bad",
            activeRunFirstEntryId: 55,
            now: 107,
          }),
        (err) => err instanceof RequestAuthorityConflictError && err.code === "request_authority_conflict",
      );
    } finally {
      db.close();
    }
  }
  console.log("PASS SELF-AUDIT");
  console.log(JSON.stringify({ suite: "in-flight-revocation-batch1", status: "PASS", totalPhysicalRequests: receivedCount }));
} finally {
  server.close();
  await rmDirWithRetry(workDir);
}
