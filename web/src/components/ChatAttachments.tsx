import { Button, Modal } from "@earendil-works/elanor-react";
import { CloseIcon } from "@earendil-works/elanor-icons-react/close";
import { useState } from "react";
import { chatAttachmentUrl, type ChatAttachment } from "../client/api";

const imageTypes = ["image/png", "image/jpeg", "image/webp"];

export async function normalizeChatAttachment(file: File): Promise<File> {
  if (!imageTypes.includes(file.type)) return file;
  if (file.size > 32 * 1024 * 1024) throw new Error("原图超过 32 MB。");
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法处理图片。");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encode = (mime: string) => new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("无法压缩图片。")), mime, 0.8);
    });
    let blob = await encode(file.type);
    if (blob.size > 4_718_592) blob = await encode("image/webp");
    if (blob.size > 4_718_592) throw new Error("压缩后的图片仍超过 4.5 MB。");
    const extension = blob.type === "image/jpeg" ? "jpg" : blob.type.split("/")[1]!;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "图片"}.${extension}`, { type: blob.type });
  } finally {
    bitmap.close();
  }
}

export function ChatAttachmentCards({ items, removed, disabled }: {
  items: ChatAttachment[];
  removed?: (id: string) => void;
  disabled?: boolean;
}) {
  const [previewId, setPreviewId] = useState<string>();
  const preview = items.find((item) => item.attachmentId === previewId);
  return <>
    <ul className="chat-attachment-list">
      {items.map((item) => <li className="chat-attachment-card" key={item.attachmentId} data-attachment-kind={item.kind}>
        {item.kind === "image" &&
          <button type="button" className="chat-attachment-thumbnail" onClick={() => setPreviewId(item.attachmentId)} aria-label={`查看 ${item.filename}`}>
            <img src={chatAttachmentUrl(item.attachmentId)} alt={item.filename} />
          </button>}
        <div>
          {item.kind === "text_document" && !removed ? <a href={chatAttachmentUrl(item.attachmentId)} download>{item.filename}</a> : <span>{item.filename}</span>}
          <small>{Math.max(1, Math.ceil(item.sizeBytes / 1024))} KB</small>
          {item.warnings.length > 0 && <small className="attachment-warning">文本已标记，请核对来源</small>}
        </div>
        {removed && <Button type="button" hierarchy="tertiary" disabled={disabled}
          aria-label={`移除 ${item.filename}`} onClick={() => removed(item.attachmentId)}>移除</Button>}
      </li>)}
    </ul>
    {preview && <Modal.Root open onOpenChange={(open) => { if (!open) setPreviewId(undefined); }}>
      <Modal.Portal>
        <Modal.Backdrop className="sheet-backdrop" />
        <Modal.Viewport className="settings-viewport">
          <Modal.Popup className="attachment-viewer" data-attachment-viewer>
            <header className="panel-heading">
              <Modal.Title className="break-all">{preview.filename}</Modal.Title>
              <Modal.Close className="panel-close workspace-touch" aria-label="关闭图片预览"><CloseIcon /></Modal.Close>
            </header>
            <div className="attachment-viewer-body">
              <img src={chatAttachmentUrl(preview.attachmentId)} alt={preview.filename} />
              <div className="flex justify-end">
                <Button hierarchy="secondary" className="workspace-touch btn-framed" onClick={() => setPreviewId(undefined)}>关闭</Button>
              </div>
            </div>
          </Modal.Popup>
        </Modal.Viewport>
      </Modal.Portal>
    </Modal.Root>}
  </>;
}
