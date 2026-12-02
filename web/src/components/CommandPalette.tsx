import { useEffect, useState } from "react";
import { KeyboardKey, KeyboardShortcut, SearchDialog } from "@earendil-works/elanor-react";
import { api, type ConversationSearchResult } from "../client/api";

export type Command = {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  snippet?: string;
  run: () => void;
};

export function CommandPalette({ commands, open, onOpenChange, conversationSearch, onConversation }: {
  commands: Command[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationSearch: boolean;
  onConversation: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [history, setHistory] = useState<{ query: string; rows: ConversationSearchResult[]; failed?: boolean }>();
  const trimmed = query.trim();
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
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.key.toLowerCase() !== "k" || event.isComposing) return;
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
  const currentHistory = trimmed && history?.query === trimmed ? history : undefined;
  const searches = currentHistory?.rows.map((item): Command => ({
    id: `history-${item.runtimeEpoch}-${item.conversationId}`,
    title: item.title || `会话 #${item.conversationId}`, group: item.archived ? "已归档" : "历史会话",
    snippet: item.snippet, run: () => onConversation(item.conversationId),
  })) ?? [];
  const results = [...searches, ...matches];
  const pending = conversationSearch && trimmed && Array.from(trimmed).length <= 128 && !currentHistory;
  function close(next: boolean) {
    setQuery("");
    setHistory(undefined);
    onOpenChange(next);
  }
  return (
    <SearchDialog.Root open={open} onOpenChange={close}>
      <SearchDialog.Popup aria-label="命令面板" className="command-panel" data-command-panel value={query} onValueChange={(value) => {
        setQuery(value);
        setHistory(undefined);
      }}>
        <SearchDialog.Form onSubmit={(event) => {
          event.preventDefault();
          if (searches.length && !pending) {
            close(false);
            searches[0]!.run();
          }
        }}>
          <SearchDialog.Input aria-label="搜索命令或会话" placeholder="搜索命令或会话…" />
          <SearchDialog.Close aria-label="关闭命令面板" />
        </SearchDialog.Form>
        <SearchDialog.Results>
          {!results.length && <SearchDialog.Message>{pending ? "正在搜索历史会话…" :
            currentHistory?.failed ? "无法搜索历史会话，请重试。" : "未找到匹配项。"}</SearchDialog.Message>}
          <SearchDialog.List aria-label="命令结果">
            {results.map((command) => (
              <SearchDialog.Result className="command-result" key={command.id} href="/" value={command.id} data-command={command.id}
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
