import { SelectField } from "../components/SelectField";
import { Button, Modal } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { useEffect, useState } from "react";
import { api, type WorkspaceDisclosure, type WorkspaceFilesResponse } from "../client/api";

function defaultMarkdownFilename(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `reply-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.md`;
}

export function WorkspaceReferenceModal({ onClose, onSelect, onOpenSettings, selected = [] }: {
  selected?: string[];
  onClose: () => void;
  onSelect: (relPath: string) => void;
  onOpenSettings?: (reference?: string) => void;
}) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) { event.stopPropagation(); onClose(); }
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [onClose]);
  const [disclosure, setDisclosure] = useState<WorkspaceDisclosure>();
  const [inventory, setInventory] = useState<WorkspaceFilesResponse>();
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState("");
  useEffect(() => {
    let alive = true;
    void Promise.all([api.getWorkspaceFiles(), api.getWorkspaceDisclosure()]).then(([{ status, data }, grants]) => {
      if (alive && grants.status === 200) setDisclosure(grants.data);
      if (!alive) return;
      if (status === 200) setInventory(data);
      else setIssue("未绑定工作区或当前账号无工作区文件权限。");
    }).catch(() => { if (alive) setIssue("无法加载工作区文件列表。"); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);
  return (
    <Modal.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="workspace-file-dialog" data-workspace-reference-dialog>
            <header className="panel-heading">
              <Modal.Title>引用工作区文件 · 已选 {selected.length} 项</Modal.Title>
              <Modal.Close className="panel-close workspace-touch" aria-label="关闭文件引用"><CloseIcon /></Modal.Close>
            </header>
            <div className="workspace-file-body">
              {loading && <p role="status" className="text-xs text-muted">正在读取工作区文件…</p>}
              {issue && <p role="alert" className="text-xs text-critical">{issue}</p>}
              {!loading && issue && onOpenSettings && <Button type="button" hierarchy="tertiary" className="btn-framed"
                onClick={() => { onClose(); onOpenSettings(); }}>前往工作区设置</Button>}
              {!loading && (() => {
                const legacyFiles = inventory?.files ?? [];
                const vaultFiles = disclosure?.files.filter((entry) => entry.relPath.startsWith("vault:") && entry.granted) ?? [];
                return (
                <div className="workspace-directory-list">
                  {legacyFiles.map((file) => {
                    const shared = disclosure?.files.some((entry) => entry.relPath === file.relPath && entry.granted);
                    return (
                    <Button key={file.relPath} type="button" hierarchy="tertiary"
                      className="workspace-touch workspace-directory-item gap-2"
                      aria-pressed={selected.includes(file.relPath)} data-workspace-ref-item={file.relPath}
                      disabled={!shared && !onOpenSettings}
                      onClick={() => {
                        if (shared) onSelect(file.relPath);
                        else { onClose(); onOpenSettings?.(file.relPath); }
                      }}>
                      <span title={file.relPath} className="min-w-0 flex-1 truncate text-left">{selected.includes(file.relPath) ? "✓ " : ""}{file.relPath.length > 26 ? "…" + file.relPath.slice(-16) : file.relPath}</span>
                      <small className="ml-auto shrink-0 text-muted">{shared ? "已授权可发送" : "仅本机可读 · 需授权"}</small>
                    </Button>
                  ); })}
                  {vaultFiles.map((file) =>
                    <Button key={file.relPath} type="button" hierarchy="tertiary"
                      className="workspace-touch workspace-directory-item gap-2" aria-pressed={selected.includes(file.relPath)} data-workspace-ref-item={file.relPath}
                      onClick={() => onSelect(file.relPath)}>
                      <span title={file.relPath} className="min-w-0 flex-1 truncate text-left">{selected.includes(file.relPath) ? "✓ " : ""}{file.relPath.length > 26 ? "…" + file.relPath.slice(-16) : file.relPath}</span>
                      <small className="ml-auto shrink-0 text-muted">Vault · 已授权可发送</small>
                    </Button>)}
                  {!legacyFiles.length && !vaultFiles.length && !issue && <p className="p-3 text-xs text-muted">暂无可引用的工作区文件。
                    {onOpenSettings && <Button type="button" hierarchy="tertiary" className="btn-framed"
                      onClick={() => { onClose(); onOpenSettings(); }}>前往工作区设置</Button>}
                  </p>}
                </div>
                );
              })()}
            </div>
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}

export function SaveAnswerToWorkspaceModal({ content, onClose, onSaved, onOpenSettings }: {
  content: string;
  onClose: () => void;
  onSaved: (relPath: string) => void;
  onOpenSettings?: () => void;
}) {
  const [writePaths, setWritePaths] = useState<string[]>([]);
  const [prefix, setPrefix] = useState("");
  const [filename, setFilename] = useState(defaultMarkdownFilename);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [issue, setIssue] = useState("");
  const [conflict, setConflict] = useState<{ path: string; confirmation: string }>();

  useEffect(() => {
    let alive = true;
    void api.getWorkspaceFiles().then(({ status, data }) => {
      if (!alive) return;
      if (status === 200) {
        const writable = data.writePaths ?? [];
        setWritePaths(writable);
        setPrefix(writable[0] ?? "");
        if (!writable.length) setIssue("当前未配置可写工作区路径，请先在「工作区设置」配置写入白名单。");
      } else {
        setIssue("未绑定工作区或当前账号无写入权限。");
      }
    }).catch(() => { if (alive) setIssue("无法读取工作区写入白名单。"); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const targetRelPath = () => {
    const clean = filename.trim().replace(/^[/\\]+/, "");
    if (!prefix) return "";
    return prefix.endsWith("/") ? prefix + clean : prefix;
  };

  const submit = async (confirmation?: string) => {
    const relPath = targetRelPath();
    if (!relPath || !/\.(?:md|txt)$/i.test(relPath)) {
      setIssue("请填写以 .md 或 .txt 结尾的文件名。");
      return;
    }
    setSaving(true);
    setIssue("");
    try {
      const file = new File([content], relPath.split("/").pop() || "reply.md", { type: "text/markdown" });
      const result = await api.uploadWorkspaceFile(relPath, file, confirmation);
      if (result.status === 409 && result.data.confirmation) {
        setConflict({ path: relPath, confirmation: result.data.confirmation });
      } else if (result.data.ok) {
        setConflict(undefined);
        onSaved(relPath);
      } else {
        setConflict(undefined);
        setIssue("保存失败，请检查文件名与工作区写入白名单。");
      }
    } catch {
      setIssue("本机连接中断，未能保存到工作区。");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal.Root open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="conversation-dialog" data-save-workspace-dialog>
            <header className="panel-heading -mx-[18px] -mt-[18px] mb-3">
              <Modal.Title>保存回复到工作区</Modal.Title>
              <Modal.Close className="panel-close workspace-touch" aria-label="关闭保存对话框"><CloseIcon /></Modal.Close>
            </header>
            {loading && <p role="status" className="text-xs text-muted">正在读取工作区写入路径…</p>}
            {issue && <p role="alert" className="text-xs text-critical">{issue}</p>}
            {!loading && !writePaths.length && onOpenSettings && <Button type="button" hierarchy="tertiary" className="btn-framed"
              onClick={() => { onClose(); onOpenSettings(); }}>前往工作区设置</Button>}
            {!loading && writePaths.length > 0 && (
              <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
                <label>写入位置
                  <SelectField aria-label="写入位置" value={prefix} disabled={saving}
                    className="workspace-touch rounded-lg border border-line bg-canvas px-2 text-xs text-ink"
                    onChange={(event) => { setPrefix(event.target.value); setConflict(undefined); }}>
                    {writePaths.map((option) => <option key={option} value={option}>{option}</option>)}
                  </SelectField>
                </label>
                {prefix.endsWith("/") && (
                  <label>文件名（.md / .txt）
                    <input type="text" required maxLength={120} value={filename} disabled={saving}
                      aria-label="保存文件名"
                      className="rounded-lg border border-line bg-canvas px-2.5 py-2 text-xs text-ink"
                      onChange={(event) => { setFilename(event.target.value); setConflict(undefined); }} />
                  </label>
                )}
                {conflict && (
                  <div className="space-y-2 rounded-lg border border-line bg-caution-surface p-3 text-xs" role="alert">
                    <p className="break-all text-ink">文件 {conflict.path} 已存在，是否覆盖？</p>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" hierarchy="secondary" className="workspace-touch btn-framed" disabled={saving}
                        onClick={() => setConflict(undefined)}>取消</Button>
                      <Button type="button" hierarchy="primary" className="workspace-touch" data-action="confirm-save-workspace-overwrite"
                        disabled={saving} onClick={() => void submit(conflict.confirmation)}>确认覆盖</Button>
                    </div>
                  </div>
                )}
                <div className="conversation-dialog-actions">
                  <Button type="button" hierarchy="tertiary" disabled={saving} onClick={onClose}>取消</Button>
                  <Button type="submit" hierarchy="primary" data-action="confirm-save-workspace" disabled={saving}>
                    {saving ? "保存中…" : "保存到工作区"}
                  </Button>
                </div>
              </form>
            )}
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}
