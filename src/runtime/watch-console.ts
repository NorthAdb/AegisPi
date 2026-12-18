import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import type { CognitiveOwner } from "../governance/cognitive-store.ts";
import { createWatchStore, type Watch } from "../governance/watch.ts";
import { vaultPolicyRevision } from "../governance/vault-ledger.ts";
import { checkLiteralWebAddress, validateWebAddress } from "../capabilities/web/http.ts";
import { createWatchEvidence } from "./watch-evidence.ts";
import { idOf, inputOf, liveRouter, numberOf, optionsOf, originOf, router, urlOf, watchError } from "./watch-input.ts";
import type { WatchServices } from "./watch-runtime.ts";
import { createWatchViews, decisionView } from "./watch-views.ts";

type Actions = { recover: () => void; execute: (w: Watch, id: string) => Promise<void>; abort: (w: Watch) => void };
export function createWatchService(options: WatchServices, owner: CognitiveOwner, actions: Actions) {
  const { guard, ensure, emit } = options;
  const host = options.host();
  const db = host.govDb;
  const now = () => host.config.now?.() ?? Date.now();
  const repo = createWatchStore(db);
  const evidence = createWatchEvidence(host, owner, guard);
  const views = createWatchViews(host, owner, guard);
  const disabled = (): never => watchError("blocked");
  function resolve(origin: ReturnType<typeof originOf>) {
    try { return evidence.resolve(origin); } catch { return watchError("not_found"); }
  }
  async function create(raw: unknown) {
    const r = inputOf(raw, ["receipt", "origin", "url", "rule", "intervalMinutes"], ["reviewAt", "quoteTarget"]);
    const receipt = idOf(r.receipt);
    const intentHash = sha256Hex(canonicalJson(r));
    const prior = repo.receipt(owner, receipt);
    if (prior) {
      views.byId(prior.watchId);
      if (prior.intentHash !== intentHash) return watchError("receipt_conflict");
      return views.detail(prior.watchId);
    }
    const origin = originOf(r.origin);
    const url = urlOf(r.url, guard);
    const decision = resolve(origin);
    const config = optionsOf(r, now(), guard);
    if (config.rule.documentSubject && origin.kind !== "research" || !evidence.accepts(decision, config.rule)) return disabled();
    const revision = vaultPolicyRevision(db, owner);
    function target() {
      if (r.quoteTarget == null) return null;
      const v = router(host);
      if (!v || canonicalJson(v.view) !== canonicalJson(r.quoteTarget)) return disabled();
      options.permission(owner).check(v.target);
      return v;
    }
    target();
    // Confirm the exact source, not an origin or prefix. The GET later
    // repeats DNS pinning and all authority checks; creation fetches no body.
    try { await validateWebAddress(new URL(url), false, host.config.webFetchFixture); }
    catch { return watchError("invalid"); }
    ensure(owner);
    const originSnapshot = resolve(origin);
    if (originSnapshot.fingerprint !== decision.fingerprint || !evidence.accepts(originSnapshot, config.rule) ||
        vaultPolicyRevision(db, owner) !== revision) return disabled();
    const pin = target();
    const watch = repo.create({ ...owner, ...optionsOf(r, now(), guard), runtimeEpoch: host.runtimeEpoch,
      intentHash, receipt, origin, originSnapshot, url, quoteTarget: pin?.target ?? null, quoteReserveMu: pin?.bound ?? null });
    emit(owner);
    return views.detail(watch.watchId);
  }
  return async (operation: string, raw: unknown) => {
    ensure(owner);
    actions.recover();
    switch (operation) {
      case "options":
        inputOf(raw, []);
        return { ok: true, target: router(host)?.view ?? null, now: now() };
      case "choices": {
        const id = idOf(inputOf(raw, ["proposalId"]).proposalId);
        try {
          return { ok: true, choices: evidence.choices(id).map(({ origin, decision }) =>
            ({ origin, decision: decisionView(decision) })) };
        } catch { return watchError("not_found"); }
      }
      case "preview": {
        const input = inputOf(raw, ["origin"], ["url"]);
        const origin = originOf(input.origin);
        if (input.url !== undefined) {
          const url = new URL(urlOf(input.url, guard));
          try { await checkLiteralWebAddress(url, host.config.webFetchFixture); }
          catch { return watchError("address_blocked"); }
          ensure(owner);
        }
        return { ok: true, decision: decisionView(resolve(origin)) };
      }
      case "create": return create(raw);
      case "receipt": {
        const receipt = idOf(inputOf(raw, ["receipt"]).receipt);
        const prior = repo.receipt(owner, receipt) ?? watchError("not_found");
        return views.detail(prior.watchId);
      }
      case "list": {
        const r = inputOf(raw, [], ["limit", "after"]);
        return views.list(numberOf(r.limit ?? 20, 1, 50), r.after == null ? undefined : idOf(r.after));
      }
      case "detail": {
        const r = inputOf(raw, ["watchId"], ["before"]);
        return views.detail(idOf(r.watchId), r.before == null ? undefined : numberOf(r.before));
      }
      case "locate": {
        const r = inputOf(raw, ["watchId", "checkId"]);
        return views.locate(idOf(r.watchId), idOf(r.checkId));
      }
      case "check": case "revise": case "cancel": {
        const fields = operation === "check" ? ["checkId"] : operation === "revise" ? ["rule", "intervalMinutes", "reviewAt"] : [];
        const r = inputOf(raw, ["watchId", "ruleVersion", ...fields]);
        const { w, basis } = views.byId(idOf(r.watchId));
        if (numberOf(r.ruleVersion) !== w.ruleVersion) return watchError("stale");
        if (operation === "check") {
          const checkId = idOf(r.checkId);
          await actions.execute(w, checkId);
          ensure(owner);
          return views.detail(w.watchId, undefined, checkId);
        }
        if (operation === "cancel") {
          repo.cancel(w, now());
          actions.abort(w);
        } else {
          const next = optionsOf(r, now(), guard);
          if (next.rule.documentSubject && w.origin.kind !== "research" || !evidence.accepts(basis, next.rule) || !liveRouter(host, w)) return disabled();
          if (repo.revise(w, next).ruleVersion !== w.ruleVersion) actions.abort(w);
        }
        emit(owner);
        return views.detail(w.watchId);
      }
      default: return watchError("invalid");
    }
  };
}
