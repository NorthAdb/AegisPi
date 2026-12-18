export function hasBill(row: { state: string; corrected?: number | boolean }) {
  return row.state === "SETTLED" || (row.state === "CHARGED_BOUND" && Boolean(row.corrected));
}

export function billLabel(row: { state: string; corrected?: number | boolean }) {
  if (hasBill(row)) return row.corrected ? "已校正" : "已结算";
  if (row.state === "CHARGED_BOUND") return "保守占用";
  return row.state === "HELD" ? "临时预留" : row.state === "RELEASED" ? "已释放" : "待核对";
}
