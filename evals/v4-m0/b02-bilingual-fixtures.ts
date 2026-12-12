import { sha256Hex } from "../../src/governance/canonical.ts";

export type B02Split = "dev" | "holdout";
export type B02QueryMode = "manual" | "related";
export type B02QueryCategory =
  | "cjk_bigram"
  | "short_english"
  | "bilingual_mixed"
  | "exact_version"
  | "long_tail"
  | "negation_qualification"
  | "near_concept"
  | "repeated_quote"
  | "markdown_structure"
  | "multi_candidate"
  | "cross_language"
  | "skim_real_content"
  | "unanswerable";

export interface B02CorpusPage {
  readonly relPath: string;
  readonly title: string;
  readonly content: string;
  readonly contentSha256: string;
  readonly byteLength: number;
  readonly charLength: number;
}

export type B02SupportRole = "direct_answer" | "background";

export interface B02AnswerWindowSpec {
  readonly relPath: string;
  readonly windowLabel: string;
  readonly quote: string;
  readonly supportRole: B02SupportRole;
  readonly titleMatchesQuery: boolean;
  readonly titleMatchTokens?: readonly string[];
  readonly occurrence?: number;
}

export interface B02ResolvedAnswerWindow extends Omit<B02AnswerWindowSpec, "titleMatchTokens"> {
  readonly contentSha256: string;
  readonly title: string;
  readonly basis: "wiki_file";
  readonly startByte: number;
  readonly endByte: number;
  readonly titleMatchTokens: readonly string[];
}

export interface B02NegativeSpec {
  readonly relPath: string;
  readonly reason: string;
}

export interface B02QuerySpec {
  readonly id: string;
  readonly split: B02Split;
  readonly mode: B02QueryMode;
  readonly category: B02QueryCategory;
  readonly query: string;
  readonly relevant: readonly B02AnswerWindowSpec[];
  readonly validNegatives: readonly B02NegativeSpec[];
  readonly noValidNegativeReason?: string;
}

export interface B02ResolvedQuery extends Omit<B02QuerySpec, "relevant"> {
  readonly relevant: readonly B02ResolvedAnswerWindow[];
}

const RAW_PAGES: ReadonlyArray<{ relPath: string; content: string }> = [
  {
    relPath: "wiki/topics/Wechat-CI-Flow.md",
    content: [
      "# 微信检索与CI流程",
      "",
      "日常知识整理围绕微信检索与CI流程展开，同时记录交接清单与独立复核步骤。",
      "团队通过固定夹具避免冲突误报与漏报，并在每次 PR 合并前在 Linux CI 执行全部门禁。",
      "本地与云端统一使用 Node 22.23.5 与 SQLite 3.54.1，避免跨平台行为漂移。",
      "轻量脚本也常结合 Go 命令行检查构建产物。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Go-Runtime.md",
    content: [
      "# Go 并发与工具链",
      "",
      "用Go开发轻量工具时，优先通过带取消信号的上下文管理协程生命周期。",
      "Go 1.24 保持静态单一二进制发布体验，适合编写无依赖的本地校验器。",
      "通道只用于所有权交接，不替代简单的互斥锁。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Google-Search-Notes.md",
    content: [
      "# Google 索引架构笔记",
      "",
      "Google 早期论文描述了倒排索引分片与 PageRank 排序流水线。",
      "该笔记只讨论 Google 搜索引擎文献，不涉及任何编程语言或运行时工具链。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/English-Skim.md",
    content: [
      "# 英文速读技巧",
      "",
      "Skim the headings first before studying dense technical papers.",
      "先 skim 标题、图表与结论段，再决定是否逐段精读实验细节。",
      "不要把快速浏览等同于完整核验。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Skim-Reading-Strategy.md",
    content: [
      "# Skim Reading Method",
      "",
      "Use a structured skim pass to inspect abstract, headings, and benchmark tables in under three minutes.",
      "英文论文 skim 速读方法强调先识别适用范围与反例，再记录待查问题。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Long-Quartz-Manual.md",
    content: [
      "# Quartz 长文运行手册",
      "",
      "## 概览与基础配置",
      "Quartz 运行手册记录多阶段同步、索引刷新与离线导入流程。",
      "甲".repeat(1320),
      "",
      "## 中段检查点",
      "中段标记 quartzmiddle 说明在正文 1300 字之后存在独立的状态检查点，摘要截取前 1200 字会遗漏此处事实。",
      "乙".repeat(3100),
      "",
      "## 尾部离线限制",
      "尾部标记 quartztail 位于 4400 字之后，用来验证长文末尾事实是否进入索引。",
      "注意：Quartz 2.0 在离线环境下不支持自动同步，仅支持手动导入。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Long-Backup-Playbook.md",
    content: [
      "# 配对备份与恢复长文",
      "",
      "## 备份流程概述",
      "配对备份需要同时保存宿主治理库与执行轨迹校验标识，并验证恢复前后字节一致。",
      "丙".repeat(1450),
      "",
      "## 中段一致性说明",
      "备份清单必须核对运行时纪元标识与数据库 schema 版本。",
      "丁".repeat(3050),
      "",
      "## 尾部恢复禁令",
      "尾部标记 backup-tail-marker 位于 4500 字之后。",
      "重要限制：恢复快照时禁止覆盖仍在运行中的 WAL 文件，且不支持跨大版本跳过迁移。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Version-Pinning.md",
    content: [
      "# 运行时版本锁定策略",
      "",
      "仓库在 Windows 与 Linux 双端统一锁定 Node 22.23.5，内置 SQLite 3.54.1。",
      "包管理器使用 npm 10.9.9 锁定依赖树，禁止直接依赖使用波浪号或脱字符范围。",
      "执行层固定 @earendil-works/pi-* 为 1.6.0，升级前必须先跑兼容性回归。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Date-Numbers-Distractor.md",
    content: [
      "# 排班与编号记录",
      "",
      "值班表编号记录：22 / 23 / 5 号机房巡检，以及 3 / 54 / 1 号工单批次。",
      "历史归档编号：10 / 9 / 9 与 1 / 6 / 0 均为分隔数字，不是任何软件版本号。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/SQLite-WAL-Isolation.md",
    content: [
      "# SQLite WAL 隔离与并发",
      "",
      "SQLite 启用 WAL 模式后，单写者顺序追加日志，多个读事务可以并发执行。",
      "WAL 模式下读事务持有启动时刻的快照，写锁升级在并发写入提交时会返回忙或冲突错误。",
      "每个连接打开后必须显式启用 foreign_keys=ON 以保证外键完整性。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Postgres-Serializable-Isolation.md",
    content: [
      "# PostgreSQL 可串行化隔离",
      "",
      "PostgreSQL 的 Serializable 隔离级别基于 SSI 检测读写依赖环。",
      "当并发事务无法排成等价串行顺序时，数据库会主动回滚其中一个事务并要求应用层完整重试。",
      "这与单机嵌入式数据库的单写者锁机制不同。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Redis-Persistence.md",
    content: [
      "# Redis 持久化取舍",
      "",
      "Redis 提供 RDB 快照与 AOF 追加日志两种持久化机制。",
      "定期 RDB 快照不能保证断电零丢失，最近一次落盘后的写入会丢失。",
      "开启 AOF 每秒刷盘可在吞吐与恢复窗口之间取得折中。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Repeated-Quote-Audit.md",
    content: [
      "# 重复引文与审计口径",
      "",
      "## 1.0 基线",
      "Supports Linux. 仅限 x86_64 平台。",
      "该版本未提供 arm64 预编译包，仅在桌面端测试通过。",
      "",
      "## 2.0 变更",
      "Supports Linux. 新增 arm64 且不再支持 32 位。",
      "同一句原话出现在不同章节时，锚点必须区分具体字节区间和标题路径。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Markdown-Structure-Guide.md",
    content: [
      "# Markdown 结构与代码块索引",
      "",
      "## 排序权重表",
      "",
      "| 参数名 | 默认值 | 说明 |",
      "|---|---|---|",
      "| FTS5_BM25_WEIGHT | title=4, body=1 | 表格权重优先标题命中 |",
      "| EXCERPT_LINES | before=1, after=2 | 围绕命中行构造窗口 |",
      "",
      "## 引用块规则",
      "",
      "> 标题路径与引用块边界必须保持完整，不能把否定前提截断在窗口之外。",
      "",
      "## 代码围栏配置",
      "",
      "```ts",
      'export const chunkBoundary = "fence";',
      "export const maxChunkBytes = 4096;",
      "```",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/DNS-Pin-SSRF.md",
    content: [
      "# DNS Pin 与 SSRF 防护",
      "",
      "外发抓取在每次重定向跳转前重新解析并固定目标 IP 地址，防止 DNS 重绑定。",
      "默认不放行私网与回环地址，仅测试夹具显式登记的本地源除外。",
      "命中的受限地址统一返回 web_address_blocked 错误码。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Budget-Three-Pool.md",
    content: [
      "# 三池微美元预算与保守计费",
      "",
      "宿主以整数微美元核算单任务、当日与全局三池预算，调用模型前按最坏上界预留。",
      "状态未决的请求记入保守计费 boundMu，避免重复扣款或超支。",
      "最终结算后按实际用量核销预留额度。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Audit-Log-Retention.md",
    content: [
      "# 审计日志与成本核对",
      "",
      "审计事件表记录每次预算预留、微美元结算与拒绝原因，供事后核对低缓存命中成本。",
      "日志仅保留脱敏标识、状态码和计数，不写入任何明文凭据或受限正文。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Obsidian-Conflict-Copy.md",
    content: [
      "# Obsidian 冲突副本与原子写",
      "",
      "归档后的原典目录保持硬只读，禁止覆盖或删除。",
      "正式概念页写入前核对 expectedBaseSha256，发现用户手改时输出 CONFLICT_SAVED 并将提案另存到 _conflicts 目录。",
      "原子发布采用临时文件加链接或重命名，不破坏已有手稿。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/Wiki-Proposal-Lifecycle.md",
    content: [
      "# Wiki 提案状态机",
      "",
      "提案生命周期包含 PENDING、APPLIED、REJECTED、CONFLICT_SAVED 与 SUPERSEDED 五种状态。",
      "来源更新重建新修订时，旧待审提案在同一事务内标记为 SUPERSEDED 且原有批准立即失效。",
      "批准动作必须校验目标路径、基线指纹与候选内容指纹一致。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/CrossLang-Caching.md",
    content: [
      "# Prompt Cache 命中率与成本优化",
      "",
      "Prompt Cache 命中率取决于前缀字节稳定，不要在系统指令前拼接易变时间戳。",
      "Keeping prefix stability high increases cache_read_tokens and lowers average cost per article.",
      "统计面板把低缓存命中成本与已结算微美元分开呈现。",
      "",
    ].join("\n"),
  },
  {
    relPath: "wiki/topics/CrossLang-Recovery.md",
    content: [
      "# Paired Backup and Crash Recovery",
      "",
      "Host governance records and Obsidian markdown notes remain recoverable even when the execution engine database is unavailable.",
      "Paired backup and crash recovery verify manifest digests before restoring aegis-gov.sqlite and rebuilding derived indexes.",
      "In-flight tasks are reported separately from already applied knowledge assets.",
      "",
    ].join("\n"),
  },
];

export const B02_CORPUS_PAGES: readonly B02CorpusPage[] = RAW_PAGES.map(({ relPath, content }) => {
  const titleMatch = /^#\s+([^\r\n]+)/mu.exec(content);
  if (!titleMatch?.[1]) throw new Error(`Missing H1 title in ${relPath}`);
  return {
    relPath,
    title: titleMatch[1].trim(),
    content,
    contentSha256: sha256Hex(content),
    byteLength: Buffer.byteLength(content, "utf8"),
    charLength: content.length,
  };
});

const PAGE_BY_PATH = new Map(B02_CORPUS_PAGES.map((page) => [page.relPath, page]));

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function textContainsCueToken(text: string, token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return false;
  if (/^[A-Za-z0-9_.\- ]+$/u.test(trimmed)) {
    return new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(trimmed)}(?![A-Za-z0-9_])`, "iu").test(text);
  }
  return text.toLowerCase().includes(trimmed.toLowerCase());
}

function resolveAnswerWindow(queryText: string, spec: B02AnswerWindowSpec): B02ResolvedAnswerWindow {
  const page = PAGE_BY_PATH.get(spec.relPath);
  if (!page) throw new Error(`Unknown corpus page in B02 annotation: ${spec.relPath}`);
  const occurrence = spec.occurrence ?? 0;
  let searchFrom = 0;
  let matchIndex = -1;
  for (let seen = 0; seen <= occurrence; seen++) {
    matchIndex = page.content.indexOf(spec.quote, searchFrom);
    if (matchIndex === -1) {
      throw new Error(`Quote occurrence ${occurrence} not found in ${spec.relPath}: ${spec.quote}`);
    }
    searchFrom = matchIndex + spec.quote.length;
  }
  const startByte = Buffer.byteLength(page.content.slice(0, matchIndex), "utf8");
  const endByte = startByte + Buffer.byteLength(spec.quote, "utf8");
  const roundTrip = Buffer.from(page.content, "utf8").subarray(startByte, endByte).toString("utf8");
  if (roundTrip !== spec.quote) {
    throw new Error(`UTF-8 byte span roundtrip mismatch in ${spec.relPath}: ${spec.windowLabel}`);
  }
  const tokens = spec.titleMatchTokens ?? [];
  if (spec.titleMatchesQuery) {
    if (tokens.length === 0) {
      throw new Error(`Missing titleMatchTokens for title-matching window ${spec.windowLabel}`);
    }
    for (const token of tokens) {
      if (!textContainsCueToken(page.title, token)) {
        throw new Error(`titleMatchToken '${token}' not found in page title '${page.title}' (${spec.windowLabel})`);
      }
      if (!textContainsCueToken(queryText, token)) {
        throw new Error(`titleMatchToken '${token}' not found in query '${queryText}' (${spec.windowLabel})`);
      }
    }
  } else if (tokens.length > 0) {
    throw new Error(`Unexpected titleMatchTokens when titleMatchesQuery=false (${spec.windowLabel})`);
  }
  return {
    ...spec,
    titleMatchTokens: tokens,
    contentSha256: page.contentSha256,
    title: page.title,
    basis: "wiki_file",
    startByte,
    endByte,
  };
}

const RAW_QUERIES: readonly B02QuerySpec[] = [
  {
    id: "b02-q01",
    split: "dev",
    mode: "manual",
    category: "cjk_bigram",
    query: "微信 检索",
    relevant: [{
      relPath: "wiki/topics/Wechat-CI-Flow.md",
      windowLabel: "wechat-ci-lead",
      quote: "微信检索与CI流程",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["微信", "检索"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/English-Skim.md", reason: "Unrelated English skimming page (historical skim pollution distractor)" },
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Discusses Google search indexing, not WeChat retrieval workflow" },
    ],
  },
  {
    id: "b02-q02",
    split: "dev",
    mode: "manual",
    category: "cjk_bigram",
    query: "交接 复核",
    relevant: [{
      relPath: "wiki/topics/Wechat-CI-Flow.md",
      windowLabel: "handoff-review",
      quote: "交接清单与独立复核步骤",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Go-Runtime.md", reason: "Mentions channel ownership handoff ('所有权交接'), not review handoff checklist" },
    ],
  },
  {
    id: "b02-q03",
    split: "holdout",
    mode: "manual",
    category: "cjk_bigram",
    query: "冲突 误报",
    relevant: [{
      relPath: "wiki/topics/Wechat-CI-Flow.md",
      windowLabel: "conflict-fp-fn",
      quote: "避免冲突误报与漏报",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Obsidian-Conflict-Copy.md", reason: "Discusses file conflicts, not conflict false positives" },
    ],
  },
  {
    id: "b02-q04",
    split: "holdout",
    mode: "manual",
    category: "cjk_bigram",
    query: "原典 只读",
    relevant: [{
      relPath: "wiki/topics/Obsidian-Conflict-Copy.md",
      windowLabel: "raw-readonly",
      quote: "归档后的原典目录保持硬只读，禁止覆盖或删除。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Wiki-Proposal-Lifecycle.md", reason: "Covers wiki proposal states rather than raw archive read-only rule" },
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Covers backup restore WAL rule rather than raw archive read-only rule" },
    ],
  },

  {
    id: "b02-q05",
    split: "dev",
    mode: "manual",
    category: "short_english",
    query: "CI PR",
    relevant: [{
      relPath: "wiki/topics/Wechat-CI-Flow.md",
      windowLabel: "ci-pr-gate",
      quote: "每次 PR 合并前在 Linux CI 执行全部门禁",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["CI"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/CrossLang-Caching.md", reason: "Contains prefix/prompt substring 'pr', not CI PR gates" },
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Covers version pinning on Windows/Linux, not PR merge CI gates" },
    ],
  },
  {
    id: "b02-q06",
    split: "dev",
    mode: "manual",
    category: "short_english",
    query: "Go",
    relevant: [
      {
        relPath: "wiki/topics/Go-Runtime.md",
        windowLabel: "go-concurrency",
        quote: "用Go开发轻量工具时",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["Go"],
      },
      {
        relPath: "wiki/topics/Wechat-CI-Flow.md",
        windowLabel: "go-cli-check",
        quote: "轻量脚本也常结合 Go 命令行检查构建产物。",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Google must not be confused with Go" },
    ],
  },
  {
    id: "b02-q07",
    split: "dev",
    mode: "manual",
    category: "short_english",
    query: "WAL",
    relevant: [{
      relPath: "wiki/topics/SQLite-WAL-Isolation.md",
      windowLabel: "sqlite-wal-snapshot",
      quote: "WAL 模式下读事务持有启动时刻的快照",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["WAL"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Postgres-Serializable-Isolation.md", reason: "PostgreSQL SSI page does not cover SQLite WAL" },
      { relPath: "wiki/topics/Redis-Persistence.md", reason: "Covers Redis AOF/RDB persistence, not SQLite WAL" },
    ],
  },
  {
    id: "b02-q08",
    split: "holdout",
    mode: "manual",
    category: "short_english",
    query: "PR",
    relevant: [{
      relPath: "wiki/topics/Wechat-CI-Flow.md",
      windowLabel: "pr-merge-ci",
      quote: "每次 PR 合并前在 Linux CI 执行全部门禁",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/CrossLang-Caching.md", reason: "Prefix substring 'pr' in prompt/prefix is not PR" },
    ],
  },

  {
    id: "b02-q09",
    split: "dev",
    mode: "manual",
    category: "bilingual_mixed",
    query: "微信检索与CI流程",
    relevant: [{
      relPath: "wiki/topics/Wechat-CI-Flow.md",
      windowLabel: "mixed-title",
      quote: "微信检索与CI流程",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["微信检索与CI流程"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Search indexing pipeline note, not WeChat CI flow" },
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Shares runtime version context, not WeChat CI workflow" },
    ],
  },
  {
    id: "b02-q10",
    split: "dev",
    mode: "manual",
    category: "bilingual_mixed",
    query: "用Go开发",
    relevant: [{
      relPath: "wiki/topics/Go-Runtime.md",
      windowLabel: "mixed-go-dev",
      quote: "用Go开发轻量工具时",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["Go"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Google distractor must not match Go" },
    ],
  },
  {
    id: "b02-q11",
    split: "holdout",
    mode: "manual",
    category: "bilingual_mixed",
    query: "Prompt Cache 命中率",
    relevant: [{
      relPath: "wiki/topics/CrossLang-Caching.md",
      windowLabel: "prompt-cache-rate",
      quote: "Prompt Cache 命中率取决于前缀字节稳定",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["Prompt Cache", "命中率"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Audit-Log-Retention.md", reason: "Mentions low cache-hit cost auditing, does not explain Prompt Cache hit rate mechanism" },
    ],
  },
  {
    id: "b02-q12",
    split: "holdout",
    mode: "manual",
    category: "bilingual_mixed",
    query: "SQLite WAL 快照隔离",
    relevant: [{
      relPath: "wiki/topics/SQLite-WAL-Isolation.md",
      windowLabel: "sqlite-wal-mixed",
      quote: "WAL 模式下读事务持有启动时刻的快照",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["SQLite", "WAL", "隔离"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Postgres-Serializable-Isolation.md", reason: "Near concept: Postgres SSI rather than SQLite WAL" },
      { relPath: "wiki/topics/Redis-Persistence.md", reason: "Mentions RDB snapshots rather than SQLite WAL snapshot isolation" },
    ],
  },

  {
    id: "b02-q13",
    split: "dev",
    mode: "manual",
    category: "exact_version",
    query: "Node 22.23.5",
    relevant: [
      {
        relPath: "wiki/topics/Version-Pinning.md",
        windowLabel: "pin-node-version",
        quote: "仓库在 Windows 与 Linux 双端统一锁定 Node 22.23.5",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
      {
        relPath: "wiki/topics/Wechat-CI-Flow.md",
        windowLabel: "ci-node-version",
        quote: "本地与云端统一使用 Node 22.23.5 与 SQLite 3.54.1",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Date-Numbers-Distractor.md", reason: "Separated '22 / 23 / 5' is not exact version 22.23.5" },
    ],
  },
  {
    id: "b02-q14",
    split: "dev",
    mode: "manual",
    category: "exact_version",
    query: "SQLite 3.54.1",
    relevant: [
      {
        relPath: "wiki/topics/Version-Pinning.md",
        windowLabel: "pin-sqlite-version",
        quote: "内置 SQLite 3.54.1",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
      {
        relPath: "wiki/topics/Wechat-CI-Flow.md",
        windowLabel: "ci-sqlite-version",
        quote: "SQLite 3.54.1",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Date-Numbers-Distractor.md", reason: "Separated '3 / 54 / 1' is not exact version 3.54.1" },
      { relPath: "wiki/topics/SQLite-WAL-Isolation.md", reason: "Covers SQLite WAL semantics, does not specify version 3.54.1" },
    ],
  },
  {
    id: "b02-q15",
    split: "holdout",
    mode: "manual",
    category: "exact_version",
    query: "npm 10.9.9",
    relevant: [{
      relPath: "wiki/topics/Version-Pinning.md",
      windowLabel: "pin-npm-version",
      quote: "包管理器使用 npm 10.9.9 锁定依赖树",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Date-Numbers-Distractor.md", reason: "Separated '10 / 9 / 9' is not exact version 10.9.9" },
    ],
  },
  {
    id: "b02-q16",
    split: "holdout",
    mode: "manual",
    category: "exact_version",
    query: "Pi 1.6.0",
    relevant: [{
      relPath: "wiki/topics/Version-Pinning.md",
      windowLabel: "pin-pi-version",
      quote: "执行层固定 @earendil-works/pi-* 为 1.6.0",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Date-Numbers-Distractor.md", reason: "Separated '1 / 6 / 0' is not exact version 1.6.0" },
    ],
  },

  {
    id: "b02-q17",
    split: "dev",
    mode: "manual",
    category: "long_tail",
    query: "quartzmiddle",
    relevant: [{
      relPath: "wiki/topics/Long-Quartz-Manual.md",
      windowLabel: "quartz-middle-window",
      quote: "中段标记 quartzmiddle 说明在正文 1300 字之后存在独立的状态检查点",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Sibling long document with middle section, does not contain quartzmiddle" },
    ],
  },
  {
    id: "b02-q18",
    split: "dev",
    mode: "manual",
    category: "long_tail",
    query: "quartztail",
    relevant: [{
      relPath: "wiki/topics/Long-Quartz-Manual.md",
      windowLabel: "quartz-tail-window",
      quote: "尾部标记 quartztail 位于 4400 字之后，用来验证长文末尾事实是否进入索引。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Sibling long document with backup-tail-marker, not quartztail" },
    ],
  },
  {
    id: "b02-q19",
    split: "holdout",
    mode: "manual",
    category: "long_tail",
    query: "backup-tail-marker",
    relevant: [{
      relPath: "wiki/topics/Long-Backup-Playbook.md",
      windowLabel: "backup-tail-window",
      quote: "尾部标记 backup-tail-marker 位于 4500 字之后。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Long-Quartz-Manual.md", reason: "Sibling long document with quartztail, not backup-tail-marker" },
    ],
  },
  {
    id: "b02-q20",
    split: "holdout",
    mode: "manual",
    category: "long_tail",
    query: "离线环境下不支持自动同步",
    relevant: [{
      relPath: "wiki/topics/Long-Quartz-Manual.md",
      windowLabel: "quartz-offline-tail",
      quote: "注意：Quartz 2.0 在离线环境下不支持自动同步，仅支持手动导入。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Sibling long document tail restriction concerns WAL/migration, not offline auto-sync" },
    ],
  },

  {
    id: "b02-q21",
    split: "dev",
    mode: "manual",
    category: "negation_qualification",
    query: "Quartz 2.0 离线环境 自动同步",
    relevant: [{
      relPath: "wiki/topics/Long-Quartz-Manual.md",
      windowLabel: "quartz-offline-negation",
      quote: "注意：Quartz 2.0 在离线环境下不支持自动同步，仅支持手动导入。",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["Quartz"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Repeated-Quote-Audit.md", reason: "Contains '2.0' and negation phrasing, unrelated to Quartz offline sync" },
    ],
  },
  {
    id: "b02-q22",
    split: "dev",
    mode: "manual",
    category: "negation_qualification",
    query: "RDB 快照 断电 零丢失",
    relevant: [{
      relPath: "wiki/topics/Redis-Persistence.md",
      windowLabel: "redis-rdb-negation",
      quote: "定期 RDB 快照不能保证断电零丢失，最近一次落盘后的写入会丢失。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/SQLite-WAL-Isolation.md", reason: "Mentions read-transaction snapshots, not Redis RDB power-loss durability" },
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Mentions restoring snapshots, not Redis RDB durability" },
    ],
  },
  {
    id: "b02-q23",
    split: "holdout",
    mode: "manual",
    category: "negation_qualification",
    query: "DNS Pin 默认 放行 私网 回环",
    relevant: [{
      relPath: "wiki/topics/DNS-Pin-SSRF.md",
      windowLabel: "dns-private-negation",
      quote: "默认不放行私网与回环地址，仅测试夹具显式登记的本地源除外。",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["DNS Pin"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Shares pinning concept for versions, unrelated to DNS/SSRF loopback rules" },
    ],
  },
  {
    id: "b02-q24",
    split: "holdout",
    mode: "manual",
    category: "negation_qualification",
    query: "禁止覆盖 运行中 WAL 跨大版本",
    relevant: [{
      relPath: "wiki/topics/Long-Backup-Playbook.md",
      windowLabel: "backup-wal-negation",
      quote: "重要限制：恢复快照时禁止覆盖仍在运行中的 WAL 文件，且不支持跨大版本跳过迁移。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/SQLite-WAL-Isolation.md", reason: "Covers WAL concurrency, not backup restore prohibition" },
      { relPath: "wiki/topics/Obsidian-Conflict-Copy.md", reason: "Mentions prohibiting overwrites of raw archives, not WAL restore" },
    ],
  },

  {
    id: "b02-q25",
    split: "dev",
    mode: "manual",
    category: "near_concept",
    query: "PostgreSQL 可串行化 回滚 重试",
    relevant: [{
      relPath: "wiki/topics/Postgres-Serializable-Isolation.md",
      windowLabel: "pg-ssi-retry",
      quote: "当并发事务无法排成等价串行顺序时，数据库会主动回滚其中一个事务并要求应用层完整重试。",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["PostgreSQL", "可串行化"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/SQLite-WAL-Isolation.md", reason: "Near concept: SQLite WAL rather than PostgreSQL SSI" },
    ],
  },
  {
    id: "b02-q26",
    split: "dev",
    mode: "manual",
    category: "near_concept",
    query: "SQLite 单写者 foreign_keys 启用",
    relevant: [{
      relPath: "wiki/topics/SQLite-WAL-Isolation.md",
      windowLabel: "sqlite-fk",
      quote: "每个连接打开后必须显式启用 foreign_keys=ON 以保证外键完整性。",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["SQLite"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Postgres-Serializable-Isolation.md", reason: "Near concept: mentions single-writer lock only in contrast to PostgreSQL SSI" },
    ],
  },
  {
    id: "b02-q27",
    split: "holdout",
    mode: "manual",
    category: "near_concept",
    query: "提案 SUPERSEDED 旧待审 失效",
    relevant: [{
      relPath: "wiki/topics/Wiki-Proposal-Lifecycle.md",
      windowLabel: "proposal-superseded",
      quote: "旧待审提案在同一事务内标记为 SUPERSEDED 且原有批准立即失效。",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["提案"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Obsidian-Conflict-Copy.md", reason: "Covers file conflict copy, not SUPERSEDED revision state" },
    ],
  },

  {
    id: "b02-q28",
    split: "dev",
    mode: "manual",
    category: "repeated_quote",
    query: "Supports Linux 2.0 arm64",
    relevant: [{
      relPath: "wiki/topics/Repeated-Quote-Audit.md",
      windowLabel: "supports-linux-v2",
      quote: "Supports Linux. 新增 arm64 且不再支持 32 位。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
      occurrence: 0,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Mentions Linux runtime pinning, not Repeated-Quote-Audit 2.0 arm64 support" },
      { relPath: "wiki/topics/Wechat-CI-Flow.md", reason: "Mentions Linux CI, not Repeated-Quote-Audit 2.0 arm64 support" },
      { relPath: "wiki/topics/Long-Quartz-Manual.md", reason: "Mentions Quartz 2.0, not Repeated-Quote-Audit 2.0 arm64 support" },
    ],
  },
  {
    id: "b02-q29",
    split: "holdout",
    mode: "manual",
    category: "repeated_quote",
    query: "Supports Linux 1.0 x86_64 基线",
    relevant: [{
      relPath: "wiki/topics/Repeated-Quote-Audit.md",
      windowLabel: "supports-linux-v1",
      quote: "Supports Linux. 仅限 x86_64 平台。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
      occurrence: 0,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Mentions Linux version pinning, not 1.0 x86_64 baseline quote" },
      { relPath: "wiki/topics/Wechat-CI-Flow.md", reason: "Mentions Linux CI, not 1.0 x86_64 baseline quote" },
    ],
  },

  {
    id: "b02-q30",
    split: "dev",
    mode: "manual",
    category: "markdown_structure",
    query: "FTS5_BM25_WEIGHT 表格权重",
    relevant: [{
      relPath: "wiki/topics/Markdown-Structure-Guide.md",
      windowLabel: "md-table-row",
      quote: "| FTS5_BM25_WEIGHT | title=4, body=1 | 表格权重优先标题命中 |",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Discusses PageRank search ordering, not FTS5 BM25 table weights" },
    ],
  },
  {
    id: "b02-q31",
    split: "dev",
    mode: "manual",
    category: "markdown_structure",
    query: "chunkBoundary fence 代码块",
    relevant: [{
      relPath: "wiki/topics/Markdown-Structure-Guide.md",
      windowLabel: "md-code-fence",
      quote: 'export const chunkBoundary = "fence";',
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["代码块"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Go-Runtime.md", reason: "Toolchain programming note, not Markdown code fence chunking config" },
    ],
  },
  {
    id: "b02-q32",
    split: "holdout",
    mode: "manual",
    category: "markdown_structure",
    query: "标题路径 引用块 否定前提",
    relevant: [{
      relPath: "wiki/topics/Markdown-Structure-Guide.md",
      windowLabel: "md-blockquote",
      quote: "> 标题路径与引用块边界必须保持完整，不能把否定前提截断在窗口之外。",
      supportRole: "direct_answer",
      titleMatchesQuery: false,
    }],
    validNegatives: [
      { relPath: "wiki/topics/Repeated-Quote-Audit.md", reason: "Mentions heading path for repeated quotes, not blockquote negation boundary" },
    ],
  },

  {
    id: "b02-q33",
    split: "dev",
    mode: "manual",
    category: "multi_candidate",
    query: "微美元 预算 结算 审计",
    relevant: [
      {
        relPath: "wiki/topics/Audit-Log-Retention.md",
        windowLabel: "audit-budget-settlement",
        quote: "审计事件表记录每次预算预留、微美元结算与拒绝原因",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["审计"],
      },
      {
        relPath: "wiki/topics/Budget-Three-Pool.md",
        windowLabel: "budget-three-pool",
        quote: "宿主以整数微美元核算单任务、当日与全局三池预算",
        supportRole: "background",
        titleMatchesQuery: true,
        titleMatchTokens: ["微美元", "预算"],
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/CrossLang-Caching.md", reason: "Mentions settled microdollars in cache stats panel, not three-pool budget and audit log retention" },
    ],
  },
  {
    id: "b02-q34",
    split: "dev",
    mode: "manual",
    category: "multi_candidate",
    query: "冲突副本 原子写 提案 基线",
    relevant: [
      {
        relPath: "wiki/topics/Obsidian-Conflict-Copy.md",
        windowLabel: "conflict-copy-cas",
        quote: "正式概念页写入前核对 expectedBaseSha256",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["冲突副本", "原子写"],
      },
      {
        relPath: "wiki/topics/Wiki-Proposal-Lifecycle.md",
        windowLabel: "proposal-base-check",
        quote: "批准动作必须校验目标路径、基线指纹与候选内容指纹一致。",
        supportRole: "background",
        titleMatchesQuery: true,
        titleMatchTokens: ["提案"],
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Repeated-Quote-Audit.md", reason: "Contains '基线', unrelated to Obsidian conflict copies or atomic writes" },
      { relPath: "wiki/topics/Wechat-CI-Flow.md", reason: "Contains '冲突' about evaluation false positives, not Obsidian conflict copies" },
    ],
  },
  {
    id: "b02-q35",
    split: "holdout",
    mode: "manual",
    category: "multi_candidate",
    query: "并发 隔离 持久化 数据库",
    relevant: [
      {
        relPath: "wiki/topics/SQLite-WAL-Isolation.md",
        windowLabel: "db-sqlite-wal",
        quote: "多个读事务可以并发执行",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["并发", "隔离"],
      },
      {
        relPath: "wiki/topics/Postgres-Serializable-Isolation.md",
        windowLabel: "db-pg-ssi",
        quote: "PostgreSQL 的 Serializable 隔离级别基于 SSI 检测读写依赖环。",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["隔离"],
      },
      {
        relPath: "wiki/topics/Redis-Persistence.md",
        windowLabel: "db-redis-persist",
        quote: "Redis 提供 RDB 快照与 AOF 追加日志两种持久化机制。",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["持久化"],
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Mentions database schema version in backup checklist, not database concurrency/isolation/persistence trade-offs" },
      { relPath: "wiki/topics/Go-Runtime.md", reason: "Covers Go goroutine concurrency, not database concurrency/isolation/persistence" },
    ],
  },

  {
    id: "b02-q36",
    split: "dev",
    mode: "manual",
    category: "cross_language",
    query: "paired backup crash recovery",
    relevant: [
      {
        relPath: "wiki/topics/CrossLang-Recovery.md",
        windowLabel: "en-paired-backup",
        quote: "Paired backup and crash recovery verify manifest digests before restoring aegis-gov.sqlite",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["Paired Backup", "Crash Recovery"],
      },
      {
        relPath: "wiki/topics/Long-Backup-Playbook.md",
        windowLabel: "zh-paired-backup",
        quote: "配对备份需要同时保存宿主治理库与执行轨迹校验标识",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Obsidian-Conflict-Copy.md", reason: "Handles file write conflicts, not paired backup and crash recovery" },
      { relPath: "wiki/topics/Redis-Persistence.md", reason: "Covers Redis recovery window, not host paired backup" },
    ],
  },
  {
    id: "b02-q37",
    split: "dev",
    mode: "manual",
    category: "cross_language",
    query: "配对备份 崩溃恢复 引擎不可用",
    relevant: [
      {
        relPath: "wiki/topics/CrossLang-Recovery.md",
        windowLabel: "en-engine-unavailable",
        quote: "Host governance records and Obsidian markdown notes remain recoverable even when the execution engine database is unavailable.",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
      {
        relPath: "wiki/topics/Long-Backup-Playbook.md",
        windowLabel: "zh-backup-overview",
        quote: "配对备份需要同时保存宿主治理库与执行轨迹校验标识",
        supportRole: "background",
        titleMatchesQuery: true,
        titleMatchTokens: ["配对备份"],
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Mentions execution layer version pinning, not engine-unavailable crash recovery" },
      { relPath: "wiki/topics/Obsidian-Conflict-Copy.md", reason: "Covers conflict copies rather than engine-unavailable recovery" },
    ],
  },
  {
    id: "b02-q38",
    split: "holdout",
    mode: "manual",
    category: "cross_language",
    query: "prompt cache prefix stability cost",
    relevant: [{
      relPath: "wiki/topics/CrossLang-Caching.md",
      windowLabel: "en-cache-stability",
      quote: "Keeping prefix stability high increases cache_read_tokens and lowers average cost per article.",
      supportRole: "direct_answer",
      titleMatchesQuery: true,
      titleMatchTokens: ["Prompt Cache"],
    }],
    validNegatives: [
      { relPath: "wiki/topics/Audit-Log-Retention.md", reason: "Discusses cost audit logging in Chinese, not prefix stability optimization" },
    ],
  },

  {
    id: "b02-q39",
    split: "dev",
    mode: "manual",
    category: "skim_real_content",
    query: "skim headings dense technical papers",
    relevant: [
      {
        relPath: "wiki/topics/English-Skim.md",
        windowLabel: "skim-headings-en",
        quote: "Skim the headings first before studying dense technical papers.",
        supportRole: "direct_answer",
        titleMatchesQuery: false,
      },
      {
        relPath: "wiki/topics/Skim-Reading-Strategy.md",
        windowLabel: "skim-pass-en",
        quote: "Use a structured skim pass to inspect abstract, headings, and benchmark tables in under three minutes.",
        supportRole: "background",
        titleMatchesQuery: true,
        titleMatchTokens: ["Skim"],
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Markdown-Structure-Guide.md", reason: "Covers Markdown heading/table indexing, not skimming English papers" },
    ],
  },
  {
    id: "b02-q40",
    split: "holdout",
    mode: "related",
    category: "skim_real_content",
    query: "英文论文 skim 速读方法",
    relevant: [
      {
        relPath: "wiki/topics/Skim-Reading-Strategy.md",
        windowLabel: "skim-method-zh",
        quote: "英文论文 skim 速读方法强调先识别适用范围与反例",
        supportRole: "direct_answer",
        titleMatchesQuery: true,
        titleMatchTokens: ["Skim"],
      },
      {
        relPath: "wiki/topics/English-Skim.md",
        windowLabel: "skim-headings-zh",
        quote: "先 skim 标题、图表与结论段",
        supportRole: "background",
        titleMatchesQuery: true,
        titleMatchTokens: ["英文", "速读"],
      },
    ],
    validNegatives: [
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Mentions papers ('论文') about Google search, not English paper skimming" },
    ],
  },

  {
    id: "b02-q41",
    split: "dev",
    mode: "manual",
    category: "unanswerable",
    query: "Kubernetes Helm Chart 自动扩缩容",
    relevant: [],
    validNegatives: [
      { relPath: "wiki/topics/Long-Quartz-Manual.md", reason: "Lexical overlap '自动' in '自动同步', unrelated to Kubernetes autoscaling" },
    ],
  },
  {
    id: "b02-q42",
    split: "dev",
    mode: "manual",
    category: "unanswerable",
    query: "Rust Tokio 异步运行时调度",
    relevant: [],
    validNegatives: [
      { relPath: "wiki/topics/Version-Pinning.md", reason: "Lexical overlap '运行时', unrelated to Rust Tokio async runtime" },
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Lexical overlap '运行时', unrelated to Rust Tokio async runtime" },
      { relPath: "wiki/topics/Long-Backup-Playbook.md", reason: "Lexical overlap '运行时', unrelated to Rust Tokio async runtime" },
      { relPath: "wiki/topics/Go-Runtime.md", reason: "Covers Go concurrency runtime, not Rust Tokio" },
    ],
  },
  {
    id: "b02-q43",
    split: "dev",
    mode: "manual",
    category: "unanswerable",
    query: "GraphQL Federation 网关鉴权",
    relevant: [],
    validNegatives: [
      { relPath: "wiki/topics/DNS-Pin-SSRF.md", reason: "Covers outbound SSRF protection, not GraphQL Federation gateway auth" },
    ],
  },
  {
    id: "b02-q44",
    split: "holdout",
    mode: "manual",
    category: "unanswerable",
    query: "Kafka 分区重平衡 消费者组",
    relevant: [],
    validNegatives: [
      { relPath: "wiki/topics/Google-Search-Notes.md", reason: "Mentions index sharding, unrelated to Kafka partition rebalancing" },
      { relPath: "wiki/topics/Redis-Persistence.md", reason: "Storage persistence note, unrelated to Kafka consumer groups" },
    ],
  },
  {
    id: "b02-q45",
    split: "holdout",
    mode: "manual",
    category: "unanswerable",
    query: "WebAssembly WASI 线程模型",
    relevant: [],
    validNegatives: [
      { relPath: "wiki/topics/Go-Runtime.md", reason: "Covers Go goroutines/mutexes, not WebAssembly WASI threading" },
    ],
  },
  {
    id: "b02-q46",
    split: "holdout",
    mode: "manual",
    category: "unanswerable",
    query: "量子退火 组合优化 退相干",
    relevant: [],
    validNegatives: [
      { relPath: "wiki/topics/CrossLang-Caching.md", reason: "Lexical overlap '优化', unrelated to quantum annealing" },
    ],
  },
];

export const B02_QUERIES: readonly B02ResolvedQuery[] = RAW_QUERIES.map((query) => {
  const relevant = query.relevant.map((spec) => resolveAnswerWindow(query.query, spec));
  const relevantPaths = new Set(relevant.map((r) => r.relPath));
  if (relevant.length > 0 && !relevant.some((r) => r.supportRole === "direct_answer")) {
    throw new Error(`Answerable query ${query.id} must have at least one direct_answer window`);
  }
  if (query.validNegatives.length === 0 && !query.noValidNegativeReason?.trim()) {
    throw new Error(`Query ${query.id} must declare validNegatives or noValidNegativeReason`);
  }
  for (const neg of query.validNegatives) {
    if (!PAGE_BY_PATH.has(neg.relPath)) {
      throw new Error(`Unknown validNegative page in ${query.id}: ${neg.relPath}`);
    }
    if (relevantPaths.has(neg.relPath)) {
      throw new Error(`validNegative overlaps relevant page in ${query.id}: ${neg.relPath}`);
    }
  }
  return { ...query, relevant };
});

export interface B02PollutionCase {
  readonly id: string;
  readonly kind: "enum_pollution" | "real_content_word";
  readonly articleTitle: string;
  readonly verdict: "must_read" | "worth_reading" | "skim" | "summary_only" | "skip";
  readonly takeaways: readonly string[];
  readonly expectedSkimPages: readonly string[];
  readonly expectedV3ReturnedPaths: readonly string[];
  readonly shouldHitSkimPages: boolean;
}

const SKIM_PAGES = [
  "wiki/topics/English-Skim.md",
  "wiki/topics/Skim-Reading-Strategy.md",
] as const;

export const B02_POLLUTION_CASES: readonly B02PollutionCase[] = [
  {
    id: "pollution-wechat-skim",
    kind: "enum_pollution",
    articleTitle: "微信 检索",
    verdict: "skim",
    takeaways: ["微信 检索"],
    expectedSkimPages: SKIM_PAGES,
    expectedV3ReturnedPaths: [
      "wiki/topics/Skim-Reading-Strategy.md",
      "wiki/topics/English-Skim.md",
    ],
    shouldHitSkimPages: false,
  },
  {
    id: "pollution-wechat-worth-reading",
    kind: "enum_pollution",
    articleTitle: "微信 检索",
    verdict: "worth_reading",
    takeaways: ["微信 检索"],
    expectedSkimPages: SKIM_PAGES,
    expectedV3ReturnedPaths: [
      "wiki/topics/Skim-Reading-Strategy.md",
    ],
    shouldHitSkimPages: false,
  },
  {
    id: "pollution-wechat-must-read",
    kind: "enum_pollution",
    articleTitle: "微信 检索",
    verdict: "must_read",
    takeaways: ["微信 检索"],
    expectedSkimPages: SKIM_PAGES,
    expectedV3ReturnedPaths: [
      "wiki/topics/Skim-Reading-Strategy.md",
      "wiki/topics/CrossLang-Caching.md",
      "wiki/topics/CrossLang-Recovery.md",
    ],
    shouldHitSkimPages: false,
  },
  {
    id: "pollution-wechat-summary-only",
    kind: "enum_pollution",
    articleTitle: "微信 检索",
    verdict: "summary_only",
    takeaways: ["微信 检索"],
    expectedSkimPages: SKIM_PAGES,
    expectedV3ReturnedPaths: [],
    shouldHitSkimPages: false,
  },
  {
    id: "pollution-wechat-skip",
    kind: "enum_pollution",
    articleTitle: "微信 检索",
    verdict: "skip",
    takeaways: ["微信 检索"],
    expectedSkimPages: SKIM_PAGES,
    expectedV3ReturnedPaths: [],
    shouldHitSkimPages: false,
  },
  {
    id: "control-real-skim-worth-reading",
    kind: "real_content_word",
    articleTitle: "英文论文 skim 速读策略",
    verdict: "worth_reading",
    takeaways: ["先 skim 标题与结论再决定是否精读"],
    expectedSkimPages: SKIM_PAGES,
    expectedV3ReturnedPaths: [
      "wiki/topics/English-Skim.md",
      "wiki/topics/Skim-Reading-Strategy.md",
    ],
    shouldHitSkimPages: true,
  },
];

export function buildV3AutoLinkQuery(input: Pick<B02PollutionCase, "articleTitle" | "verdict" | "takeaways">): string {
  const triageJson = JSON.stringify({
    verdict: input.verdict,
    readMinutes: 2,
    densityScore: 2,
    originalityScore: 2,
    takeaways: input.takeaways,
  });
  return `${input.articleTitle} ${triageJson}`;
}
