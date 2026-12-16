import { SelectField } from "../components/SelectField";
import { Button, CopyButton, Modal, Section } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { useRef, useState } from "react";
import { api, workspaceDownloadUrl, type WorkspaceDisclosure, type WorkspaceFilePreview, type WorkspaceFilesResponse } from "../client/api";

export function WorkspaceFiles({ inventory, disclosure, openSettings, refresh, toast }: {
  inventory?: WorkspaceFilesResponse;
  disclosure?: WorkspaceDisclosure["files"];
  openSettings: () => void;
  refresh: () => Promise<void>;
  toast: (message: string) => void;
}) {
  const [uploadedPath, setUploadedPath] = useState<string>();
  const [preview, setPreview] = useState<WorkspaceFilePreview>();
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [rule, setRule] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [conflict, setConflict] = useState<{ path: string; confirmation: string; file: File }>();
  const input = useRef<HTMLInputElement>(null);
  const writePaths = inventory?.writePaths ?? [];
  const selected = writePaths.includes(rule) ? rule : writePaths[0];
  const open = async (relative: string) => {
    setLoadingPreview(true);
    try {
      const result = await api.previewWorkspaceFile(relative);
      if (result.status === 200) setPreview(result.data);
      else toast("无法预览此文件，请检查路径和读取授权。");
    } catch { toast("无法加载文件预览。"); }
    finally { setLoadingPreview(false); }
  };
  const upload = async (file: File, relative: string, confirmation?: string) => {
    setUploading(true);
    try {
      const result = await api.uploadWorkspaceFile(relative, file, confirmation);
      if (result.status === 409 && result.data.confirmation) {
        setConflict({ path: relative, file, confirmation: result.data.confirmation });
      } else if (result.data.ok) {
        setConflict(undefined);
        setUploadedPath(relative);
        toast("工作区文件已上传。");
        await refresh();
      } else {
        setConflict(undefined);
        toast(result.data.error === "workspace_upload_text_required" ? "只支持 UTF-8 文本或代码文件。" : "上传失败，请检查目标和写入授权。");
      }
    } catch { toast("无法上传文件。"); }
    finally { setUploading(false); }
  };
  const choose = (file: File | undefined) => {
    if (!file || !selected || uploading) return;
    if (file.size > 4 * 1024 * 1024) { toast("文件超过 4 MB。"); return; }
    setConflict(undefined);
    void upload(file, selected.endsWith("/") ? selected + file.name : selected);
  };
  return <Section.Root className="space-y-3" data-workspace-files>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-semibold">工作区文件</h2>
      <Button hierarchy="tertiary" className="workspace-touch rounded-lg" data-workspace-settings onClick={openSettings}>管理文件授权</Button>
    </div>
    <div className="rounded-xl border border-line divide-y divide-line text-xs">
      {inventory?.files.length ? inventory.files.map(({ relPath, sizeBytes }) => {
        const grant = disclosure?.find((entry) => entry.relPath === relPath);
        return <div className="workspace-file-row" key={relPath}>
          <div className="min-w-0">
            <div className="break-all font-semibold">{relPath}</div>
            <p className={grant?.granted ? "text-positive" : "text-muted"}>{Math.ceil(sizeBytes / 1024)} KB
              {grant ? grant.granted ? " · 已授权送模" : " · 待授权送模" : ""}</p>
          </div>
          <Button hierarchy="tertiary" className="workspace-touch" disabled={loadingPreview} data-workspace-preview={relPath}
            onClick={() => void open(relPath)}>预览</Button>
        </div>;
      }) : <p className="p-3 text-muted">暂无可列出的文件</p>}
    </div>
    {selected && <div className="workspace-drop-zone space-y-2" data-workspace-drop={dragging ? "active" : "ready"}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDragging(true);
      }} onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }} onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        choose(event.dataTransfer.files[0]);
      }}>
      <label className="block text-xs">上传位置
        <SelectField aria-label="上传位置" value={selected} onChange={(event) => { setRule(event.target.value); setConflict(undefined); }}
          className="workspace-touch mt-1 block w-full rounded-lg border border-line bg-canvas px-2" disabled={uploading}>
          {writePaths.map((option) => <option key={option}>{option}</option>)}
        </SelectField>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input type="file" hidden ref={input} onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ""; }} />
        <Button type="button" hierarchy="tertiary" className="workspace-touch" disabled={uploading} onClick={() => input.current?.click()}>
          {uploading ? "上传中…" : "选择文件"}
        </Button>
        <span className="text-xs text-muted">{dragging ? "松开以上传文件" : "或拖放 UTF-8 文本文件，最多 4 MB"}</span>
      </div>
      {uploadedPath && <p role="status" className="break-all text-xs text-positive">已保存到工作区：{uploadedPath}</p>}
      {conflict && <div className="space-y-2 rounded-lg border border-line bg-caution-surface p-3 text-xs" role="alert" data-workspace-conflict>
        <p className="break-all text-ink">文件 {conflict.path} 已存在。要用本次上传覆盖它吗？</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" hierarchy="secondary" className="workspace-touch btn-framed" onClick={() => setConflict(undefined)} disabled={uploading}>取消</Button>
          <Button type="button" hierarchy="primary" className="workspace-touch" data-workspace-overwrite disabled={uploading}
            onClick={() => void upload(conflict.file, conflict.path, conflict.confirmation)}>确认覆盖</Button>
        </div>
      </div>}
    </div>}
    {preview && <Modal.Root open onOpenChange={(open) => { if (!open) setPreview(undefined); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="workspace-file-dialog" data-workspace-preview-dialog>
            <header className="panel-heading">
              <Modal.Title className="break-all">{preview.relPath}</Modal.Title>
              <Modal.Close className="panel-close workspace-touch" aria-label="关闭预览"><CloseIcon /></Modal.Close>
            </header>
            <div className="workspace-file-toolbar">
              {preview.content !== null && <CopyButton value={preview.content} aria-label="复制预览文本" className="workspace-touch" />}
              <a className="workspace-touch workspace-download" href={workspaceDownloadUrl(preview.relPath)} download>下载</a>
              {preview.truncated && !preview.isBinary && <span className="text-xs text-muted">只预览前 128 KB</span>}
            </div>
            <div className="workspace-file-body">
              {preview.isBinary ? <p className="text-xs text-muted">二进制文件 · {Math.ceil(preview.sizeBytes / 1024)} KB</p>
                : <pre className="workspace-plain-text">{preview.content}</pre>}
            </div>
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>}
  </Section.Root>;
}
