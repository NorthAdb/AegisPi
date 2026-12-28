import { useEffect, useId, useState } from "react";
import { Accordion } from "@base-ui/react/accordion";
import { Button, CodeSnippet } from "@earendil-works/elanor-react";
import { AutoAwesomeIcon } from "@earendil-works/elanor-icons-react/auto-awesome";
import { BuildIcon } from "@earendil-works/elanor-icons-react/build";
import { ChevronRightIcon } from "@earendil-works/elanor-icons-react/chevron-right";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { ErrorIcon } from "@earendil-works/elanor-icons-react/error";
import { extractPlainMessageText, type ChatMessage, type ConversationSnapshot } from "../client/api";
import { Sheet, usePhoneLayout } from "./Sheet";

export const TOOL_LABELS: Record<string, string> = {
  ask_user_decision: "询问用户", routine_draft_propose: "编辑例程草稿", send_email: "准备邮件",
  run_worker: "委派子任务", memory_recall: "查找记忆", mail_read_latest: "读取邮件",
  github_read_file: "读取仓库文件", workspace_write_managed: "保存工作区文件",
  shell:"本机前台命令", read:"读取项目文件", write:"写入项目文件", edit:"精确编辑项目文件",
  managed_find:"查找受管文件", managed_read:"分段读取文件", managed_create:"另存受管文件", codemode:"运行 QuickJS 计算",
  workspace_read_file: "读取工作区文件", workspace_list_files: "列出工作区文件",
  mail_list_recent: "列出近期邮件", worker_run_sandbox_job: "运行沙箱作业", tool_search: "查找工具",
  web_fetch: "读取网页", web_search: "搜索网页",
};

export function toolActivityLabel(name: string, args?: unknown) {
  const path = args && typeof args === "object" && "path" in args ? args.path : undefined;
  if (typeof path === "string" && path.startsWith("vault:")) {
    if (name === "workspace_read_file") return "读取 Vault 文件";
    if (name === "workspace_list_files") return "列出 Vault 目录";
  }
  const custom = /^mcp_(custom-[a-z0-9-]+)__(.+)$/.exec(name);
  return custom ? `MCP · ${custom[1]} · ${custom[2]}` : TOOL_LABELS[name] ?? name;
}

type Step = {
  id: string;
  title: string;
  kind: "thinking" | "tool";
  status: "active" | "done" | "failed" | "unknown";
  input?: string;
  output?: string;
};

interface Turn {
  id: number;
  user?: ChatMessage;
  answers: ChatMessage[];
  steps: Step[];
  started?: number;
  ended?: number;
  live: boolean;
}

export function chatTurns(snapshot: ConversationSnapshot | null): Turn[] {
  if (!snapshot) return [];
  const turns: Turn[] = [];
  const makeTurn = (user?: ChatMessage): Turn => ({ id: turns.length, user, answers: [], steps: [], live: false });
  let turn = makeTurn();
  function recordTime(message: ChatMessage) {
    if (message.timestamp === undefined) return;
    turn.started ??= message.timestamp;
    turn.ended = Math.max(turn.ended ?? turn.started, message.timestamp + (message.durationMs ?? 0));
  }
  const calls = new Map<string, Step>();
  for (const [index, message] of snapshot.messages.entries()) {
    if (message.role === "user") {
      if (turn.user || turn.answers.length || turn.steps.length) turns.push(turn);
      calls.clear();
      turn = makeTurn(message);
    } else if (message.role === "assistant") {
      recordTime(message);
      if (Array.isArray(message.content)) {
        for (const [offset, block] of message.content.entries()) {
          if (block?.type === "thinking" && typeof block.thinking === "string" && block.thinking.trim()) {
            turn.steps.push({ id: `thought-${index}-${offset}`, title: "思考过程", kind: "thinking", status: "done", output: block.thinking });
          } else if (block?.type === "toolCall" && typeof block.id === "string" && typeof block.name === "string") {
            const step: Step = {
              id: block.id, title: toolActivityLabel(block.name, block.arguments), kind: "tool", status: "unknown",
              input: JSON.stringify(block.arguments ?? {}, null, 2),
            };
            calls.set(block.id, step);
            turn.steps.push(step);
          }
        }
      }
      turn.answers.push(message);
    } else if (message.role === "toolResult") {
      recordTime(message);
      const result = message.toolResult;
      const call = result && calls.get(result.callId);
      const output = typeof message.content === "string" ? message.content : Array.isArray(message.content)
        ? extractPlainMessageText(message.content.filter((part) => part?.type === "text")) : "";
      const status = result?.failed ? "failed" : "done";
      if (call) {
        call.output = status === "done" ? output : undefined;
        call.status = status;
        if (result?.name==="shell" && status==="done") {
          call.status="unknown";
          try {
            const {code,diagnostics,tap}=JSON.parse(output);
            if (Number.isInteger(code)) {
              call.title+=" · 退出码 "+code;
              call.status=code===0 && !tap?.failed ? "done" : "failed";
              call.output=["程序输出仅作诊断，请独立核对产物。",diagnostics?.stdout,
                diagnostics?.stderr && "stderr\n"+diagnostics.stderr,
                diagnostics?.truncated && "部分内容已截断",diagnostics?.omitted && "原文已省略",
                tap && JSON.stringify(tap)].filter(Boolean).join("\n");
            }
          } catch { call.output="没有可交付的命令结果，请先核对本机回执。"; }
        }
      } else if (result || output) {
        turn.steps.push({
          id: `tool-result-${index}`, title: result ? toolActivityLabel(result.name) : "工具结果",
          kind: "tool", status, output: status === "done" ? output : undefined,
        });
      }
    } else if (message.role === "system" && extractPlainMessageText(message.content).trim()) {
      turn.answers.push(message);
    }
  }
  // An interrupted turn may end long after its last visible tool or token.
  // Keep its original receipt duration when a new turn starts.
  for (const previous of turns) {
    const entry = previous.user?.entryId;
    const receipt = entry == null ? undefined : snapshot.runs?.find(item => item.firstEntryId === entry);
    if (receipt?.endedAt != null) {
      previous.started = receipt.startedAt;
      previous.ended = receipt.endedAt;
    }
  }
  const run = snapshot.runs?.[0];
  turn.live = Boolean(!snapshot.foreground?.compacting && (snapshot.foreground?.running || snapshot.livePartial));
  if (run && turn.user && run.startedAt >= (turn.user.timestamp ?? 0)) {
    turn.started = run.startedAt;
    turn.ended = run.endedAt ?? turn.ended;
  }
  if (snapshot.livePartial?.thinking) {
    turn.steps.push({ id: "live-thinking", title: "正在思考", kind: "thinking", status: "active", output: snapshot.livePartial.thinking });
  }
  for (const tool of snapshot.activeTools) {
    if (tool.status === "done") continue;
    const call = calls.get(tool.callId);
    if (call) call.status = "active";
    else turn.steps.push({
      id: tool.callId, title: toolActivityLabel(tool.name), kind: "tool", status: "active",
    });
  }
  if (turn.user || turn.answers.length || turn.steps.length || turn.live) turns.push(turn);
  return turns;
}

const statusLabels: Record<Step["status"], string> = { active: "进行中", done: "已完成", failed: "失败", unknown: "待核对" };
function StepIcon({ step }: { step?: Step }) {
  if (step?.status === "failed") return <ErrorIcon />;
  return step?.kind === "tool" ? <BuildIcon /> : <AutoAwesomeIcon />;
}

export function ActivityTicker({ turn, open, onOpen }: { turn: Turn; open: boolean; onOpen: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!turn.live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [turn.live]);
  const latest = turn.steps.at(-1);
  const end = turn.live ? now : turn.ended;
  const time = end !== undefined && turn.started !== undefined ? Math.max(0, end - turn.started) : undefined;
  const count = turn.steps.filter((step) => step.kind === "tool").length;
  const failed = turn.steps.filter((step) => step.status === "failed").length;
  const title = turn.live ? latest?.title ?? "正在生成" :
    count ? `运行 ${count} 项工具${failed ? ` · ${failed} 项失败` : ""}` : "思考过程";
  return (
    <button className="activity-ticker" type="button" data-activity-ticker aria-expanded={open} onClick={onOpen}>
      <span className="activity-icon" data-live={turn.live || undefined} aria-hidden="true"><StepIcon step={turn.live ? latest : failed ? turn.steps.find((step) => step.status === "failed") : latest} /></span>
      <span className="activity-label" key={title}>{title}</span>
      <span className="activity-meta">{turn.steps.length} 步 {time === undefined ? "" : `· ${(time / 1000).toFixed(1)} 秒`}</span>
      <ChevronRightIcon aria-hidden="true" />
    </button>
  );
}

function Timeline({ turn }: { turn: Turn }) {
  return (
    <Accordion.Root className="activity-timeline" data-activity-timeline multiple defaultValue={turn.steps.slice(-1).map((step) => step.id)}>
      {!turn.steps.length && <p>正在等待可显示的步骤。</p>}
      {turn.steps.map((step) => (
        <Accordion.Item key={step.id} value={step.id} className="timeline-step" data-step-status={step.status}>
          <Accordion.Header className="timeline-heading">
            <span className="timeline-icon" aria-hidden="true"><StepIcon step={step} /></span>
            <Accordion.Trigger className="timeline-trigger">
              <span>{step.title}</span><small>{statusLabels[step.status]}</small><ChevronRightIcon aria-hidden="true" />
            </Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Panel className="timeline-body">
            {step.input && <section><h4>输入 · Input</h4><CodeSnippet>{step.input}</CodeSnippet></section>}
            {step.kind === "thinking" && <div className="thought-text" data-thinking>{step.output}</div>}
            {step.kind === "tool" && step.output && <section><h4>输出 · Output</h4><CodeSnippet>{step.output}</CodeSnippet></section>}
            {step.status === "failed" && <p role="status">工具返回错误。请在轨迹检查器中核对运行状态。</p>}
            {step.kind === "tool" && !step.output && step.status === "unknown" && <p>暂无可核对的工具输出。</p>}
          </Accordion.Panel>
        </Accordion.Item>
      ))}
    </Accordion.Root>
  );
}

export function ActivityPanel({ turn, onClose, workerActivity }: {
  turn: Turn | undefined; onClose: () => void; workerActivity?: React.ReactNode;
}) {
  const phone = usePhoneLayout();
  const titleId = useId();
  if (phone) return <Sheet title="活动时间线" open={Boolean(turn)} onClose={onClose}>
    {workerActivity}
    {turn && <Timeline key={turn.id} turn={turn} />}
  </Sheet>;
  return <aside className="activity-side-panel" data-open={Boolean(turn) || undefined} aria-labelledby={titleId}
    inert={!turn} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
    <div className="activity-side-content">
      <header className="panel-heading">
        <h2 id={titleId}>活动时间线</h2>
        <Button hierarchy="tertiary" className="panel-close" aria-label="关闭活动时间线" onClick={onClose}><CloseIcon /></Button>
      </header>
      {workerActivity}
      {turn && <Timeline key={turn.id} turn={turn} />}
    </div>
  </aside>;
}

export function WorkerToolElapsed({ seconds }: { seconds: number }) {
  const [displayed, setDisplayed] = useState(seconds);
  useEffect(() => {
    const start = performance.now();
    setDisplayed((value) => Math.max(value, seconds));
    const timer = setInterval(() => {
      const elapsed = seconds + Math.floor((performance.now() - start) / 1000);
      setDisplayed((value) => Math.max(value, elapsed));
    }, 1000);
    return () => clearInterval(timer);
  }, [seconds]);
  return <>{displayed} 秒</>;
}
