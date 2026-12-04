import { Button, Modal } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { FolderIcon } from "@earendil-works/elanor-icons-react";
import { Fragment, useEffect, useState } from "react";
import { api, type WorkspaceDirectories } from "../client/api";

function breadcrumbs(directory: string) {
  const separator = directory.includes("\\") ? "\\" : "/";
  const [root, ...names] = directory.split(separator);
  let prefix = (root ?? "") + separator;
  const parts = [{ name: prefix, path: prefix }];
  for (const name of names.filter(Boolean)) {
    prefix += (prefix.endsWith(separator) ? "" : separator) + name;
    parts.push({ name, path: prefix });
  }
  return parts;
}

export function WorkspaceDirectoryPicker({ initialPath, onClose, onPick }: {
  initialPath?: string; onClose: () => void; onPick: (path: string) => void;
}) {
  const [location, setLocation] = useState(initialPath);
  const [listing, setListing] = useState<WorkspaceDirectories>();
  const [loading, setLoading] = useState(true);
  const [issue, setIssue] = useState("");
  const [query, setQuery] = useState("");
  const entries = listing?.entries.filter((entry) => entry.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) ?? [];
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setQuery("");
    setIssue("");
    void api.browseWorkspaceDirectories(location).then(({ status, data }) => {
      if (!alive) return;
      if (status === 200) setListing(data);
      else setIssue("无法访问此目录。");
    }).catch(() => { if (alive) setIssue("无法加载目录。"); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [location]);
  return <Modal.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
    <Modal.Portal>
      <Modal.Backdrop className="sheet-backdrop workspace-directory-backdrop" />
      <Modal.Viewport className="settings-viewport workspace-directory-viewport">
        <Modal.Popup className="workspace-file-dialog" data-workspace-directory-dialog>
          <header className="panel-heading">
            <Modal.Title>选择工作区目录</Modal.Title>
            <Modal.Close className="panel-close workspace-touch" aria-label="关闭目录浏览"><CloseIcon /></Modal.Close>
          </header>
          <div className="workspace-file-body">
            <nav className="workspace-directory-breadcrumbs" aria-label="目录路径">
              <Button type="button" hierarchy="tertiary" className="workspace-touch" onClick={() => setLocation(undefined)}>快捷位置</Button>
              {listing?.path && breadcrumbs(listing.path).map((part) => (
                <Fragment key={part.path}>
                  <span className="workspace-directory-sep" aria-hidden="true">/</span>
                  <Button type="button" hierarchy="tertiary" className="workspace-touch break-all"
                    onClick={() => setLocation(part.path)}>{part.name}</Button>
                </Fragment>
              ))}
            </nav>
            {loading && <p role="status" className="text-xs text-muted">正在读取目录…</p>}
            {issue && <p role="alert" className="text-xs text-critical">{issue}</p>}
            <label className="block text-xs">筛选目录
              <input type="search" className="workspace-touch block w-full rounded-md border border-line bg-canvas px-2"
                value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            <div className="workspace-directory-list">
              {entries.map((entry) => <Button type="button" hierarchy="tertiary" className="workspace-touch workspace-directory-item break-all"
                key={entry.path} data-workspace-directory={entry.path} onClick={() => setLocation(entry.path)}
                disabled={loading}><FolderIcon /><span>{entry.label}</span></Button>)}
              {!loading && !entries.length && <p className="p-3 text-xs text-muted">没有匹配的子目录</p>}
            </div>
            {listing?.truncated && <p className="text-xs text-muted">已显示最多 200 个子目录，可在设置中粘贴完整路径。</p>}
            {listing?.path && <div className="flex flex-wrap justify-between gap-2">
              <Button type="button" hierarchy="tertiary" className="workspace-touch"
                onClick={() => setLocation(listing.parent ?? undefined)}>上一级</Button>
              <Button type="button" hierarchy="primary" className="workspace-touch" data-workspace-directory-confirm
                disabled={loading || Boolean(issue)} onClick={() => onPick(listing.path!)}>选择当前目录</Button>
            </div>}
          </div>
        </Modal.Popup>
      </Modal.Viewport>
    </Modal.Portal>
  </Modal.Root>;
}
