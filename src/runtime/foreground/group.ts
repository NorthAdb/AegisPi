import { readFileSync, readdirSync } from "node:fs";

export function identity(pid: number) {
  try {
    const stat = readFileSync("/proc/" + pid + "/stat", "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return { state: fields[0], parent: Number(fields[1]), group: Number(fields[2]),
      session: Number(fields[3]), start: fields[19] };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

export function groupEmpty(pid: number) {
  return !readdirSync("/proc").some(name => {
    if (!/^\d+$/.test(name)) return false;
    const entry = identity(Number(name));
    return entry?.group === pid && entry.session === pid && entry.state !== "Z";
  });
}
