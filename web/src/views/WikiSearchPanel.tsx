import { SelectField } from "../components/SelectField";
import { Button } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  locateWiki,
  searchWiki,
  utf8ByteLength,
  WIKI_LIMIT_MAX,
  WIKI_LIMIT_MIN,
  WIKI_QUERY_MAX_BYTES,
  type WikiCoverage,
  type WikiLocateSuccess,
  type WikiSearchHit,
} from "../client/wiki-search";
import { AUTH_ENDED } from "../client/tab-drafts";

const basisLabels: Record<WikiSearchHit["basis"], string> = {
  wiki_file: "Wiki 原文",
  archived_body: "归档原典",
};

// A definition may contain the only readable evidence in the window.
function previewText(text: string) {
  const excerpt = text.replace(/\[\^src-[a-f0-9]+\]:?|urn:aegispi:source:[a-f0-9]+/giu, "").trim();
  return excerpt || "命中来源标记，定位原文查看上下文。";
}

// Keep the located source byte-for-byte intact. Only the list preview is condensed.
function HitPreview({ text, term, full = false }: { text: string; term: string; full?: boolean }) {
  const tokens = term.split(/\s+/u).filter(Boolean).map(t => t.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&"));
  if (!tokens.length) return <>{text}</>;
  const parts = text.split(new RegExp("(" + tokens.join("|") + ")", "giu"));
  if (!full && parts.length > 1) {
    const prefix = Array.from(parts[0]!);
    if (prefix.length > 24) parts[0] = "…" + prefix.slice(-24).join("");
  }
  return <>{parts.map((part, i) => i % 2 ?
    <mark className="bg-accent-surface text-accent font-medium" key={i}>{part}</mark> : part)}</>;
}

function CoverageBadges({ coverage }: { coverage: WikiCoverage }) {
  const badges: Array<{ key: string; label: string; tone: string }> = [];
  if (coverage.truncated) {
    badges.push({ key: "truncated", label: "⚠ 预算截断", tone: "bg-caution-surface text-caution border-line" });
  }
  if (coverage.indexLag) {
    badges.push({ key: "indexLag", label: "⚠ 索引滞后（待同步）", tone: "bg-caution-surface text-caution border-line" });
  }
  if (coverage.titleOnly) {
    badges.push({ key: "titleOnly", label: "ℹ 仅标题命中", tone: "bg-accent-surface text-accent border-line" });
  }
  if (!badges.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5" data-wiki-coverage>
      {badges.map((badge) => (
        <span key={badge.key} className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${badge.tone}`}>
          {badge.label}
        </span>
      ))}
    </div>
  );
}

export function WikiSearchPanel({ settingsOpen, focusRequest }: { settingsOpen: boolean; focusRequest: number }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusRequest) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState<number>(WIKI_LIMIT_MAX);
  const [searching, setSearching] = useState(false);
  const [locatingRef, setLocatingRef] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [indexVersion, setIndexVersion] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<WikiCoverage | null>(null);
  const [hits, setHits] = useState<WikiSearchHit[]>([]);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [located, setLocated] = useState<WikiLocateSuccess | null>(null);
  const [error, setError] = useState<{ kind: "error" | "stale" | "forbidden"; message: string; canRetrySearch?: boolean } | null>(null);

  const searchSeqRef = useRef(0);
  const activeHits = useRef<WikiSearchHit[]>([]);
  const locateSeqRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const locateAbortRef = useRef<AbortController | null>(null);
  const lastQueryRef = useRef<{ query: string; limit: number } | null>(null);
  const hitButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevSettingsOpenRef = useRef(settingsOpen);

  const clearSensitiveResults = useCallback((resetSearched = false) => {
    searchSeqRef.current += 1;
    locateSeqRef.current += 1;
    searchAbortRef.current?.abort();
    locateAbortRef.current?.abort();
    activeHits.current = [];
    setHits([]);
    setLocated(null);
    setSelectedRef(null);
    setIndexVersion(null);
    setCoverage(null);
    setLocatingRef(null);
    setSearching(false);
    if (resetSearched) setHasSearched(false);
  }, []);

  // Wipe sensitive search results on logout/auth expiry
  useEffect(() => {
    const onAuthEnded = () => {
      clearSensitiveResults(true);
      setQuery("");
      setError(null);
    };
    window.addEventListener(AUTH_ENDED, onAuthEnded);
    return () => {
      window.removeEventListener(AUTH_ENDED, onAuthEnded);
      searchAbortRef.current?.abort();
      locateAbortRef.current?.abort();
    };
  }, [clearSensitiveResults]);

  // When settings close, Vault binding or trust profile may have changed; clear stale refs
  useEffect(() => {
    if (prevSettingsOpenRef.current && !settingsOpen) {
      clearSensitiveResults(true);
      setError(null);
    }
    prevSettingsOpenRef.current = settingsOpen;
  }, [settingsOpen, clearSensitiveResults]);

  const queryBytes = utf8ByteLength(query);

  const runSearch = async (inputQuery: string, inputLimit: number) => {
    if (searching && lastQueryRef.current?.query === inputQuery && lastQueryRef.current.limit === inputLimit) return;
    const trimmed = inputQuery.trim();
    if (!trimmed) {
      setError({ kind: "error", message: "请输入非空搜索词。" });
      return;
    }
    if (utf8ByteLength(inputQuery) > WIKI_QUERY_MAX_BYTES) {
      setError({ kind: "error", message: `搜索词超过 ${WIKI_QUERY_MAX_BYTES} 字节上限，请精简后重试。` });
      return;
    }
    if (!Number.isInteger(inputLimit) || inputLimit < WIKI_LIMIT_MIN || inputLimit > WIKI_LIMIT_MAX) {
      setError({ kind: "error", message: `返回条数须为 ${WIKI_LIMIT_MIN}–${WIKI_LIMIT_MAX} 的整数。` });
      return;
    }

    // Invalidate the entire previous result set before awaiting the host.
    clearSensitiveResults(true);
    const seq = searchSeqRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setSearching(true);
    setError(null);
    lastQueryRef.current = { query: inputQuery, limit: inputLimit };

    try {
      const { status, data } = await searchWiki(inputQuery, inputLimit, controller.signal);
      if (seq !== searchSeqRef.current) return;

      if (status === 200 && data.ok) {
        setHasSearched(true);
        setIndexVersion(data.indexVersion);
        setCoverage(data.coverage);
        activeHits.current = data.hits;
        setHits(data.hits);
        setError(null);
        return;
      }

      if (status === 401) {
        clearSensitiveResults(true);
        setError({ kind: "forbidden", message: "登录状态已失效，请重新登录。" });
      } else if (status === 403) {
        clearSensitiveResults(false);
        setError({ kind: "forbidden", message: "当前身份、Vault 绑定或信任档无权检索此资料。" });
      } else if (status === 404) {
        clearSensitiveResults(false);
        setError({ kind: "error", message: "知识库检索服务暂不可用，请检查 Vault 与标准信任档配置。" });
      } else if (status === 429 || status === 409) {
        setError({ kind: "error", message: status === 429 ? "其他检索正在进行，请稍后重试。" :
          "资料或访问权限已变化，请重新检索。", canRetrySearch: true });
      } else if (status === 413) {
        setError({ kind: "error", message: "请求体超过 8 KiB 上限，请缩短搜索词。" });
      } else if (status === 400) {
        setError({ kind: "error", message: "输入不合法：请确认搜索词为有效文本且条数在 1–5 之间。" });
      } else {
        setError({ kind: "error", message: `检索未完成（状态 ${status}），请稍后重试。`, canRetrySearch: true });
      }
    } catch (err) {
      if (seq !== searchSeqRef.current || (err instanceof DOMException && err.name === "AbortError")) return;
      setError({ kind: "error", message: "网络连接中断或请求超时，请检查本机服务后手动重试。", canRetrySearch: true });
    } finally {
      if (seq === searchSeqRef.current) setSearching(false);
    }
  };

  const runLocate = async (hit: WikiSearchHit) => {
    if (!activeHits.current.includes(hit)) return;
    const batch = searchSeqRef.current;
    const seq = ++locateSeqRef.current;
    const current = () => batch === searchSeqRef.current && seq === locateSeqRef.current && activeHits.current.includes(hit);
    locateAbortRef.current?.abort();
    const controller = new AbortController();
    locateAbortRef.current = controller;

    setLocatingRef(hit.ref);
    setSelectedRef(hit.ref);
    setLocated(null);
    setError(null);

    try {
      const { status, data } = await locateWiki(hit.ref, controller.signal);
      if (!current()) return;

      if (status === 200 && data.ok) {
        setLocated(data);
        setError(null);
        return;
      }

      if (status === 401) {
        clearSensitiveResults(true);
        setError({ kind: "forbidden", message: "登录状态已失效，请重新登录。" });
      } else if (status === 403) {
        clearSensitiveResults(false);
        setError({ kind: "forbidden", message: "当前授权已失效，无权定位该资料。" });
      } else if (status === 404) {
        // Never leak restricted reason and never fall back to path reads; purge stale hits/refs
        clearSensitiveResults(false);
        setError({ kind: "stale", message: "该定位引用已失效或不可用，旧结果已清除。请重新搜索。", canRetrySearch: Boolean(lastQueryRef.current) });
      } else if (status === 409) {
        // File version changed; prompt re-search without falling back to path reads
        clearSensitiveResults(true);
        setError({ kind: "stale", message: "原文档版本已变化，请重新搜索以获取最新原文窗口。", canRetrySearch: Boolean(lastQueryRef.current) });
      } else if (status === 400 || status === 413) {
        setLocated(null);
        setSelectedRef(null);
        setError({ kind: "error", message: status === 413 ? "定位请求体超过上限。" : "定位参数无效，请重新搜索。" });
      } else {
        setLocated(null);
        setError({ kind: "error", message: `定位原文失败（状态 ${status}），请稍后重试。` });
      }
    } catch (err) {
      if (!current() || (err instanceof DOMException && err.name === "AbortError")) return;
      setLocated(null);
      setError({ kind: "error", message: "定位请求中断或超时，请检查本机服务后重试。" });
    } finally {
      if (current()) setLocatingRef(null);
    }
  };

  const sourceWindow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = sourceWindow.current;
    const mark = container?.querySelector("mark");
    if (container && mark) container.scrollTop = mark.getBoundingClientRect().top - container.getBoundingClientRect().top - 36;
  }, [located]);
  const selectedHit = hits.find((h) => h.ref === selectedRef) ?? null;
  const byteMatched = Boolean(
    located &&
    selectedHit &&
    located.text === selectedHit.text &&
    located.span.startByte === selectedHit.span.startByte &&
    located.span.endByte === selectedHit.span.endByte,
  );

  return (
    <section className="wiki-search-card" data-wiki-search-panel aria-label="知识库正文全文检索">
      <div className="px-4 pt-4 pb-2 flex flex-wrap items-baseline justify-between gap-2 bg-rail">
        <div>
          <h2 className="text-sm font-semibold text-ink">检索知识库正文</h2>
          <p className="text-sm text-muted mt-2 leading-relaxed">
            在有权阅读的 Wiki 中搜索词语或版本号，点「定位原文」查看上下文。Ctrl+K 用于导航。
          </p>
        </div>
        <details className="text-xs text-muted leading-relaxed">
          <summary className="cursor-pointer">检索详情</summary>
          <p>每页显示一处命中，可定位原文。查询词不写入 URL 或本地缓存。</p>
          {indexVersion && <p data-wiki-index-version>可见索引版本 {indexVersion.slice(0, 12)}</p>}
        </details>
      </div>

      <form
        className="wiki-search-bar"
        onSubmit={(event) => {
          event.preventDefault();
          void runSearch(query, limit);
        }}
      >
        <input
          type="search"
          ref={input}
          data-wiki-search-input
          aria-label="检索知识库正文"
          value={query}
          onChange={(event) => {
            clearSensitiveResults(true);
            setError(null);
            setQuery(event.target.value);
          }}
          placeholder="例如 Linux、微信检索或 22.23.5"
          className="wiki-search-input"
        />
        <label className="inline-flex items-center gap-1.5 text-xs text-muted shrink-0">
          <span>条数</span>
          <SelectField
            aria-label="检索返回条数"
            data-wiki-search-limit
            value={limit}
            onChange={(event) => { clearSensitiveResults(true); setError(null); setLimit(Number(event.target.value)); }}
            className="rounded-lg border border-line bg-canvas px-2 py-1 text-xs text-ink"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>{n} 页</option>
            ))}
          </SelectField>
        </label>
        <Button
          type="submit"
          hierarchy="primary"
          data-action="wiki-search-submit"
          disabled={searching || !query.trim() || queryBytes > WIKI_QUERY_MAX_BYTES}
          className="px-4 py-2 rounded-lg text-xs font-semibold shrink-0"
        >
          {searching ? "检索中…" : "检索原文"}
        </Button>
        {(hasSearched || searching) && (
          <Button
            type="button"
            hierarchy="tertiary"
            data-action="wiki-search-clear"
            onClick={() => {
              clearSensitiveResults(true);
              if (!searching) setQuery("");
              input.current?.focus();
              setError(null);
            }}
            className="btn-framed px-3 py-2 rounded-lg text-xs shrink-0"
          >
            {searching ? "取消检索" : "清空"}
          </Button>
        )}
      </form>
      {searching && <p role="status" className="px-4 py-2 text-xs text-muted">正在核对资料权限和原文版本…</p>}

      {queryBytes > WIKI_QUERY_MAX_BYTES && (
        <div role="alert" className="px-4 py-2 text-xs text-critical bg-critical-surface border-b border-line">
          当前搜索词为 {queryBytes} 字节，已超过 {WIKI_QUERY_MAX_BYTES} UTF-8 字节上限。
        </div>
      )}

      {error && (
        <div
          role="alert"
          data-wiki-search-error={error.kind}
          className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs border-b border-line bg-critical-surface text-critical"
        >
          <span>⚠ {error.message}</span>
          {error.canRetrySearch && lastQueryRef.current && (
            <Button
              type="button"
              hierarchy="tertiary"
              data-action="wiki-search-retry"
              onClick={() => {
                if (lastQueryRef.current) void runSearch(lastQueryRef.current.query, lastQueryRef.current.limit);
              }}
              className="rounded-md border border-line bg-canvas px-2.5 py-1 text-xs text-ink"
            >
              重新搜索
            </Button>
          )}
        </div>
      )}

      {hasSearched && coverage && (
        <div className="px-4 py-2 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-2 text-xs" data-wiki-search-meta>
          <span className="text-muted">返回 <strong className="text-ink">{hits.length}</strong> 条命中</span>
          <CoverageBadges coverage={{ ...coverage, titleOnly: false }} />
        </div>
      )}

      {hasSearched && (
        <div className="wiki-search-split">
          <div className="wiki-search-hits" data-wiki-hits-list>
            {hits.length === 0 ? (
              <div className="p-4 text-xs text-muted rounded-lg border border-line bg-surface">
                {coverage?.indexLag ? "索引正在同步最近的修改，请稍后用原词重新检索。" : "未找到匹配的已授权 Wiki 页面。可换用更具体的短词、别名或版本号重新检索。"}
              </div>
            ) : (
              hits.map((hit) => {
                const isSelected = selectedRef === hit.ref;
                const isLocating = locatingRef === hit.ref;
                return (
                  <article
                    key={hit.ref}
                    data-wiki-hit
                    data-selected={isSelected ? "true" : undefined}
                    className="wiki-hit-card space-y-2"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <h3 className="text-sm font-semibold text-ink break-words">{hit.title}</h3>
                        <p className="text-xs text-muted break-words">
                          {hit.path}
                        </p>
                      </div>
                      <span className="shrink-0 rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-xs text-muted">
                        {basisLabels[hit.basis]}
                      </span>
                    </div>
                    <CoverageBadges coverage={hit.coverage} />
                    <p className="text-sm leading-relaxed text-ink line-clamp-3 break-words">
                      <HitPreview text={previewText(hit.text)} term={lastQueryRef.current?.query.trim() ?? ""} />
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-xs text-muted">相关命中 · 仅反映检索窗口</span>
                      <Button
                        ref={(el) => {
                          if (el) hitButtonRefs.current.set(hit.ref, el);
                          else hitButtonRefs.current.delete(hit.ref);
                        }}
                        type="button"
                        hierarchy={isSelected ? "primary" : "tertiary"}
                        data-action="wiki-locate"
                        disabled={locatingRef !== null}
                        onClick={() => void runLocate(hit)}
                        className={(isSelected ? "" : "btn-framed ") + "shrink-0 whitespace-nowrap px-3 py-1 rounded-md text-xs font-medium"}
                      >
                        {isLocating ? "定位中…" : "定位原文"}
                      </Button>
                    </div>
                  </article>
                );
              })
            )}
          </div>

          <div className="wiki-search-locate" data-wiki-located-pane>
            {!located ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 text-xs text-muted space-y-2">
                <p className="font-medium text-ink">
                  {locatingRef ? "正在按临时引用回读原文窗口…" : "选择搜索结果，点击「定位原文」"}
                </p>
                <p>打开前会重新核对阅读权限和文档版本。</p>
              </div>
            ) : (
              <div className="space-y-3" data-wiki-located>
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-line">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink break-words">
                      {selectedHit?.title ?? "原文定位窗口"}
                    </div>
                    <div className="text-xs text-muted break-words">
                      {selectedHit?.path}
                    </div>
                  </div>
                  <Button
                    type="button"
                    hierarchy="tertiary"
                    data-action="wiki-locate-back"
                    onClick={() => {
                      const prevRef = selectedRef;
                      setLocated(null);
                      setSelectedRef(null);
                      if (prevRef) requestAnimationFrame(() => hitButtonRefs.current.get(prevRef)?.focus());
                    }}
                    className="btn-framed px-2.5 py-1 rounded-md text-xs shrink-0"
                  >
                    返回列表
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded border border-line bg-canvas px-2 py-0.5 font-mono text-muted">
                    {basisLabels[located.basis]}
                  </span>
                  <details className="text-muted">
                    <summary className="cursor-pointer">定位详情</summary>
                    <span data-wiki-located-span>UTF-8 字节 [{located.span.startByte}, {located.span.endByte})</span>
                  </details>
                  {byteMatched && (
                    <span className="rounded border border-line bg-positive-surface px-2 py-0.5 font-medium text-positive" data-wiki-byte-matched>
                      ✓ 与原命中字节一致
                    </span>
                  )}
                </div>

                <CoverageBadges coverage={located.coverage} />

                <div ref={sourceWindow} className="workspace-plain-text max-h-96 border border-line bg-canvas" data-wiki-located-text>
                  {(() => {
                    const header = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/u.exec(located.text)?.[0] ?? "";
                    const offset = header.split("\n").length - 1;
                    return <>
                      {header && <details><summary>文档属性 · {offset} 行{/^type: concept\s*$/mu.test(header) && " · 类型：概念页"}</summary><pre>{header}</pre></details>}
                      {located.text.slice(header.length).split(/(?<=\n)/u).map((line, index) =>
                        <span key={index} className="wiki-source-line" data-line={(selectedHit?.startLine ?? 1) + index + offset}>
                          <span><HitPreview text={line} term={lastQueryRef.current?.query.trim() ?? ""} full /></span>
                        </span>)}
                    </>;
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
