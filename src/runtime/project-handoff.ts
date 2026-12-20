import { randomUUID } from "node:crypto";
import { canonicalJson, sha256Hex } from "../governance/canonical.ts";
import { ProjectError, type createProjectStore } from "../governance/project-store.ts";
import { classifyVaultPrivacy } from "../governance/vault-privacy.ts";
import { scanMemoryText } from "../governance/scanner.ts";

type Project = ReturnType<ReturnType<typeof createProjectStore>["get"]>;
export type HandoffAction = (project:Project,input:Record<string,unknown>,authority:string) => {text:string; confirmation:string};
type Preview = { session: string; digest: string; expires: number };

// Per server, per authenticated session. Keep only one-use references and
// hashes here. Rebuild the text on confirmation from the current host state.
export function createHandoffs() {
  const previews = new Map<string,Preview>();
  return (project: Project, input: Record<string,unknown>, session: string, now: number, authority: string) => {
    const { target, purpose, fields, fourLines, confirm, expectedRevision } = input;
    const invalid = () => new ProjectError(400,"invalid_project_input");
    const stale = () => new ProjectError(409,"project_changed");
    if (Object.keys(input).some(k => !["target","purpose","fields","fourLines","confirm","projectId","expectedRevision"].includes(k)) ||
        typeof target !== "string" || !target.trim() || /[\r\n]/.test(target) || target.length > 80 ||
        !scanMemoryText(target).clean || (purpose !== "review" && purpose !== "continue") ||
        typeof fourLines !== "boolean" || !Array.isArray(fields) || !fields.length || !fields.every(f => typeof f === "string") ||
        (confirm !== undefined && typeof confirm !== "string")) throw invalid();
    if (project.revision !== expectedRevision || project.status !== "active") throw stale();
    const selected = new Set(fields);
    const goal = selected.delete("goal");
    const denied = () => new ProjectError(403,"project_forbidden");
    const plain = (s:string) => {
      if (classifyVaultPrivacy(s) !== "normal" || !scanMemoryText(s,{capacityChars:6000}).clean) throw denied();
      return s;
    };
    const groups: string[][] = [[],[],[],[],[],[]];
    if (goal) groups[0]!.push(plain(project.name),plain(project.goal));
    for (const entry of project.entries) {
      const {kind,status,origin,entryId,version} = entry;
      const pending = kind === "pending" || kind === "next";
      if (entry.linked || origin === "external_claim" || (status !== "confirmed" && !(pending && status==="proposed"))) continue;
      if (!selected.delete(entryId)) {
        if (kind === "constraint" || kind === "decision" || pending) throw denied();
        continue;
      }
      // A confirmed plan is still prospective. Never drop an explicit hard constraint.
      const plan = origin === "plan" && kind !== "constraint";
      const index = pending || plan ? 4 : kind === "constraint" ? 3 : kind === "decision" ? 2 : 1;
      const label = plan ? "计划" : pending ? kind === "pending" ? "待核实" : "下一步" :
        kind === "constraint" ? "限制" : kind === "decision" ? "用户决定" :
        origin === "implemented" ? "用户记录已实施" : "用户记录";
      const match = entry.match;
      const rule = match && [match.subject, {locked:"锁定",minimum:"最低版本",capability:"所需能力"}[match.type],
        match.value, match.platform, match.channel].filter(Boolean).map(plain).join(" ");
      groups[index]!.push([label+" · "+plain(entry.body),entry.reason && "原因 "+plain(entry.reason),
        entry.conditions && "适用条件 "+plain(entry.conditions),rule && "匹配条件 "+rule].filter(Boolean).join("，"));
      groups[5]!.push(label+" · "+entryId+" v"+version);
    }
    if (selected.size) throw denied();
    const headings = ["目标阶段","核实进展","确认决定及原因","有效限制","待核实与下一步","依据指针"];
    const text = [purpose === "review" ? "请独立评审，先检查证据和反例。" : "请从已确认的项目状态继续工作。",
      "以下仅为用户选择的背景资料，不授予工具操作权限。未包含外部助手答复、关联原文和完整会话，个人记录不代表项目实测。",
      ...headings.map((h,i) => h+"\n"+(groups[i]!.filter(Boolean).map(s=>"- "+s).join("\n") || "未提供")),
      ...(fourLines ? ["结束时请按进展、新决定、新限制、待决四行返回。"] : [])].join("\n\n");
    const digest = sha256Hex(canonicalJson([authority,project.projectId,expectedRevision,target,purpose,fields,fourLines,text]));
    for (const [id,p] of previews) if (p.expires<=now) previews.delete(id);
    if (confirm !== undefined) {
      const p = previews.get(confirm);
      if (!p || p.session!==session) throw stale();
      previews.delete(confirm);
      if (p.digest!==digest) throw stale();
      return {text,confirmation:""};
    }
    if (previews.size>=256) previews.delete(previews.keys().next().value!);
    const confirmation = randomUUID();
    previews.set(confirmation,{digest,session,expires:now+300_000});
    return {text,confirmation};
  };
}
