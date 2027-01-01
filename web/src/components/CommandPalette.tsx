import { useEffect, useState } from "react";
import { KeyboardKey, KeyboardShortcut, SearchDialog } from "@earendil-works/elanor-react";
import { api, cognitiveApi, type CognitiveItemView, type ConversationSearchResult } from "../client/api";

export type Command = {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  snippet?: string;
  run: () => void;
};

export function CommandPalette({ vaultEnabled, commands, open, onOpenChange, conversationSearch, onConversation, onVaultFile, onCognitiveItem }: {
  commands: Command[];
  vaultEnabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationSearch: boolean;
  onConversation: (id: string) => void;
  onVaultFile: (path: string) => void;
  onCognitiveItem: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<{ query: string; rows: ConversationSearchResult[]; failed?: boolean }>();
  const [vaultFiles, setVaultFiles] = useState<{ relPath: string; title?: string }[]>([]);
  const [recent, setRecent] = useState<CognitiveItemView[]>([]);
  const [highlighted, setHighlighted] = useState<string>();
  const trimmed = query.trim();
  useEffect(() => {
    if (!open || !vaultEnabled) return;
    let active = true;
    void cognitiveApi.tree(undefined, true).then(({ data }) => {
      if (active) setVaultFiles(data.ok ? data.files : []);
    }).catch(() => { if (active) setVaultFiles([]); });
    void cognitiveApi.items(0, "all").then(({ data }) => {
      if (active) setRecent(data.ok ? data.items : []);
    }).catch(() => { if (active) setRecent([]); });
    return () => { active = false; setVaultFiles([]); setRecent([]); };
  }, [open, vaultEnabled]);
  useEffect(() => {
    if (!open || !conversationSearch || !trimmed || Array.from(trimmed).length > 128) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api.searchConversations(trimmed, controller.signal).then(({ data }) => {
        if (!controller.signal.aborted) setHistory({ query: trimmed, rows: data.results ?? [], failed: !data.ok });
      }).catch(() => {
        if (!controller.signal.aborted) setHistory({ query: trimmed, rows: [], failed: true });
      });
    }, 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, conversationSearch, trimmed]);
  useEffect(() => {
    const toggle = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.key.toLowerCase() !== "k" || event.isComposing || event.keyCode===229) return;
      event.preventDefault();
      if (!event.repeat) {
        setQuery("");
        setHistory(undefined);
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [open, onOpenChange]);
  const terms = trimmed.toLocaleLowerCase().split(/\s+/);
  const matches = commands.filter(({ id, title, group, keywords }) => {
    if (conversationSearch && trimmed && id.startsWith("conversation-")) return false;
    const searchable = `${title} ${group} ${keywords ?? ""}`.toLocaleLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
  const cleanPreview = (text: string) => text
    .replace(/\[([^\]\n]+)\]\(https?:\/\/[^)]+\)/giu, "$1")
    .replace(/https?:\/\/[^\s<>]+/giu, "")
    .replace(/^\s*[-*•]\s+/gmu, "")
    .replace(/[`*#]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  const currentHistory = conversationSearch && trimmed && history?.query === trimmed ? history : undefined;
  const searches = currentHistory?.rows.map((item): Command => ({
    id: `history-${item.runtimeEpoch}-${item.conversationId}`,
    title: item.title || `会话 #${item.conversationId}`, group: item.archived ? "已归档" : "历史会话",
    snippet: cleanPreview(item.snippet), run: () => onConversation(item.conversationId),
  })) ?? [];
  const matchesQuery = (text: string) => terms.every((term) => text.toLocaleLowerCase().includes(term));
  const knowledge: Command[] = vaultEnabled && trimmed ? [
    ...vaultFiles.filter(({ relPath, title }) => matchesQuery(relPath + " " + (title ?? ""))).slice(0, 10).map(({ relPath, title }) => ({
      id: "vault-" + relPath, title: title || relPath.split("/").at(-1)!, snippet: relPath, group: "Vault",
      run: () => onVaultFile(relPath),
    })),
    ...recent.filter((item) => matchesQuery(item.title + " " + (item.preview ?? ""))).slice(0, 8).map((item) => ({
      id: "cognitive-" + item.id, title: cleanPreview(item.title) || item.title,
      snippet: item.preview ? cleanPreview(item.preview) : undefined, group: "消化条目", run: () => onCognitiveItem(item.id),
    })),
  ] : [];
  const results = [...searches, ...knowledge, ...matches];
  const pending = conversationSearch && trimmed && Array.from(trimmed).length <= 128 && !currentHistory;
  function close(next: boolean) {
    setQuery("");
    setHistory(undefined);
    setHighlighted(undefined);
    onOpenChange(next);
  }
  return (
    <SearchDialog.Root open={open} onOpenChange={close}>
      <SearchDialog.Popup aria-label="命令面板" className="command-panel" data-command-panel value={query} onValueChange={(value) => {
        setQuery(value);
        setHistory(undefined);
        setHighlighted(undefined);
      }}>
        <SearchDialog.Form onSubmit={(event) => {
          event.preventDefault();
          const chosen = results.find((entry) => entry.id === highlighted) ?? (!pending ? results[0] : undefined);
          if (chosen) {
            close(false);
            chosen.run();
          }
        }}>
          <SearchDialog.Input aria-label="搜索命令、会话和 Vault" placeholder="搜索命令、会话和 Vault…"
            onKeyDownCapture={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) {
                event.stopPropagation();
                return;
              }
              if (results.length !== 1 || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
              event.preventDefault();
              event.stopPropagation();
              setHighlighted(results[0]!.id);
            }} />
          <SearchDialog.Close aria-label="关闭命令面板" />
        </SearchDialog.Form>
        <SearchDialog.Results>
          {!results.length && <SearchDialog.Message>{pending ? "正在搜索历史会话…" :
            currentHistory?.failed ? "无法搜索历史会话，请重试。" : "未找到匹配项。"}</SearchDialog.Message>}
          <SearchDialog.List aria-label="命令结果">
            {results.map((command) => (
              <SearchDialog.Result className={`command-result ${highlighted === command.id ? "bg-filled" : ""}`} key={command.id} href="/" value={command.id} data-command={command.id}
                aria-selected={highlighted === command.id || undefined}
                data-keyboard-highlighted={highlighted === command.id || undefined}
                onClick={(event) => {
                  event.preventDefault();
                  close(false);
                  command.run();
                }}>
                <span className="command-result-text">
                  <SearchDialog.ResultTitle className="command-title">{command.title}</SearchDialog.ResultTitle>
                  {command.snippet && <SearchDialog.ResultExcerpt className="command-excerpt">{command.snippet}</SearchDialog.ResultExcerpt>}
                </span>
                <SearchDialog.ResultContext className="command-group">{command.group}</SearchDialog.ResultContext>
              </SearchDialog.Result>
            ))}
          </SearchDialog.List>
          <SearchDialog.Status>{results.length} 项结果</SearchDialog.Status>
        </SearchDialog.Results>
        <SearchDialog.Footer>
          <SearchDialog.Hint><KeyboardShortcut><KeyboardKey>↑</KeyboardKey><KeyboardKey>↓</KeyboardKey></KeyboardShortcut> 选择</SearchDialog.Hint>
          <SearchDialog.Hint><KeyboardKey>Enter</KeyboardKey> 执行</SearchDialog.Hint>
        </SearchDialog.Footer>
      </SearchDialog.Popup>
    </SearchDialog.Root>
  );
}
