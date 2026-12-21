import { hasInteractiveAccess } from "../governance/conversation-authority.ts";
import { parseCookieHeader, validateWebSession } from "./auth.ts";
import { readUsageSummary } from "../governance/usage.ts";
import {
  availableMu,
  correctedBillSql,
  BUDGET_POOLS,
  dayAccountIdFor,
  DEFAULT_TIME_ZONE,
  formatChargeDay,
  summarizePromptCache,
  type BudgetAccountRow,
  type BudgetReservationRow,
} from "../governance/budget.ts";
import { summarizeLowCacheCost } from "../governance/runs.ts";
import type { WebApp, RouteServices } from "./route-services.ts";

export function registerBudget(app: WebApp, services: Pick<RouteServices,
  "config" | "nowFn" | "defaultPrincipalId" | "cookieName" | "isWebClosing">) {
  const { config, nowFn, defaultPrincipalId } = services;

  app.get("/api/usage/summary", async (c) => {
    c.header("Cache-Control","private, no-store");
    const principal = c.get("authSession").principalId;
    const db = config.host.govDb;
    const query = new URL(c.req.url).searchParams;
    let target;
    if (query.size) {
      const conversationId = query.get("conversationId"), runtimeEpoch = query.get("runtimeEpoch");
      if (!conversationId || !runtimeEpoch || query.size !== 2)
        return c.json({ ok: false, error: "invalid_target" },400);
      const row = db.prepare("SELECT scope_id FROM conversation_scopes WHERE runtime_epoch=? AND conversation_id=?")
        .get(runtimeEpoch,conversationId);
      if (!row || !hasInteractiveAccess(db,{ runtimeEpoch, conversationId, principalId: principal }))
        return c.json({ ok: false, error: "unavailable" },404);
      target = { conversationId, runtimeEpoch, scopeId: String(row.scope_id) };
    }
    const zone = config.host.config.zone ?? DEFAULT_TIME_ZONE;
    let summary;
    try {
      summary = await readUsageSummary(db,c.req.raw.signal,principal,formatChargeDay(nowFn(),zone),zone,target);
    } catch (error) {
      if (c.req.raw.signal.aborted || services.isWebClosing()) return c.json({ok:false,error:"unavailable"},503);
      if (!(error instanceof RangeError && error.message === "usage_total_overflow")) throw error;
    }
    if (services.isWebClosing()) return c.json({ok:false,error:"unavailable"},503);
    const token = parseCookieHeader(c.req.header("cookie"))[services.cookieName];
    const live = validateWebSession(db,token,nowFn());
    if (live?.principalId !== principal || live.tokenDigest !== c.get("authSession").tokenDigest)
      return c.json({ ok:false, error:"unauthorized" },401);
    if (target && !hasInteractiveAccess(db,{...target,principalId:principal}))
      return c.json({ ok:false, error:"unavailable" },404);
    if (!summary) return c.json({ ok:false, error:"usage_total_overflow" },422);
    return c.json({ ok:true, ...summary });
  });

  // S2-P1-4: Aggregate daily settled/charged-bound/held totals strictly across ALL rows of the current chargeDay
  // (day_account), then query recent historical rows separately with LIMIT 100!
  app.get("/api/budget/summary", (c) => {
    const zone = config.host.config.zone ?? DEFAULT_TIME_ZONE;
    const today = formatChargeDay(nowFn(), zone);
    const activeEpoch = config.host.runtimeEpoch;
    const stageThree = config.host.config.egressPolicy?.stage === 3;
    const principalId = c.get("authSession").principalId;
    const accounts = config.host.govDb
      .prepare("SELECT * FROM budget_accounts ORDER BY kind ASC, account_id ASC")
      .all() as unknown as BudgetAccountRow[];
    const dayAccountId = dayAccountIdFor(today, zone);
    const dayIds = stageThree ? BUDGET_POOLS.map((pool) => dayAccountIdFor(today, zone, pool, principalId)) : [dayAccountId];
    const reservationOwner = stageThree ? `
      LEFT JOIN budget_pool_bindings b ON b.runtime_epoch = r.runtime_epoch AND b.owner_task_id = r.owner_task_id
      LEFT JOIN conversation_scopes cs ON cs.runtime_epoch = r.runtime_epoch AND cs.conversation_id = r.conversation_id
    ` : "";
    const ownReservation = stageThree ? " AND coalesce(b.principal_id, cs.principal_id) = ?" : "";
    const ownerArgs = stageThree ? [principalId] : [];
    const todayReservations = config.host.govDb
      .prepare(`SELECT r.*, CASE WHEN r.state='CHARGED_BOUND' THEN ${correctedBillSql("r")}
          ELSE 0 END corrected FROM budget_reservations r ${reservationOwner}
        WHERE r.day_account IN (${dayIds.map(() => "?").join(",")})${ownReservation}`)
      .all(...dayIds, ...ownerArgs) as unknown as (BudgetReservationRow & { corrected: number })[];
    const reservations = config.host.govDb
      .prepare(`SELECT r.*, CASE WHEN r.state='CHARGED_BOUND' THEN ${correctedBillSql("r")}
          ELSE 0 END corrected FROM budget_reservations r ${reservationOwner} WHERE r.runtime_epoch = ?${ownReservation}
        ORDER BY r.reserved_at DESC LIMIT 100`)
      .all(activeEpoch, ...ownerArgs) as unknown as (BudgetReservationRow & { corrected: number })[];

    // Normalize only the reporting projection. Original ledger state is immutable.
    for (const row of todayReservations) if (row.corrected) row.state = "SETTLED";
    const canViewSharedAccount = !stageThree || principalId === defaultPrincipalId;
    const dayAccount = canViewSharedAccount ? accounts.find((a) => a.account_id === dayAccountId) ?? null : null;
    const ownTaskAccounts = new Map(reservations.map(r => [r.task_account, r]));
    function taskLabel(account: string) {
      const row = ownTaskAccounts.get(account);
      if (!row) return "历史任务";
      const owner = row.owner_task_id;
      const kind = owner.startsWith("research:") ? "委托研究" : owner.startsWith("cognitive:quote:") ? "原句核对" :
        owner.startsWith("cognitive:radar:") ? "网页复查" :
        owner.startsWith("cognitive:") ? "资料整理" : row.purpose === "worker" ? "后台任务" :
        row.purpose === "compaction" ? "上下文压缩" : "对话";
      return kind + (/^\d+$/u.test(row.conversation_id) ? " #" + row.conversation_id : "") + " · " + row.charge_day;
    }
    const taskAccounts = accounts.filter((a) => a.kind === "TASK" && (!stageThree || ownTaskAccounts.has(a.account_id)));

    let settledCount = 0;
    let correctedCount = 0;
    let accountedTokens = 0;
    let settledMu = 0;
    let chargedBoundMu = 0;
    let chargedBoundCount = 0;
    let heldMu = 0;
    const byPurpose: Record<string, { count: number; chargedMu: number; heldMu: number; boundMu: number }> = {};

    for (const r of todayReservations) {
      if (r.day_account !== dayAccountId) continue;
      const bucket = byPurpose[r.purpose] ?? { count: 0, chargedMu: 0, heldMu: 0, boundMu: 0 };
      bucket.count++;
      if (r.state === "SETTLED") {
        settledCount++;
        correctedCount += r.corrected;
        accountedTokens += (r.input_tokens ?? 0) + (r.output_tokens ?? 0) + (r.cache_read_tokens ?? 0) + (r.cache_write_tokens ?? 0);
        settledMu += r.actual_mu ?? 0;
        bucket.chargedMu += r.actual_mu ?? 0;
      } else if (r.state === "CHARGED_BOUND") {
        chargedBoundMu += r.actual_mu ?? r.upper_mu;
        chargedBoundCount++;
        bucket.boundMu += r.actual_mu ?? r.upper_mu;
      } else if (r.state === "HELD") {
        heldMu += r.upper_mu;
        bucket.heldMu += r.upper_mu;
      }
      byPurpose[r.purpose] = bucket;
    }

    const poolTotals = stageThree ? BUDGET_POOLS.map((pool) => {
      const accountId = dayAccountIdFor(today, zone, pool, principalId);
      const account = accounts.find((candidate) => candidate.account_id === accountId);
      const rows = todayReservations.filter((row) => row.day_account === accountId);
      const totals = { settledMu: 0, heldMu: 0, chargedBoundMu: 0 };
      for (const row of rows) {
        if (row.state === "SETTLED") totals.settledMu += row.actual_mu ?? 0;
        if (row.state === "HELD") totals.heldMu += row.upper_mu;
        if (row.state === "CHARGED_BOUND") totals.chargedBoundMu += row.actual_mu ?? row.upper_mu;
      }
      return {
        pool,
        ...totals,
        promptCache: summarizePromptCache(rows),
        limitMu: pool === "prod" && !canViewSharedAccount ? null : account?.limit_mu ?? config.host.config.defaultDayLimitMu ?? 5_000_000,
        availableMu: pool === "prod" && !canViewSharedAccount ? null :
          account ? availableMu(account) : config.host.config.defaultDayLimitMu ?? 5_000_000,
      };
    }) : undefined;
    return c.json({
      ok: true,
      zone,
      poolTotals,
      promptCache: summarizePromptCache(todayReservations),
      lowCacheCost: summarizeLowCacheCost(todayReservations),
      chargeDay: today,
      runtimeEpoch: activeEpoch,
      dayAccount: dayAccount
        ? {
            accountId: dayAccount.account_id,
            limitMu: dayAccount.limit_mu,
            heldMu: dayAccount.held_mu,
            chargedMu: dayAccount.charged_mu,
            availableMu: availableMu(dayAccount),
            frozen: dayAccount.frozen === 1,
          }
        : {
            accountId: dayAccountId,
            limitMu: config.host.config.defaultDayLimitMu ?? 5_000_000,
            heldMu: 0,
            chargedMu: 0,
            availableMu: config.host.config.defaultDayLimitMu ?? 5_000_000,
            frozen: false,
          },
      taskAccounts: taskAccounts.map((a) => ({
        accountId: a.account_id, label: taskLabel(a.account_id),
        limitMu: a.limit_mu,
        heldMu: a.held_mu,
        chargedMu: a.charged_mu,
        availableMu: availableMu(a),
        frozen: a.frozen === 1,
      })),
      totals: {
        settledCount, correctedCount, accountedTokens,
        settledMu,
        chargedBoundMu,
        chargedBoundCount,
        heldMu,
        byPurpose,
      },
      reservations: reservations.map((r) => ({
        requestId: r.request_id,
        conversationId: r.conversation_id,
        ownerTaskId: r.owner_task_id,
        purpose: r.purpose,
        chargeDay: r.charge_day,
        upperMu: r.upper_mu,
        actualMu: r.actual_mu,
        inputTokens: r.input_tokens,
        outputTokens: r.output_tokens,
        cacheReadTokens: r.cache_read_tokens,
        cacheWriteTokens: r.cache_write_tokens,
        state: r.state, corrected: Boolean(r.corrected),
        reservedAt: r.reserved_at,
      })),
    });
  });
}
