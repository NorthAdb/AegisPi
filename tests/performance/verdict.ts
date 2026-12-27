export const watchdogPairs = 60;
export const watchdogMedianLimitMs = 250;
export const watchdogLimitMs = 1000;
export const warmLimitMs = 60_000;

export function warmTargetMet(times: number[]) {
  return times.length === 5 && times.every(ms => ms > 0 && ms <= warmLimitMs);
}

const required = ["govOpenIncrement", "bareFork50History", "firstTokenUnderLoad", "sandboxWarmTwoPhase", "browserCore"];

export function performanceVerdict(verdicts: Record<string, { passed?: boolean; targetMet?: boolean }>) {
  const failed = required.filter(key => verdicts[key]?.passed === false);
  const incomplete = required.filter(key => typeof verdicts[key]?.passed !== "boolean");
  // ADR-0004 distinguishes the warm-start target from mandatory cleanup.
  const missedTargets = required.filter(key => verdicts[key]?.targetMet === false);
  const status = failed.length ? "FAIL" : incomplete.length ? "INCOMPLETE" :
    missedTargets.length ? "TARGET_MISSED" : "PASS";
  return { status, failed, incomplete, missedTargets };
}

export function performanceExitCode(status: ReturnType<typeof performanceVerdict>["status"]) {
  return { PASS: 0, FAIL: 1, INCOMPLETE: 2, TARGET_MISSED: 3 }[status];
}

// Both historical and current UIs include a unit. A missing metric must never become zero.
export function firstTokenMs(text: string): number | undefined {
  const match = /^(?:首 Token\s+)?(\d+(?:\.\d+)?)\s*ms$/u.exec(text.trim());
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}
