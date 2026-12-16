const required = ["govOpenIncrement", "bareFork50History", "firstTokenUnderLoad", "sandboxWarmTwoPhase", "browserCore"];

export function performanceVerdict(verdicts: Record<string, { passed?: boolean }>) {
  const failed = required.filter(key => verdicts[key]?.passed === false);
  const incomplete = required.filter(key => typeof verdicts[key]?.passed !== "boolean");
  const status = failed.length ? "FAIL" : incomplete.length ? "INCOMPLETE" : "PASS";
  return { status, failed, incomplete };
}

// Both historical and current UIs include a unit. A missing metric must never become zero.
export function firstTokenMs(text: string): number | undefined {
  const match = /^(?:首 Token\s+)?(\d+(?:\.\d+)?)\s*ms$/u.exec(text.trim());
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : undefined;
}
