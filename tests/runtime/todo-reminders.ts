import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { ensureScope } from "../../src/governance/approvals.ts";
import { HostCredentialVault } from "../../src/governance/credentials.ts";
import { fireDueTodoReminders, type PersonalTodoView } from "../../src/governance/todos.ts";
import { AegisHostRuntime, type AegisHostConfig } from "../../src/runtime/harness.ts";
import { startWebServer } from "../../src/web/server.ts";
import { LOCKED_NODE_EXE, startFakeModelServer, startFakeSmtpServer } from "../fakes/client.ts";
import { rmDirWithRetry } from "../support/cli-helpers.ts";

const baseline = "06aa4b2553f965fb447118f69564f8c76406252f";
const root = mkdtempSync(path.join(tmpdir(), "aegis-r04-"));
const oldDir = path.join(root, "baseline");
const dataDir = path.join(root, "data");
const backup = path.join(root, "backup");
const govPath = path.join(dataDir, "aegis-gov.sqlite");
const scope = "scope:todo-shared";
const ownerToken = "SYNTHETIC_R04_OWNER";
const otherToken = "SYNTHETIC_R04_OTHER";
const commands: Array<{ command: string[]; exitCode: number }> = [];
let host: AegisHostRuntime | undefined;
let oldHost: AegisHostRuntime | undefined;
let web: Awaited<ReturnType<typeof startWebServer>> | undefined;
let model: Awaited<ReturnType<typeof startFakeModelServer>> | undefined;
let smtp: Awaited<ReturnType<typeof startFakeSmtpServer>> | undefined;
const streams: AbortController[] = [];

function run(exe: string, args: string[]): string {
  const result = spawnSync(exe, args, { encoding: "utf8", timeout: 45_000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  commands.push({ command: [exe, ...args], exitCode: result.status });
  return result.stdout;
}

function maintenance(entry: string, action: string): void {
  run(LOCKED_NODE_EXE, [entry, "--stage", "3", "--data-dir", dataDir, action, backup]);
}

function hashes(dir: string): string[] {
  return ["aegis-gov.sqlite", "pi-durable.sqlite"].map((file) =>
    createHash("sha256").update(readFileSync(path.join(dir, file))).digest("hex"));
}

function schema(db: DatabaseSync): number {
  return Number(db.prepare("PRAGMA user_version").get()?.["user_version"]);
}

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  const end = performance.now() + 10_000;
  while (!await check()) {
    assert.ok(performance.now() < end, "fixture condition timed out");
    await delay(25);
  }
}

function request(route: string, cookie?: string, method = "GET", body?: object): Promise<Response> {
  return fetch(web!.baseUrl + route, {
    method,
    headers: { origin: web!.baseUrl, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
}

async function login(token: string): Promise<string> {
  const response = await request("/api/auth/login", undefined, "POST", { token });
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

async function subscribe(cookie: string, lastEventId?: string) {
  const controller = new AbortController();
  streams.push(controller);
  const response = await fetch(web!.baseUrl + "/api/events", {
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
    headers: { cookie, ...(lastEventId ? { "last-event-id": lastEventId } : {}) },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /text\/event-stream/);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  return {
    close: () => controller.abort(),
    async next(): Promise<{ event: string; data: Record<string, unknown> } | null> {
      for (;;) {
        while (!buffered.includes("\n\n")) {
          const chunk = await reader.read();
          if (chunk.done) return null;
          buffered += decoder.decode(chunk.value, { stream: true }).replaceAll("\r\n", "\n");
        }
        const end = buffered.indexOf("\n\n");
        const frame = buffered.slice(0, end).split("\n");
        buffered = buffered.slice(end + 2);
        const event = frame.find((line) => line.startsWith("event: "))!.slice(7);
        if (event === "memory_updated") continue;
        return {
          event,
          data: JSON.parse(frame.find((line) => line.startsWith("data: "))!.slice(6)),
        };
      }
    },
  };
}

try {
  mkdirSync(oldDir);
  const archive = path.join(root, "baseline.tar");
  run("git", ["archive", "--format=tar", "-o", archive, baseline, "src", "package.json"]);
  run("tar", ["-xf", archive, "-C", oldDir]);
  symlinkSync(path.resolve("node_modules"), path.join(oldDir, "node_modules"), "junction");
  const oldModule = (file: string) => pathToFileURL(path.join(oldDir, "src", file)).href;
  const { AegisHostRuntime: BaselineHost } = await import(oldModule("runtime/harness.ts"));
  const { createPersonalTodo: createLegacyTodo } = await import(oldModule("governance/todos.ts"));

  model = await startFakeModelServer(path.join(root, "model"));
  smtp = await startFakeSmtpServer(path.join(root, "smtp"));
  const modelId = "r04-router";
  const priceVersion = "r04-fixture";
  const vault = new HostCredentialVault();
  vault.registerSlot({
    slotId: "r04", provider: "fake-local", allowedBaseUrls: [model.baseUrl], allowedModelIds: [modelId], priceVersion,
  }, "SYNTHETIC_R04_MODEL");
  let now = Date.now();
  const config: AegisHostConfig = {
    dataDir, vault, egressPolicy: { stage: 3 }, now: () => now, todoReminderPollIntervalMs: 25,
    smtpConfig: { host: smtp.host, port: smtp.smtpPort, fromAddress: "r04@local.test" },
    modelSlots: [{
      slotName: "router", provider: "fake-local", modelId, baseUrl: model.baseUrl, credentialSlotId: "r04",
      contextWindow: 128_000, maxTokens: 1024, outboundAuthorized: true,
      priceSchedule: { priceVersion, inputPerMTokMu: 0, outputPerMTokMu: 0, syntheticFixedUpperMu: 100, syntheticFixedActualMu: 60 },
    }],
  };

  const legacy = oldHost = await BaselineHost.start(config) as AegisHostRuntime;
  assert.equal(schema(legacy.govDb), 11);
  const conversationId = String((await legacy.createManagedConversation()).id);
  const epoch = legacy.runtimeEpoch;
  const created = createLegacyTodo(legacy.govDb, {
    principalId: "owner", scopeId: "scope:default", title: "Synthetic legacy todo", notes: "Legacy notes",
    dueAt: now + 10_000, now, sourceConversationId: conversationId, sourceRuntimeEpoch: epoch, sourceLabel: "fixture",
  });
  assert.ok(created.ok);
  const legacyId = created.todo.todoId as string;
  const row = (db: DatabaseSync) => db.prepare("SELECT * FROM personal_todos WHERE todo_id = ?").get(legacyId);
  const original = row(legacy.govDb);
  assert.ok(original);
  await legacy.close();
  oldHost = undefined;
  maintenance(path.join(oldDir, "src", "index.ts"), "--paired-backup");
  maintenance(path.resolve("src/index.ts"), "--verify-paired-backup");
  const backupHashes = hashes(backup);

  const active = host = await AegisHostRuntime.start(config);
  const activeSchema = schema(active.govDb);
  assert.ok(activeSchema >= 12);
  assert.ok(active.govDb.prepare("PRAGMA table_info(personal_todos)").all().some(({ name }) => name === "remind_at"));
  assert.equal(active.runtimeEpoch, epoch);
  assert.equal(active.startupReport.pairedCheck.ok, true);
  assert.deepEqual({ ...row(active.govDb) }, { ...original, remind_at: null, reminded_at: null });
  ensureScope(active.govDb, { scopeId: scope, allowedPrincipals: ["owner", "other"], allowedTools: [], allowedTargets: [] });
  web = await startWebServer({ host: active, uiMode: "stage2", port: 0, now: () => now, consoleTokens: { owner: ownerToken, other: otherToken } });
  assert.equal((await request("/api/events")).status, 401);
  const owner = await login(ownerToken);
  const other = await login(otherToken);
  const originalStream = await subscribe(owner);
  assert.deepEqual(await originalStream.next(), { event: "todo_snapshot", data: { reminders: [] } });
  const otherStream = await subscribe(other);
  assert.deepEqual(await otherStream.next(), { event: "todo_snapshot", data: { reminders: [] } });

  const add = async (title: string, remindAt: number | null) => {
    const response = await request("/api/todos", owner, "POST", { title, scopeId: scope, dueAt: now, remindAt });
    assert.equal(response.status, 200);
    return (await response.json()).todo as PersonalTodoView;
  };
  const reminder = await add("Synthetic due todo", now + 30_000);
  const completeEarly = await add("Synthetic complete early", now + 30_000);
  const noReminder = await add("Synthetic due date only", null);
  const action = (todo: PersonalTodoView, name: string) => "/api/todos/" + todo.todoId + "/" + name;
  const complete = (todo: PersonalTodoView, cookie: string) =>
    request(action(todo, "status"), cookie, "POST", { status: "DONE", expectedVersion: todo.version });
  assert.equal((await complete(completeEarly, owner)).status, 200);
  assert.equal((await complete(reminder, other)).status, 403);
  assert.equal((await request(action(reminder, "snooze"), other, "POST", {})).status, 403);
  assert.equal((await request(action(reminder, "follow-up"), other, "POST")).status, 403);
  assert.deepEqual((await (await request("/api/todos", other)).json()).todos, []);
  assert.equal((await request("/api/todos/" + noReminder.todoId, owner, "PATCH", { remindAt: "invalid" })).status, 400);
  const patched = await request("/api/todos/" + noReminder.todoId, owner, "PATCH", { remindAt: now + 5 });
  assert.equal((await patched.json()).todo.remindAt, now + 5);
  assert.equal((await request("/api/todos/" + noReminder.todoId, owner, "PATCH", { remindAt: null })).status, 200);
  const fired = (todo: PersonalTodoView) => active.govDb.prepare(
    "SELECT count(*) AS n FROM audit_events WHERE entity_id = ? AND event_type = 'todo_reminder_fired'",
  ).get(todo.todoId)?.["n"];

  now += 30_000;
  const first = await originalStream.next();
  assert.equal(first?.event, "todo_reminder");
  const due = (first?.data["upsert"] as PersonalTodoView[])[0]!;
  assert.equal(due.todoId, reminder.todoId);
  assert.equal(due.remindedAt, now);
  assert.equal(due.reminderDue, true);
  originalStream.close();
  const reconnected = await subscribe(owner, "old-cursor");
  assert.deepEqual(await reconnected.next(), { event: "todo_snapshot", data: { reminders: [due] } });
  const contender = new DatabaseSync(govPath);
  try {
    assert.deepEqual(fireDueTodoReminders(contender, now), []);
  } finally { contender.close(); }
  assert.equal(fired(reminder), 1);
  assert.equal(fired(completeEarly), 0);
  assert.equal(fired(noReminder), 0);

  const snoozed = await request(action(due, "snooze"), owner, "POST", { expectedVersion: due.version });
  assert.equal(snoozed.status, 200);
  const snoozedTodo = (await snoozed.json()).todo as PersonalTodoView;
  assert.equal(snoozedTodo.remindAt, now + 3_600_000);
  assert.equal(snoozedTodo.remindedAt, null);
  assert.deepEqual(await reconnected.next(), { event: "todo_reminder", data: { upsert: [], remove: [due.todoId] } });
  now += 3_599_999;
  await delay(90);
  assert.equal(fired(reminder), 1);
  now += 1;
  const repeated = await reconnected.next();
  const again = (repeated?.data["upsert"] as PersonalTodoView[])[0]!;
  assert.equal(repeated?.event, "todo_reminder");
  assert.equal(again.todoId, reminder.todoId);
  assert.equal(again.remindedAt, now);
  assert.equal(fired(reminder), 2);

  const otherOwn = await request("/api/todos", other, "POST", { title: "Synthetic other", scopeId: scope, remindAt: now });
  const otherTodo = (await otherOwn.json()).todo as PersonalTodoView;
  const otherEvent = await otherStream.next();
  assert.deepEqual((otherEvent?.data["upsert"] as PersonalTodoView[]).map((todo) => todo.todoId), [otherTodo.todoId]);
  assert.deepEqual((await (await request("/api/todos", other)).json()).todos.map((todo: PersonalTodoView) => todo.todoId), [otherTodo.todoId]);
  assert.equal((await model.stats()).totalPhysicalRequests, 0, "reminders must never call the model");

  await model.queue({ scripts: [{ kind: "text", modelId, text: "Synthetic follow-up accepted." }] });
  const follow = await request(action(again, "follow-up"), owner, "POST");
  assert.equal(follow.status, 200);
  const followed = (await follow.json()).conversationId;
  assert.equal(active.govDb.prepare(
    "SELECT scope_id FROM conversation_scopes WHERE runtime_epoch = ? AND conversation_id = ?",
  ).get(epoch, followed)?.["scope_id"], scope);
  await until(async () => (await model!.stats()).totalPhysicalRequests === 1);
  assert.equal((await complete(again, owner)).status, 200);
  assert.deepEqual(await reconnected.next(), { event: "todo_reminder", data: { upsert: [], remove: [again.todoId] } });
  now += 3_600_000;
  await delay(90);
  assert.equal(fired(reminder), 2);

  active.govDb.prepare("UPDATE scopes SET cancelled = 1 WHERE scope_id = ?").run(scope);
  assert.equal((await complete(again, owner)).status, 403);
  assert.equal((await request(action(otherTodo, "snooze"), other, "POST", {})).status, 403);
  assert.deepEqual(await otherStream.next(), { event: "todo_reminder", data: { upsert: [], remove: [otherTodo.todoId] } });
  assert.equal((await request("/api/auth/logout", owner, "POST")).status, 200);
  assert.equal(await reconnected.next(), null);
  otherStream.close();

  await web.close();
  web = undefined;
  await active.close();
  host = undefined;
  maintenance(path.resolve("src/index.ts"), "--restore-paired-backup");
  assert.deepEqual(hashes(dataDir), backupHashes);
  assert.deepEqual(hashes(backup), backupHashes);
  const rolledBack = oldHost = await BaselineHost.start(config) as AegisHostRuntime;
  assert.equal(schema(rolledBack.govDb), 11);
  assert.equal(rolledBack.startupReport.pairedCheck.ok, true);
  assert.equal(rolledBack.runtimeEpoch, epoch);
  assert.deepEqual(row(rolledBack.govDb), original);
  web = await startWebServer({ host: rolledBack, uiMode: "stage2", port: 0, consoleToken: ownerToken });
  const oldCookie = await login(ownerToken);
  const oldProjection = await request("/api/conversations/" + conversationId + "/snapshot", oldCookie);
  assert.equal(oldProjection.status, 200);
  const physicalRequests = (await model.stats()).totalPhysicalRequests;
  const smtpReceipts = (await smtp.stats()).totalReceived;
  assert.equal(physicalRequests, 1);
  assert.equal(smtpReceipts, 0);
  console.log(JSON.stringify({
    status: "PASS", node: process.version, sqlite: process.versions.sqlite, baseline, commands,
    schema: [11, activeSchema, 11], backupHashes, sameEpoch: true, legacyTodoAndTracePreserved: true,
    reminderClaims: 2, completedTodoClaims: 0, crossPrincipal: 403, snapshotAndDeltas: true,
    snoozeMs: 3_600_000, physicalRequests, smtpReceipts,
  }));
} finally {
  for (const controller of streams) controller.abort();
  await web?.close();
  await host?.close();
  await oldHost?.close();
  await model?.stop();
  await smtp?.stop();
  await rmDirWithRetry(root);
}
