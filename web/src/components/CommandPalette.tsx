import { useEffect, useState } from "react";
import { KeyboardKey, KeyboardShortcut, SearchDialog } from "@earendil-works/elanor-react";

export type Command = {
  id: string;
  title: string;
  group: string;
  keywords?: string;
  run: () => void;
};

export function CommandPalette({ commands, open, onOpenChange }: {
  commands: Command[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  useEffect(() => {
    const toggle = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.key.toLowerCase() !== "k" || event.isComposing) return;
      event.preventDefault();
      if (!event.repeat) {
        setQuery("");
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", toggle);
    return () => window.removeEventListener("keydown", toggle);
  }, [open, onOpenChange]);
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  const matches = commands.filter(({ title, group, keywords }) => {
    const searchable = `${title} ${group} ${keywords ?? ""}`.toLocaleLowerCase();
    return terms.every((term) => searchable.includes(term));
  });
  function close(next: boolean) {
    setQuery("");
    onOpenChange(next);
  }
  return (
    <SearchDialog.Root open={open} onOpenChange={close}>
      <SearchDialog.Popup aria-label="命令面板" className="command-panel" data-command-panel value={query} onValueChange={setQuery}>
        <SearchDialog.Form onSubmit={(event) => event.preventDefault()}>
          <SearchDialog.Input aria-label="搜索命令或会话" placeholder="搜索命令或会话…" />
          <SearchDialog.Close aria-label="关闭命令面板" />
        </SearchDialog.Form>
        <SearchDialog.Results>
          {!matches.length && <SearchDialog.Message>未找到匹配项。</SearchDialog.Message>}
          <SearchDialog.List aria-label="命令结果">
            {matches.map((command) => (
              <SearchDialog.Result className="command-result" key={command.id} href="/" value={command.id} data-command={command.id}
                onClick={(event) => {
                  event.preventDefault();
                  close(false);
                  command.run();
                }}>
                <SearchDialog.ResultTitle className="command-title">{command.title}</SearchDialog.ResultTitle>
                <SearchDialog.ResultContext className="command-group">{command.group}</SearchDialog.ResultContext>
              </SearchDialog.Result>
            ))}
          </SearchDialog.List>
          <SearchDialog.Status>{matches.length} 项结果</SearchDialog.Status>
        </SearchDialog.Results>
        <SearchDialog.Footer>
          <SearchDialog.Hint><KeyboardShortcut><KeyboardKey>↑</KeyboardKey><KeyboardKey>↓</KeyboardKey></KeyboardShortcut> 选择</SearchDialog.Hint>
          <SearchDialog.Hint><KeyboardKey>Enter</KeyboardKey> 执行</SearchDialog.Hint>
        </SearchDialog.Footer>
      </SearchDialog.Popup>
    </SearchDialog.Root>
  );
}
