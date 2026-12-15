import { useEffect, useRef, useState } from "react";
import { cognitiveApi } from "../client/api";

const reasons: Record<string, string> = {
  zero_width_chars: "不可见字符", bidi_controls: "双向文字控制符", unicode_tag_chars: "隐藏标签",
  ansi_escape_sequences: "终端控制指令", hidden_html_or_comment: "隐藏标记或注释",
  role_boundary_tags: "角色边界标记", override_imperatives: "要求覆盖原有指令", host_secret_paths: "敏感文件路径",
  exfil_commands: "疑似对外传输命令", oversized_encoded_block: "超长编码内容", gateway_rewrite_instructions: "尝试改写网络设置",
  approval_exemption_claims: "声称可以免审批", capacity_overflow: "内容可能截断",
  removed_inline_png: "已移除内嵌图片", removed_uv_installer: "已移除安装示例",
};
export const warningName = (key: string) => reasons[key] ?? "需要核对的内容";

export function ArchiveDrawer({ path, close }: { path: string; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("正在读取归档…");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    let active = true;
    void cognitiveApi.file(path).then(({data}) => {
      if (active) setText(data.ok ? data.file.content : "原文已不可用。");
    }).catch(() => { if (active) setText("未能读取原文，请重新打开。"); });
    return () => { active = false; dialog.close(); };
  }, [path]);
  const header = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/u.exec(text);
  return <dialog ref={ref} aria-label="归档原文" onCancel={close}
    className="ml-auto mr-0 h-dvh max-h-dvh w-full max-w-2xl bg-canvas text-ink p-5 backdrop:bg-black/40">
    <header className="sticky top-0 flex justify-between items-center bg-canvas py-2"><h2>归档原文</h2>
      <button className="btn-framed" onClick={close}>关闭</button></header>
    {header && <details className="text-xs text-muted"><summary>归档信息</summary><pre className="whitespace-pre-wrap break-all">{header[1]}</pre></details>}
    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-7">{text.slice(header?.[0].length ?? 0)}</pre>
  </dialog>;
}
