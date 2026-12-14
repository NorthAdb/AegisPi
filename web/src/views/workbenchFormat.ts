import type { Tool } from "../client/research";

export const toolNames: Record<Tool, string> = { search: "限域检索", locate: "原文定位", web: "指定网页" };
export const localTime = (value: number) => new Date(value).toLocaleString("zh-CN", { hour12: false });
export const mu = (value: number) => value.toLocaleString("zh-CN");

// datetime-local expects wall time. Use the offset at the selected instant.
export function localInput(time: number | null) {
  if (time === null) return "";
  return new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
