import { Button, Input, Modal } from "@earendil-works/elanor-react";
import { useState } from "react";
import type { ConversationItem } from "../client/api";

export function ConversationDialog({ item, action, onClose, onSave }: {
  item: ConversationItem;
  action: "rename" | "delete";
  onClose: () => void;
  onSave: (title?: string) => Promise<string | undefined>;
}) {
  const [title, setTitle] = useState(item.title ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const renaming = action === "rename";
  const trimmed = title.trim();
  return (
    <Modal.Root open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="conversation-dialog" data-conversation-dialog={action}>
            <Modal.Title>{renaming ? "重命名会话" : "删除会话"}</Modal.Title>
            <form onSubmit={(event) => {
              event.preventDefault();
              setBusy(true);
              setError("");
              void onSave(renaming ? trimmed : undefined).then((issue) => {
                if (issue) setError(issue);
                else onClose();
              }).catch(() => setError("本机连接中断，请重试。")).finally(() => setBusy(false));
            }}>
              {renaming ? <label>会话标题
                <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160}
                  autoFocus aria-label="会话标题" required />
              </label> : (
                <Modal.Description>从会话列表和搜索中删除「{item.title || `会话 #${item.conversationId}`}」，并保留治理审计记录。</Modal.Description>
              )}
              {error && <p role="alert">{error}</p>}
              <div className="conversation-dialog-actions">
                <Button hierarchy="tertiary" type="button" onClick={onClose} disabled={busy}>取消</Button>
                <Button hierarchy="primary" type="submit" data-action="confirm-conversation"
                  className={renaming ? undefined : "btn-danger-solid"}
                  disabled={busy || (renaming && (!trimmed || Array.from(trimmed).length > 80))}>
                  {busy ? "处理中…" : renaming ? "保存标题" : "确认删除"}
                </Button>
              </div>
            </form>
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>
  );
}
