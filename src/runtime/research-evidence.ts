import { researchClaims } from "../capabilities/cognitive/research-claims.ts";
import { readResearchSource } from "../capabilities/cognitive/research-sources.ts";
import { excerptOf, locateResearchText, searchResearchText, type ResearchAction } from "../capabilities/cognitive/research-tools.ts";
import { readResearchPage, researchUrl } from "../capabilities/cognitive/research-web.ts";
import { readWikiAnchor } from "../capabilities/cognitive/wiki-anchors.ts";
import { rejectWebSecret } from "../capabilities/web/reader.ts";
import { canonicalJson } from "../governance/canonical.ts";
import type { CognitiveOwner } from "../governance/cognitive-store.ts";
import { CREDENTIAL_REDACTION } from "../governance/leak-scanner.ts";
import type { VaultDestination } from "../governance/policy.ts";
import { getResearchTask, researchCanRead, researchCanRun, researchSnapshots, researchSteps,
  type ResearchSnapshot, type ResearchSource, type ResearchTask } from "../governance/research.ts";
import { scanMemoryText } from "../governance/scanner.ts";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import type { AegisHostRuntime } from "./harness.ts";

export type { ResearchAction };
const blocked = (): never => { throw new Error("research_evidence_blocked"); };
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const sameDestination = (a: VaultDestination, b: VaultDestination) => a.slotName === b.slotName &&
  a.provider === b.provider && a.modelId === b.modelId && a.baseUrl.replace(/\/+$/u, "") === b.baseUrl.replace(/\/+$/u, "");

// This object is deliberately stateless. Reusing a JS object, an old task
// projection or an index number never substitutes for a current authority.
export function createResearchEvidence(host: AegisHostRuntime, owner: CognitiveOwner) {
  const db = host.govDb;
  const now = () => (host.config.now ?? Date.now)();
  function guard(value: string) {
    try {
      host.config.webSearch?.guard(value);
      if (value.includes(CREDENTIAL_REDACTION)) blocked();
      rejectWebSecret(value, [...host.config.vault.registeredSecretMarkersForAudit(),
        ...(host.config.consoleCredentials?.values() ?? [])]);
    } catch { blocked(); }
  }
  function field(value: string, bytes: number) {
    if (typeof value !== "string" || !value.trim() || Buffer.byteLength(value) > bytes ||
        !scanMemoryText(value).clean || classifyVaultPrivacy(value) !== "normal") blocked();
    guard(value);
  }
  function context(standard: boolean) {
    const active = host.config.vaultWorkspace?.binding(db, owner);
    if (!active || active.id !== owner.vaultBinding || standard && active.trustProfile !== "standard") return blocked();
    return { db, owner, root: active.root, guard, now };
  }
  function prepare(itemIds: string[], pages: string[], urls: string[], extraPages: string[] = []) {
    try {
      if (![itemIds, pages, urls, extraPages].every(Array.isArray) ||
          itemIds.length + pages.length + extraPages.length > 8 || urls.length > 4) return blocked();
      const ctx = context(true);
      const snapshots = [
        ...itemIds.map(id => readResearchSource(ctx, "item", id)),
        ...pages.map(id => readResearchSource(ctx, "wiki", id)),
        ...extraPages.map(id => readResearchSource(ctx, "wiki", id, true)),
      ];
      const approved = urls.map(url => researchUrl(url, guard));
      if (new Set(snapshots.map(s => s.versionId)).size !== snapshots.length ||
          new Set(approved).size !== urls.length) return blocked();
      return { materials: snapshots.map(s => s.source), urls: approved, snapshots };
    } catch { return blocked(); }
  }

  function resolve(task: ResearchTask, actual?: VaultDestination) {
    try {
      const ctx = context(Boolean(actual));
      const current = getResearchTask(db, task) ?? blocked();
      if (current.principalId !== owner.principalId || current.scopeId !== owner.scopeId ||
          current.vaultBinding !== owner.vaultBinding || current.runtimeEpoch !== host.runtimeEpoch ||
          !researchCanRead(db, current) || !same(current.request, task.request)) return blocked();
      const { target, materials, urls, tools, question } = current.request;
      guard(question);
      if (actual) {
        const slot = host.config.modelSlots.find(s => s.slotName === target.slotName && (s.pool ?? "prod") === "prod");
        if (!slot?.outboundAuthorized || !sameDestination(slot, target) || !sameDestination(actual, target) ||
            !researchCanRun(db, current) || !["queued", "running", "paused"].includes(current.status) ||
            !scanMemoryText(question).clean || classifyVaultPrivacy(question) !== "normal") return blocked();
      }
      const all = researchSnapshots(db, current);
      const byVersion = new Map(all.map(s => [s.versionId, s]));
      const local = materials.map(raw => {
        const source = raw as ResearchSource;
        if (source.kind !== "item" && source.kind !== "wiki") return blocked();
        const saved = byVersion.get(source.versionId) ?? blocked();
        const live = readResearchSource(ctx, source.kind, source.id, source.supplementary, actual && target);
        if (!same(source, saved.source) || !same(live.source, saved.source) ||
            live.content !== saved.content || live.kind !== saved.kind || live.basis !== saved.basis ||
            live.restriction !== saved.restriction || !same(live.parents, saved.parents) ||
            live.coverage !== saved.coverage) return blocked();
        return saved;
      });
      const web = all.filter(s => s.source.kind === "web");
      if (local.length + web.length !== all.length || new Set(web.map(s => s.source.id)).size !== web.length ||
          urls.some(url => researchUrl(url, guard) !== url)) return blocked();
      for (const saved of web) {
        guard(saved.content);
        if (!tools.includes("web") || !urls.includes(saved.source.id) || saved.kind !== "web" ||
            saved.basis !== "archived_body" || saved.parents.length || saved.restriction !== "normal" ||
            !["extracted", "truncated"].includes(saved.coverage) ||
            !scanMemoryText(saved.content, { capacityChars: 64 * 1024 }).clean ||
            classifyVaultPrivacy(saved.content) !== "normal") return blocked();
      }
      // Supplementary pages are bound at creation, not considered consulted
      // until a successful locate is durably committed to this exact revision.
      const visible = new Set<number>();
      local.forEach((s, index) => { if (!s.source.supplementary) visible.add(index); });
      for (const step of researchSteps(db, current)) {
        if (step.kind !== "tool" || step.status !== "succeeded" || step.action !== "locate") continue;
        const result = step.result as { tool?: string; found?: boolean; index?: number } | null;
        if (result?.tool === "locate" && result.found === true && typeof result.index === "number" &&
            local[result.index]) visible.add(result.index);
      }
      return { current, local, web, visible };
    } catch { return blocked(); }
  }

  function check(task: ResearchTask, actual?: VaultDestination) {
    resolve(task, actual);
  }
  function modelInput(task: ResearchTask) {
    const { local, visible, current } = resolve(task, task.request.target);
    const materials = local.map((s, index) => ({
      index, kind: s.source.kind, supplementary: Boolean(s.source.supplementary), coverage: s.coverage,
      ...(visible.has(index) && s.coverage !== "truncated" && s.coverage !== "unknown" ? excerptOf(s) : {}),
    }));
    return { materials, webCount: current.request.urls.length };
  }
  async function execute(task: ResearchTask, action: ResearchAction, signal: AbortSignal) {
    const { current, local, web, visible } = resolve(task, task.request.target);
    const { target, tools, urls, deadlineAt } = current.request;
    function active() {
      signal.throwIfAborted();
      if (now() >= deadlineAt) throw new Error("research_deadline");
      const live = resolve(current, target).current;
      if (live.status !== "running") blocked();
    }
    active();
    if (!tools.includes(action.tool)) return blocked();
    let snapshot: ResearchSnapshot | undefined;
    let result: { tool: string; found: boolean; index?: number; [field: string]: unknown };
    switch (action.tool) {
      case "search":
        field(action.query, 1024);
        result = searchResearchText(local, visible, action.query);
        break;
      case "locate": {
        const { index, quote } = action;
        if (!Number.isSafeInteger(index) || !local[index]) return blocked();
        if (quote !== undefined) field(quote, 2048);
        result = locateResearchText(local[index], index, quote);
        break;
      }
      case "web": {
        const index = action.index;
        if (!Number.isSafeInteger(index) || !urls[index]) return blocked();
        const approved = urls[index];
        const seen = web.some(s => s.source.id === approved);
        if (!seen) snapshot = await readResearchPage(approved, {
          signal, guard, fixture: host.config.webFetchFixture, now, check: active,
        }) ?? undefined;
        result = snapshot && snapshot.coverage !== "truncated"
          ? { tool: "web", index, found: true, ...excerptOf(snapshot) }
          : { tool: "web", index, found: false, reason: seen ? "repeat" : snapshot ? "truncated" : "unavailable" };
        break;
      }
      default: return blocked();
    }
    active();
    const serialized = JSON.stringify(result);
    guard(serialized);
    if (!scanMemoryText(serialized, { capacityChars: 16 * 1024 }).clean) return blocked();
    return { result, snapshot };
  }
  // Time-dependent conclusions belong to the revision that produced them.
  // Use only the host's stored row returned by resolve(), never a caller's
  // projection or a timestamp in the source. Legacy reports without a
  // check time use their terminal write time, not the current wall clock.
  function assessmentTime(current: ResearchTask) {
    if (current.status !== "completed" && current.status !== "partial") return now();
    const saved = current.report as { claims?: { checkedAt?: unknown }[] } | null;
    if (!Array.isArray(saved?.claims)) return blocked();
    const stamp = saved.claims[0]?.checkedAt;
    if (saved.claims.some(c => !c || c.checkedAt !== stamp)) return blocked();
    const at = stamp === undefined ? current.updatedAt : stamp;
    if (typeof at !== "number" || !Number.isSafeInteger(at) ||
        at < current.createdAt || at > current.updatedAt) return blocked();
    return at;
  }
  function report(task: ResearchTask) {
    const { current, local, web, visible } = resolve(task);
    const checked = local.filter((_, index) => visible.has(index));
    const unchecked = local.filter((_, index) => !visible.has(index)).map(s => s.source.id);
    for (const url of current.request.urls) {
      const saved = web.find(s => s.source.id === url);
      if (saved) checked.push(saved);
      else unchecked.push(url);
    }
    const hits = researchSteps(db, current).flatMap(step => {
      if (step.kind !== "tool" || step.status !== "succeeded") return [];
      const result = step.result as { hits?: { excerpt: string }[]; excerpt?: string };
      return result.hits?.map(hit => hit.excerpt) ?? (result.excerpt ? [result.excerpt] : []);
    });
    return researchClaims(db, owner, checked, current.request.question, unchecked, assessmentTime(current), hits);
  }
  function locate(task: ResearchTask, claimId: string, index: number) {
    const { current, local, web } = resolve(task);
    const saved = current.report as ReturnType<typeof report> | null;
    if (!saved || !Array.isArray(saved.claims) || !Number.isSafeInteger(index) || index < 0) return blocked();
    const claim = saved.claims.find(c => c.claimId === claimId);
    const live = report(current).claims.find(c => c.claimId === claimId);
    const anchor = live?.anchors[index];
    if (!claim || !live || !anchor || claim.text !== live.text || !same(claim.anchors, live.anchors)) return blocked();
    const source = [...local, ...web].find(s => s.versionId === anchor.versionId) ?? blocked();
    const quote = readWikiAnchor(source, anchor);
    if (!quote || quote !== claim.quotes[index]) return blocked();
    return { quote, anchor };
  }
  return { prepare, check, modelInput, execute, report, locate };
}
