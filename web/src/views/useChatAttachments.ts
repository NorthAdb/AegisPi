import { useEffect, useRef, useState, type RefObject } from "react";
import { api, type ChatAttachment, type ConversationSnapshot } from "../client/api";
import { normalizeChatAttachmentWithMeta, type AttachmentNormalizationMeta } from "../components/ChatAttachments";

export function useChatAttachments(
  snapshot: ConversationSnapshot | null,
  selectionGenRef: RefObject<number>,
  inFlight: RefObject<boolean>,
  setChatError: (message: string | null) => void,
) {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentMeta, setAttachmentMeta] = useState<Record<string, AttachmentNormalizationMeta>>({});
  const [attachmentConsent, setAttachmentConsent] = useState<string | null>(null);
  const [rememberConsent, setRememberConsent] = useState(false);
  const attachmentDestination = snapshot?.attachmentDestination;
  const destinationFingerprint = attachmentDestination?.fingerprint;
  const authorizedAttachments = Boolean(destinationFingerprint && attachmentConsent === destinationFingerprint);
  useEffect(() => {
    setAttachmentConsent(null);
    setRememberConsent(false);
  }, [destinationFingerprint]);
  const [uploading, setUploading] = useState(false);
  const uploadInProgress = useRef(false);
  const attachmentDraft = useRef<ChatAttachment[]>([]);
  const attachmentEnabled = Boolean(snapshot?.attachmentsAvailable && snapshot.isActiveEpoch && !snapshot.revokedSourceCount);
  useEffect(() => () => {
    for (const item of attachmentDraft.current) void api.discardChatAttachment(item.attachmentId).catch(() => {});
    attachmentDraft.current = [];
  }, []);
  const addAttachments = async (files: File[]) => {
    if (!snapshot || !attachmentEnabled || !files.length || uploadInProgress.current || inFlight.current) return;
    if (files.length + attachmentDraft.current.length > 4) {
      setChatError("每条消息最多添加 4 个附件。");
      return;
    }
    const selected = selectionGenRef.current;
    uploadInProgress.current = true;
    setUploading(true);
    if (!rememberConsent) setAttachmentConsent(null);
    setChatError(null);
    try {
      for (const file of files) {
        const { file: normalized, meta } = await normalizeChatAttachmentWithMeta(file);
        if (selectionGenRef.current !== selected) break;
        const { data, status } = await api.uploadChatAttachment(snapshot.conversationId, snapshot.runtimeEpoch, normalized);
        if (!data.attachment) {
          throw new Error(data.error === "pdf_no_extractable_text" ? "PDF 没有可提取的文本。可以截图后作为图片粘贴。" :
            status === 413 ? "附件超过大小限制。" : "附件格式、内容或权限校验失败。");
        }
        if (selectionGenRef.current !== selected) {
          void api.discardChatAttachment(data.attachment.attachmentId).catch(() => {});
          break;
        }
        if (meta) {
          const id = data.attachment.attachmentId;
          setAttachmentMeta((prev) => ({ ...prev, [id]: meta }));
        }
        attachmentDraft.current = [...attachmentDraft.current, data.attachment];
        setAttachments(attachmentDraft.current);
      }
    } catch (error) {
      if (selectionGenRef.current === selected) setChatError(error instanceof Error ? error.message : "附件上传失败。");
    } finally {
      uploadInProgress.current = false;
      setUploading(false);
    }
  };

  function removeAttachment(id: string) {
    attachmentDraft.current = attachmentDraft.current.filter((item) => item.attachmentId !== id);
    setAttachments(attachmentDraft.current);
    setAttachmentMeta((prev) => { const next = { ...prev }; delete next[id]; return next; });
    if (!rememberConsent) setAttachmentConsent(null);
    void api.discardChatAttachment(id).catch(() => {});
  }

  function markSent() {
    attachmentDraft.current = [];
    setAttachments([]);
    if (!rememberConsent) setAttachmentConsent(null);
    setAttachmentMeta({});
  }

  const isUploading = () => uploadInProgress.current;
  const attachmentIds = () => attachmentDraft.current.map(item => item.attachmentId);
  return {
    attachments, attachmentMeta, attachmentDestination, destinationFingerprint, authorizedAttachments,
    rememberConsent, setRememberConsent, setAttachmentConsent, attachmentEnabled, uploading, addAttachments,
    removeAttachment, markSent, isUploading, attachmentIds,
  };
}
