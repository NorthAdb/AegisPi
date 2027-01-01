import { DEFAULT_PERSONA_ID, getAgentPersona, saveAgentPersona } from "./persona.ts";
import type { DatabaseSync } from "node:sqlite";
import { computeChatContentDigest } from "./chat-commands.ts";
import { scanMemoryText } from "./scanner.ts";
import { classifyVaultPrivacy } from "./vault-privacy.ts";
import { analysisOnly,workspacePaused } from "./conversation-workspace.ts";
import { directoryPin,managedRecord } from "./managed-directory.ts";
import { hasInteractiveConversation } from "./conversation-authority.ts";
import { verifyProposalSourcesReadAuthorized } from "./policy.ts";
import type { Identity } from "./project-disclosure.ts";
import { ProjectError, type ProjectEntryInput, type createProjectStore } from "./project-store.ts";

export function learningNote(raw:string) {
  if (!raw || raw.length>100 || !scanMemoryText(raw).clean || classifyVaultPrivacy(raw)!=="normal" ||
      /没|尚未|并非|大概|也许|听说|他人|别人|同学|同事|朋友|客户|我想|打算|希望以后|推荐|假设|还是|是否|试试|仅限|临时|密码|密钥|口令|账号|病历|身份证|住址|电话|银行卡|决定|付款|转账|授权|删除|引用|例如|他说|暂时|仅本次|这次|今天|如果|可能|或许|好像|应该|考虑|不要|不确定|private|password|secret|token|\d{6}/i.test(raw)) return;
  const text=raw.trim().replace(/[。.]$/,"");
  if (/^(?:以后|今后)(?:我)?(?:希望)?\s*(?:Windows 命令优先用 PowerShell|用中文回答|优先用中文回答|回答尽量简洁|先给结论再解释|解释时多举例)$/.test(text))
    return {preference:text};
  const study=/^(?:我)?(?:已经|已)?(?:学完了?|完成了?)\s*([\p{L}\d +#.-]{1,32})[，,]\s*(?:下次|下一步)(?:学|看)?\s*([\p{L}\d +#.-]{1,32})$/u;
  const before=/^([\p{L}\d +#.-]{1,32}?)(?:已经|已)?学完了?[，,]\s*(?:下次|下一步)(?:学|看)?\s*([\p{L}\d +#.-]{1,32})$/u;
  const pair=study.exec(text) ?? before.exec(text);
  if (pair && pair[1]!.trim() && pair[2]!.trim()) return {progress:"已学完"+pair[1]!.trim(),next:pair[2]!.trim()};
  const correction=/^(?:纠正一下[，,]?)?(?:下一步|下次)(?:改为|改成|改学|换成)\s*([\p{L}\d +#.-]{1,32})$/u.exec(text);
  if (correction && correction[1]!.trim()) return {next:correction[1]!.trim()};
}

export type LearningCommit = {
  projectId?:string;revision:number;undo:boolean;
  automatic?:{chatKey:string;linkId:string;kind:"progress"|"preference"};
  persona?:boolean;
};

// Only high-confidence study topics can be written without an extra click.
// Unknown free text stays reviewable. Do not replace unrelated plans.
const ordinary = /^(?:(?:MySQL|SQL|Redis|Java|Python|Linux|Git|Node\.js|TypeScript|数据库|操作系统|计算机网络|算法|数据结构|英语|数学)\s*)?(?:锁|行锁|事务|索引|慢\s*SQL|查询优化|主从复制|缓存|进程|线程|内存管理|文件系统|调度|管道|链表|数组|排序|树|图|哈希表|队列|栈|语法|单词|阅读|听力|函数|微积分|概率|多线程|网络|基础|入门|TCP|HTTP|JVM|MVCC|MySQL|SQL|Redis|Java|Python|Linux|Git|TypeScript)$/i;
function topic(text:string) {return ordinary.test(text.replace(/^已学完/,"").trim())}

// Re-read the latest complete, unadorned admission at review and at commit.
// No inference from generated text, search results, attachment content or previews.
export function reviewLearning(db:DatabaseSync,id:Identity,store:ReturnType<typeof createProjectStore>,
  commandId:string, guard:(value:unknown)=>void, commit?:LearningCommit, personaOwner=false, now=Date.now()) {
  const {principalId,scopeId,runtimeEpoch,conversationId}=id;
  function stale():never {throw new ProjectError(409,"learning_changed")}
  if (!hasInteractiveConversation(db,id) || !verifyProposalSourcesReadAuthorized(db,id).ok) return stale();
  const record=db.prepare("SELECT * FROM chat_commands WHERE principal_id=? AND runtime_epoch=? AND conversation_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1")
    .get(principalId,runtimeEpoch,conversationId);
  if (record?.command_id!==commandId || record.status!=="ADMITTED" || typeof record.content_preview!=="string" ||
      record.content_digest!==computeChatContentDigest(record.content_preview)) return stale();
  const note=learningNote(record.content_preview);
  if (!note) return stale();
  guard(record.content_preview);
  const source=managedRecord(db,runtimeEpoch,conversationId);
  const restricted=analysisOnly(db,id) || workspacePaused(db,id) || !!(source && directoryPin(source).local);
  if (restricted) {
    if (commit) return stale();
    return {restricted};
  }
  const auto=commit?.automatic;
  if (commit && (typeof commit.undo!=="boolean" || !Number.isSafeInteger(commit.revision))) return stale();
  if (auto && (typeof auto!=="object" || typeof auto.chatKey!=="string" || typeof auto.linkId!=="string")) return stale();
  if (auto && (commit?.undo || record.chat_key!==auto.chatKey ||
      auto.kind!==(note.preference?"preference":"progress"))) return stale();
  const link=db.prepare("SELECT project_id,link_id FROM project_sources WHERE kind='conversation' AND source_id=? AND runtime_epoch=? AND entry_id IS NULL AND detached_at IS NULL AND linked_at<=?")
    .get(conversationId,runtimeEpoch,record.created_at!);
  if (auto) {
    const actual=db.prepare("SELECT link_id FROM project_sources WHERE kind='conversation' AND source_id=? AND runtime_epoch=? AND entry_id IS NULL AND detached_at IS NULL").all(conversationId,runtimeEpoch);
    if (actual.length>1 || (actual[0]?.link_id ?? "")!==auto.linkId || (link?.link_id ?? "")!==auto.linkId) return stale();
  }
  if (note.preference) {
    if (!personaOwner) return stale();
    const persona=getAgentPersona(db,principalId);
    const version=persona?.version ?? 0;
    const current=persona?.contentText ?? "";
    const row=db.prepare(`SELECT json_extract(details_json,'$.version') version,
       json_extract(details_json,'$.learning.undo') undone FROM audit_events
       WHERE entity_type='agent_persona' AND entity_id=? AND event_type='persona_updated'
       AND json_extract(details_json,'$.learning.commandId')=? AND json_extract(details_json,'$.principalId')=?
       ORDER BY rowid DESC LIMIT 1`).get(DEFAULT_PERSONA_ID,commandId,principalId);
    const lines=current?current.split("\n"):[];
    const saved=!!row && !row.undone;
    if (row && (row.version!==version || saved && lines.at(-1)!==note.preference)) return stale();
    const eligible=lines.every(line=>learningNote(line)?.preference===line);
    if (!commit) return {preference:note.preference,revision:version,saved,undone:!!row?.undone,eligible};
    if (commit.persona!==true || commit.revision!==version || commit.undo!==saved || row?.undone ||
        (!saved && lines.includes(note.preference)) || (auto && !eligible)) return stale();
    const contentText=(saved?lines.slice(0,-1):[...lines,note.preference]).join("\n");
    if (contentText.length>4000) return stale();
    guard(contentText);
    const result=saveAgentPersona(db,{principalId,contentText,expectedVersion:version,now,learning:{commandId,undo:saved}});
    return {preference:note.preference,revision:result.version,saved:!saved,undone:saved};
  }
  if (!link || commit?.persona) return stale();
  const project=store.get(id,String(link.project_id));
  if (project.vaultUnavailable || project.status!=="active") return stale();
  const {projectId,revision,name}=project;
  const receipt="study:"+commandId;
  const saved=db.prepare("SELECT revision FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=? AND receipt=?")
    .get(principalId,scopeId,projectId,receipt);
  const undone=db.prepare("SELECT revision FROM project_receipts WHERE principal_id=? AND scope_id=? AND project_id=? AND receipt=?")
    .get(principalId,scopeId,projectId,receipt+":undo");
  if (undone && !commit && undone.revision===revision) {
    guard(name);
    return {projectId,revision,name,undone:true,saved:false};
  }
  if (undone || (saved && saved.revision!==revision)) return stale();
  const rows:ProjectEntryInput[]=[];
  const changes=[];
  for (const kind of ["progress","next"] as const) {
    const body=note[kind];
    if (!body) continue;
    const matches=project.entries.filter(e=>e.kind===kind && e.status==="confirmed");
    const current=matches[0];
    if (matches.length>1 || current && (current.linked || current.match || current.reason || current.conditions ||
        current.origin==="external_claim" || current.origin==="implemented")) return stale();
    if (saved && (!current || current.body!==body || current.revision!==revision)) {
      if (current?.body===body) continue;
      return stale();
    }
    if (!saved && current?.body===body) continue;
    const previous=saved ? project.history.find(e=>e.entryId===current!.entryId && e.version===current!.version-1) : current;
    changes.push({kind,before:previous?.body,after:body});
    rows.push({kind,...(current ? {entryId:current.entryId,expectedVersion:current.version} : {}),
      status:saved && !previous ? "abandoned":"confirmed",body:saved && previous ? previous.body:body,
      origin:previous?.origin ?? (kind==="next"?"plan":"personal_judgment")});
  }
  if (!rows.length) return stale();
  guard([name,changes]);
  const eligible=changes.every(c=>topic(c.after) && (!c.before || topic(c.before))) &&
    (!note.progress || record.content_preview.includes("学完"));
  if (auto && !eligible) return stale();
  if (commit) {
    if (commit.projectId!==projectId || commit.revision!==revision || commit.undo!==!!saved) return stale();
    guard(rows);
    const result=store.save(id,{action:"entries",projectId,expectedRevision:revision,entries:rows,
      receipt:receipt+(saved?":undo":"")});
    return {revision:result.revision,projectId,name,changes,saved:!saved,undone:!!saved};
  }
  return {projectId,revision,name,changes,saved:!!saved,eligible};
}

// Read-only provenance. A later project revision invalidates undo, not the
// receipt tying an earlier change to an authenticated original chat command.
export function learningHistory(db:DatabaseSync,id:Identity,projectId:string,linkId:string,
  guard:(value:unknown)=>void,personaOwner:boolean) {
  const {runtimeEpoch,conversationId,principalId,scopeId}=id;
  if (!hasInteractiveConversation(db,id) || !verifyProposalSourcesReadAuthorized(db,id).ok ||
      analysisOnly(db,id) || workspacePaused(db,id)) return [];
  const source=managedRecord(db,runtimeEpoch,conversationId);
  if (source && directoryPin(source).local) return [];
  const commands=db.prepare(`SELECT c.command_id,c.content_preview,c.content_digest
    FROM chat_commands c JOIN project_sources p ON p.source_id=c.conversation_id AND p.runtime_epoch=c.runtime_epoch
    WHERE p.project_id=? AND p.link_id=? AND p.kind='conversation' AND p.entry_id IS NULL AND p.detached_at IS NULL
      AND p.linked_at<=c.created_at AND c.principal_id=? AND c.runtime_epoch=? AND c.conversation_id=?
      AND c.status='ADMITTED' ORDER BY c.created_at DESC,c.rowid DESC LIMIT 32`)
    .all(projectId,linkId,principalId,runtimeEpoch,conversationId);
  const project=db.prepare(`SELECT revision,receipt FROM project_receipts WHERE principal_id=? AND scope_id=?
      AND project_id=? AND receipt IN (?,?) ORDER BY revision`);
  const persona=db.prepare(`SELECT json_extract(details_json,'$.version') revision,
    json_extract(details_json,'$.learning.undo') undone FROM audit_events
    WHERE entity_type='agent_persona' AND entity_id=? AND event_type='persona_updated'
      AND json_extract(details_json,'$.learning.commandId')=? AND json_extract(details_json,'$.principalId')=?
      ORDER BY rowid`);
  const result=[];
  for (const row of commands) {
    const text=row.content_preview;
    if (typeof text!=="string" || row.content_digest!==computeChatContentDigest(text)) continue;
    const note=learningNote(text);
    if (!note || (note.preference && !personaOwner)) continue;
    const key="study:"+row.command_id;
    const receipts=note.preference ? persona.all(DEFAULT_PERSONA_ID,row.command_id!,principalId) :
      project.all(principalId,scopeId,projectId,key,key+":undo");
    if (!receipts.length) continue;
    try {guard(text)} catch {continue}
    const last=receipts.at(-1)!;
    result.push({text,preference:!!note.preference,revision:Number(receipts[0]!.revision),
      undone:!!last.undone || last.receipt===key+":undo"});
  }
  return result;
}
