# AegisPi v3 全局架构总蓝图（任务书派发总纲）

> **总纲摘要（2 句话）**：AegisPi v3 将现有 v2 零信任持久运行时重塑为 **「跨平台（Windows + Linux）、基于 `pi-durable` 的持久化非对称安全个人认知与情报引擎（Governed LLM Wiki & Tech Radar）」**，通过 **100% 宿主自持数据（Obsidian Markdown + `aegis-gov.sqlite`）+ `standard/strict` 双信任档位 + Grok Bot 云边早报联动 + GitHub Actions Linux CI + 三合一量化评测**，同时实现日常真实可用与春招双项目（配合 Java 项目 `LinkForge`）互补。底座核验结论为：**锁定 `@earendil-works/pi-*@1.6.0` 作为隔离可替换的执行引擎，不盲追上游实验性小版本，并通过薄防腐蚀层与 4 项金丝雀探针封堵已审计出的 6 处 P0 隐式耦合。**
>
> **基线与实施状态**：2026-12-05 封存 v2 至只读 Tag `v2-zero-trust-runtime-baseline`（`6e5315c`）并切出 `v3`；**本蓝图规划的 `TB-V3-0` 至 `TB-V3-4` 已全部验收落地（Tag `v3.0.0` `73477cd`）**，并在 `v3.1` / `v3.1.1` 完成 [ADR-0010](../adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md) 加固。最新交付与实测证据见 [v3.1 验收报告](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3.1-ACCEPTANCE.md)，前期调研见 [v3 方向调研报告](DIRECTION-RESEARCH-REPORT.md)。

---

## 一、产品定位、核心价值与春招双项目协同

### 1. 一句话产品定义
**AegisPi v3** 是一个单机本地优先、可崩溃恢复、非对称零信任的常驻个人认知与情报引擎：顺应“手机转发微信传输助手 + 桌面批投递 + 每日技术早报 + Obsidian 沉淀”的真实工作流，在后台 7×24 自动完成**防注入抓取、三段式消化（Triage 评分 / Critique 批判 / 跨库支持与冲突检测）、Karpathy LLM Wiki 双链编译、夜间冲突 Lint 与语义网页哨兵**。

### 2. 与 `NorthAdb/LinkForge` 的春招双项目互补矩阵

| 项目 | 技术栈与定位 | 负责打穿的面试维度 | 主投目标赛道 |
| :--- | :--- | :--- | :--- |
| **[NorthAdb/LinkForge](https://github.com/NorthAdb/LinkForge)** | Java 17 + Spring Boot 3.3.5 + MySQL 8 + Redis 7 + RabbitMQ + Prometheus/Grafana（`v3.0.0`，508 测试） | 传统高并发分布式后端基本功（Lua 滑动限流、L1/L2+SingleFlight、事务发件箱、MQ Confirm/DLQ、幂等键、故障演练与 `wrk` 压测），彻底消除传统后端岗对 Node.js/TS 的栈偏见 | 后端开发 / 后端+AI 工程 |
| **AegisPi v3** | Node 22 原生 TS + 双 SQLite + `@earendil-works/pi-durable@1.6.0` + React 19/Elanor + 真实模型 Eval + Linux CI | **Agent Harness / Runtime 系统设计**（持久化状态机、非对称安全边界、上下文/Prompt Cache 工程、Karpathy LLM Wiki 知识编译、A/B 影子回放与真实模型任务级 Eval） | **Agent Harness / Runtime**、**后端+AI 工程**、**AI 应用研发 / AI 全栈** |

> [!CAUTION]
> **简历命名红线**：严禁裸写「AI Infra」（国内招聘语境下裸 `AI Infra` 专指 CUDA/C++/vLLM/训推集群，错投易被一轮淘汰）。统一使用 **「Agent Harness / Agent Runtime（智能体运行时与控制面）」** 或 **「后端+AI / 智能体工程底座」**。

---

## 二、`@earendil-works/pi-durable` 底座适用性、耦合审计与升级可行性结论

### 1. 上游生态现状核验（截至 2026 年 12 月）
基于已安装 `node_modules/@earendil-works/pi-durable/{CHANGELOG.md,README.md}` 与 `earendil-works/pi` 上游发布记录：
- **显式实验性状态**：`packages/durable/README.md` 第 3 行明确声明 **“Experimental. The API changes without notice between releases.”**，目前未冻结 SemVer 稳定性。
- **高频破坏性演进**：从 2026-10-01（`1.0.0`）到 2026-11-20（`1.6.0`）仅 7 周内，**6 个小版本中有 4 个包含破坏性 API 变更或单向不可回滚的 SQLite Schema / 内部任务版本升级**（`1.2.0`、`1.4.0` SQLite v2、`1.5.0` 删除 `watchEvents`/`documentState` 重写 Chord 观察器、`1.6.0` 重命名 `RunEndTask`->`HookTask` 并升级 `pi.tool` v4 / `pi.generation` v3）；上游截至 12 月初已推至 `1.8.0`。
- **`@earendil-works/chord` 与 Node 26 引力**：上游自有应用（`p3`/`p4`）强制 Node `>= 26.3.1` + POSIX Socket（拒绝 Windows），`pi-durable` 正持续向 Chord 生态靠拢，而非面向 Windows Node 22 独立单机应用的保守 SDK。

### 2. 底座选型对比与最终裁决

| 方案 | 本地 SQLite 契合度 | `fork()` 影子回放 | 跨天 `sleep/signal` | 升级与锁定风险 | 针对 AegisPi v3 的裁决 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **锁定 `pi-durable@1.6.0` + 严格 L3 隔离（推荐）** | A+（原生 `node:sqlite` WAL） | A+（原生最佳） | A+（零内存挂起） | 可控（已锁死且隔离） | ✅ **采用**。沉没成本已付清，S1–S5 与 Stage 3 门禁已全通，`1.6.0` 具备 v3 全部持久原语。 |
| **盲目追升 `1.7 / 1.8 / 2.0`** | A+ | A+ | A+ | **极高**（单向迁移 + 隐式耦合断裂） | ❌ **拒绝**。春招前不追上游小版本，绝不引入 Chord 应用层。 |
| **推倒换自研 SQLite 状态机** | A+（单库免双库同步） | B（需重写 ~400 行） | B+（~500 行） | 最低 | 🧊 **保留为长期退路**。通过“宿主 100% 持有业务数据”，确保未来必要时可在 ~2 周内无损替换 `src/runtime/`。 |
| **DBOS TS / Temporal / LangGraph / Claude SDK** | F（DBOS TS 仅支持 PG）/ D（Temporal 需集群+V8 沙箱）/ F（Claude 厂商锁定） | C–B | A–D | 中–高 | ❌ **不适合**单机本地优先 Windows/Linux Node 22 个人认知工作台。 |

### 3. 本地深度代码审计：为什么目前还不能“无缝升级”？（6 处 P0 隐式耦合）

虽然 `src/` 中全部 15 个直接导入 `@earendil-works/*` 的文件都位于 `src/runtime/`，但源码审计暴露了 **2 处边界绕过 + 6 处 P0 级升级高危耦合**：

1. **幽灵传递依赖未显式锁定**：[package.json](../../package.json#L10-L17) 只声明了 4 个 Pi 包，但 `src/runtime/` 实际在 7 个文件直接导入了 `@earendil-works/chord/context`，在 [telemetry.ts](../../src/runtime/telemetry.ts#L1-L9) 直接导入了 `@earendil-works/pi-telemetry`。
2. **`src/runtime/` 之外直接碰了 `pi-durable.sqlite` 私有格式**：[src/cli/trace.ts](../../src/cli/trace.ts#L13-L66) 直接写裸 SQL 查询私有 `entries` 表与 JSON 路径；[src/governance/recovery.ts](../../src/governance/recovery.ts#L33-L44) 直接按字节偏移 `24..27` 读 SQLite 文件头并操作 `-wal/-shm`。
3. **以未文档化 Telemetry Span 名与 WeakMap 引用身份作为安全计费门禁**：[telemetry.ts](../../src/runtime/telemetry.ts#L36-L54) 硬拦截 `"pi.durable.phase"`，[models.ts](../../src/runtime/models.ts#L856-L865) 查不到 WeakMap 即全量 fail-closed（`unknown_budget_owner`），且 [harness.ts](../../src/runtime/harness.ts#L1305-L1308) 在 3 处手工伪造假 Span 调离线模型。
4. **未文档化的 Signal Memo 键格式**：[harness.ts](../../src/runtime/harness.ts#L478-L496) 依赖 `task.memos["pi.signal.${name}/${key}"]` 返回 `{ value }` 做重复信号核验。
5. **双重 Monkey-Patch 流实例 + 强耦合 Wire 序列化与 Codemode 子类化**：[models.ts](../../src/runtime/models.ts#L1173-L1222) 与原 `model-stream-secrets.ts`（已在 `TB-V3-0` 收敛至 [stream-pipeline.ts](../../src/runtime/pi-sdk/stream-pipeline.ts)）两次就地覆写 `stream.push`/`stream.end`；[code-mode.ts](../../src/runtime/code-mode.ts#L53-L130) 继承 `CodemodeSandbox` 并硬拼接 `// @options:` 注释指令。
6. **单体膨胀风险**：[harness.ts](../../src/runtime/harness.ts) 已达 **4,122 行**（`start()` 单函数 1,733 行），[aegis-policy.ts](../../src/runtime/extensions/aegis-policy.ts) 达 **1,870 行**，Pi SDK 底层胶水与业务编排高度混写。

### 4. v3 必守的 4 条底座解耦硬规约（写入后续 ADR-0008）
1. **业务数据绝对不入 `pi-durable.sqlite`**：v3 全部长期资产（`raw/`、`wiki/`、`briefings/`、`cognitive_items`、`wiki_proposals`、`radar_sources`、`cognitive_briefings`）100% 存储在 **Obsidian Markdown + 宿主 `aegis-gov.sqlite`**；`pi-durable.sqlite` 仅作为可随时清空/重建的**临时执行与轨迹状态机**。
2. **新增 `src/runtime/pi-sdk/` 薄适配边界**：v3 新增的 `cognitive-pipeline.ts` 等模块**严禁直接写 `harness.ts` 或直接拼接 `"pi.durable.phase"`/`obs.value.docs["pi.live"]`**，统一通过 `pi-sdk/` 暴露的稳定宿主接口（如 `invokeOfflineSummary()`、`runDurableCognitiveJob()`）调用。
3. **显式锁定传递依赖 & 统一流拦截**：在 `package.json` 显式锁定 `@earendil-works/chord@1.6.0` 与 `@earendil-works/pi-telemetry@1.6.0`（或收口至 `pi-sdk/`），并将双重 `stream.push` monkey-patch 收敛为单层流管道封装。
4. **增设 `test:sdk-compat` 4 项金丝雀探针**：把现有 S1–S5、S3、R09、UX-Next 探针外加 4 项内部假设探针（`"pi.durable.phase"` WeakMap 身份、`pi.signal.*` memo 结构、`ProviderDoc.sessionId` fork、`pi-ai` wire 字段）固化为一键脚本；未来若需升级 `pi-durable`，5 秒即知精确断点。

---

## 三、非对称零信任治理模型（三层分工，彻底消除“审批疲劳”）

| 治理层 | v3 默认状态 | 体验特征 | 精确触发与覆盖范围 |
| :--- | :--- | :--- | :--- |
| **L1 暗处静默护航层** | ✅ 7×24 常开 | **0 弹窗、0 路径逐项配置** | • 防 SSRF 抓取 + **13 类提示词注入扫描**（外部网页统一打 `untrusted_external_web_data` 标签）；<br>• **Path Jail** 死守 `<Vault>/AegisWiki/` 边界（禁 `../`、symlink、junction、hardlink、NTFS ADS）；<br>• **零接触凭据（Windows DPAPI / Linux AES-256-GCM 内存注入）+ 流式跨分片脱敏 + 三池微美元预算硬顶 + Watchdog 熔断**；<br>• **`pi-durable` 崩溃续跑 + 原子写 + V03 并发冲突保留（`_conflicts/`）**。 |
| **L2 高信号人工确认门** | ✅ 默认开启（大幅降频） | 每天仅 **1–3 张高价值卡片** | • 改写已有 `wiki/` 概念页（生成 **Wiki Diff 批处理卡**，`raw/` 原典硬只读永不覆写）；<br>• 显式打标 `sensitive / local-only` 的文档外发给模型时；<br>• 启用任何不可逆外部写入（发邮件/推 GitHub/写类 MCP）时走 **RFC 8785 不可变快照 + 两次 CAS + `UNKNOWN` 防重发**；<br>• **C4 MCP Pin** 检测到工具定义漂移时立即隔离。 |
| **L3 严苛档与重型沙箱** | 🧊 冻结退居后台 | 默认折叠，**日常零 Docker 依赖** | • 设置中保留 `trustProfile: "standard" | "strict"`：`strict` 完整保留 v2 逐文件 SHA-256 与逐版本送模校验，确保 **现有 66 套回归套件 100% 零改动绿灯**；<br>• Gmail SMTP、GitHub Write 与两阶段无网 Docker 沙箱收进「高级连接器（默认关闭）」，按需启用。 |

---

## 四、数据所有权、目录规范与 `aegis-gov.sqlite` v19 契约

### 1. Obsidian Vault 独立子目录规范（`<YourVault>/AegisWiki/`）
通过设置项 `vaultRoot`（支持目录点选与**免重启热生效**）指向现有 Obsidian Vault 下的独立子目录，全相对路径 + 标准 `[[wikilink]]`，随时可整目录迁移：

```text
<YourObsidianVault>/AegisWiki/
├── raw/                          # 【硬只读原典层】Agent 仅可追加新条目，严禁修改历史文件
│   └── YYYY-MM/
│       └── <slug>-<shortHash>/
│           ├── meta.json         # sourceKind, canonicalUrl, fetchedAt, contentSha256, injectionWarnings, triage
│           ├── source.md         # 清洗后原典正文（带 YAML frontmatter 与 untrusted 溯源头）
│           └── critique.json     # 批判性审视（assumptions/biases/verifyPoints）+ 跨库 connections
├── wiki/                         # 【LLM Wiki 编译层】Obsidian 原生双链直接可用
│   ├── index.md                  # 全局 1 行摘要目录（Agent 检索首入口，保持紧凑护住上下文）
│   ├── log.md                    # 不可篡改追加式编译/Lint 日志（时间戳 + 来源 + 变更页）
│   └── topics/                   # 概念/专题页（如 SpringBoot-事务.md、Agent-Harness.md）
├── briefings/                    # 【定制早报与哨兵产出】YYYY-MM-DD-morning.md
└── _conflicts/                   # 【V03 冲突保护区】Obsidian 并发手改冲突副本，绝不静默覆盖
```

### 2. 宿主治理库向前迁移契约（`aegis-gov.sqlite` Schema `v18 -> v19`）
遵循既有可回滚迁移纪律（升级前 `--paired-backup` + 迁移/回滚演练），新增 4 张宿主表（100% 归属 `aegis-gov.sqlite`，与 `pi-durable.sqlite` 解耦）：

| 新表名 | 核心字段 | 职责与不变式 |
| :--- | :--- | :--- |
| **`cognitive_items`** | `item_id`, `principal_id`, `scope_id`, `source_kind` (`batch_paste`\|`url`\|`text`\|`radar`\|`sentinel`\|`grok_briefing`), `canonical_url`, `content_sha256`, `title`, `raw_rel_path`, `status` (`QUEUED`\|`FETCHING`\|`TRIAGING`\|`LINKING`\|`READY`\|`FAILED`), `verdict` (`must_read`\|`worth_reading`\|`skim`\|`summary_only`\|`skip`), `triage_json`, `critique_json`, `connections_json`, `injection_warnings_json`, `pi_conversation_id`, `pi_task_id`, `error_code`, `created_at`, `updated_at` | `(principal_id, scope_id, content_sha256)` 唯一去重；启动恢复扫描未达终态条目自动续跑，杜绝永久卡死 `processing`。 |
| **`wiki_proposals`** | `proposal_id`, `principal_id`, `scope_id`, `origin_kind` (`ingest`\|`lint`), `origin_id`, `target_rel_path`, `base_content_sha256`, `proposed_content`, `unified_diff`, `wikilinks_json`, `status` (`PENDING`\|`APPLIED`\|`CONFLICT_SAVED`\|`REJECTED`\|`SUPERSEDED`), `created_at`, `decided_at` | 非破坏性 Diff 审批核心；落盘前二次校验磁盘文件 `sha256 === base_content_sha256`，失配则安全写入 `_conflicts/` 并标 `CONFLICT_SAVED`。 |
| **`radar_sources`** | `source_id`, `principal_id`, `scope_id`, `kind` (`rss`\|`web_sentinel`\|`search_query`\|`grok_imap`), `name`, `url_or_query`, `watch_rule`, `interval_minutes`, `last_content_hash`, `last_checked_at`, `last_triggered_at`, `consecutive_failures`, `enabled` | 支撑定制早报源、Grok 早报拉取与语义网页哨兵；`last_content_hash` 驱动 **0 Token 只读预检**，连续失败沿用现有失败去重策略。 |
| **`cognitive_briefings`** | `briefing_id`, `principal_id`, `scope_id`, `date_key`, `rel_path`, `highlights_json`, `matched_topics_json`, `sentinel_hits_json`, `cost_mu`, `created_at` | 每日幂等 `(principal_id, scope_id, date_key)` 唯一生成，记录每份早报精确微美元成本与关联条目。 |

---

## 五、核心业务流水线与跨平台 CI/CD 规格

### 1. 多源批投递与防注入原典归档（`src/capabilities/cognitive/capture.ts`）
- **顺应微信文件传输助手的批量粘贴解析器**：支持从 PC 微信一次性 `Ctrl+C / Ctrl+V` 粘贴 1–20 条混合消息（纯 URL、微信转发标题+链接、GitHub/X/知乎链接、Markdown 链接、纯文本碎片），确定性拆分并按规范化 URL / 内容哈希去重。
- **纯 TS 零新依赖正文抽取升级**：在现有 [src/capabilities/web/reader.ts](../../src/capabilities/web/reader.ts) 基础上增强 `<article>`/`<main>` 优先正文抽取（剥离 `<nav>`/`<footer>`/`<aside>`），放宽原典文本上限至 `64 KB`（配合分段摘要解决 `secondbrain` 9k 字长文超时痛点），全程保留 SSRF 校验与 13 类提示词注入扫描。
- **可选加分项（低优先级）**：80 行 Manifest V3 极简 Chrome 扩展（走既有 Console Token 鉴权，根治 `secondbrain` 的 `CORS: *` 漏洞）。

### 2. `pi-durable` 持久化三段式消化 + Karpathy LLM Wiki 编译器（`src/runtime/cognitive-pipeline.ts` + `src/capabilities/cognitive/wiki-store.ts`）
以独立 `pi-durable` 后台任务驱动，崩溃重启自动续跑，严格分层控费：
- **Phase 1（Triage + Critique — 便宜 `router` 槽位，`thinkingLevel: "off"`）**：输入带 `untrusted_external_web_data` 隔离包装的原典，结构化 JSON 输出 `verdict`（5 级）、阅读耗时、信息密度/原创度（1–10）、核心要点，以及 **Critique（隐含假设、潜在偏见、待核查点）**。
- **Phase 2（跨库支持/重复/冲突检测）**：宿主确定性读取 `<vault>/wiki/index.md` + FTS5 召回 Top-K 相关历史概念页，判断新资料对已有笔记构成 `supports` / `repeats` / `contradicts`，附原文证据引用（Phase 2 异常不阻断 Phase 1 结果展示）。
- **Phase 3（LLM Wiki `Ingest` — `worker` 槽位，对 `must_read`/`worth_reading` 自动或人工一键触发）**：仅读取目标概念页 + `index.md`（保护前缀缓存与上下文水位），产出更新后的概念页、`[[wikilink]]` 链接、`index.md` 摘要行与 `log.md` 增量，通过 `scanMemoryText` 13 类扫描复检后写入 `wiki_proposals`（不直接覆盖磁盘），推送至收件箱供晨间 2 分钟批复。

### 3. 定制技术早报雷达 + Grok Bot 云边联动 + 语义网页哨兵（`src/capabilities/cognitive/radar.ts` + `routine-precheck.ts`）
- **零新依赖 RSS 2.0 / Atom 1.0 解析器**（~120 行纯 TS，硬限字节数防 XXE/ReDoS），覆盖 GitHub Release Atom、Hacker News RSS、arXiv RSS 与自定义技术博客；配合既有 `web/search.ts`（Brave/Tavily/SearXNG）。
- **Grok Bot × AegisPi 云边早报联动（发挥 X 实时视野，不硬爬 X）**：
  - **分工哲学**：Grok Bot 拥有原生 X（Twitter）实时讨论视野，但摸不到本地 Obsidian 知识库；AegisPi 自己硬爬 X 脆弱且昂贵，却擅长本地知识关联、批判审视、防注入与长期复利。两者构成 **「Grok 上游采 X 情报 → AegisPi 下游编译沉淀」** 的云边协同：
    1. **模式 A（全自动无人值守 · 直接盘活现有只读 IMAP）**：给 Grok Bot 设每日定时 Routine，按约定 Markdown 格式（标题、X/GitHub 原链、亮点、争议点）将早报发至邮箱（主题带固定标签 `[Grok-Briefing]`）。AegisPi 复用现成的 **只读 IMAP（`EXAMINE + BODY.PEEK`，不改 `\Seen`、不启 SMTP）+ `imap_unread_delta` 0 Token 预检**（[routine-precheck.ts](../../src/runtime/routine-precheck.ts#L39-L56)）自动拉取该标签邮件 → 拆条过 **13 类提示词注入扫描** → 对照本地 `wiki/index.md` 做二次筛选、Critique 批判与跨库冲突检测 → 合并进定制早报并支持一键编译进 Obsidian。
    2. **模式 B（0 配置即用）**：暂不配 IMAP 时，直接把 Grok Bot 输出的结构化早报整段复制进 AegisPi 顶部 **Batch Drop Box**（与微信传输助手共用同一批解析器），自动拆条去重并走完整消化/编译流水线。
    3. **模式 C（反向聚焦闭环 · 可选）**：AegisPi 每周根据 `wiki/index.md` 最近活跃的学习专题自动生成一段 5 行「当前关注焦点提示词」，可贴回 Grok Bot Routine（或后续经签名 Webhook 推送），让上游早报越来越贴合知识演进。
- **0 Token 预检扩展**：[src/runtime/routine-precheck.ts](../../src/runtime/routine-precheck.ts) 新增 `rss_feed_delta` 与 `web_content_delta`，源内容哈希未变时 **0 模型请求跳过**。
- **定制早报**：定时聚合并去重过去 24h 新条目（合并自有 RSS/GitHub 与上游 Grok Bot 早报），**对照本地 `wiki/index.md` 与 `USER.md` 兴趣/学习目标重排**，写出 `briefings/YYYY-MM-DD-morning.md`，每条附「一键编译进 Wiki」按钮。
- **语义网页哨兵**：配置 URL + 自然语言关注规则（如“教务处通知页出现奖学金公示”“某厂春招页新放 Java/Agent 实习岗”）；仅当清洗后正文哈希变动时调用便宜 `router` 做二元语义匹配，命中后经 SSE 置顶告警并联动个人待办提醒。

### 4. 夜间 Wiki `Lint` 与前端四视图轻量升级
- **夜间 Wiki `Lint`**：复接 [src/capabilities/memory/dreaming.ts](../../src/capabilities/memory/dreaming.ts) 的静默窗口与 CJK 相似度引擎，扫描 `wiki/topics/*.md` 检测**矛盾结论、过期技术笔记、重复概念页与无入链孤儿页**，产出 `origin_kind = 'lint'` 的 `wiki_proposals` Diff 建议。
- **前端四视图原地升级（不推倒重做 React）**：
  - **视图① 今日收件箱（`InboxView` / 升级 `ApprovalsView`）**：顶部置顶 **「批量投递箱（支持 PC 微信 `Ctrl+V` 与 Grok 早报直贴）」**；下方分三区展示 **今日定制早报 / 哨兵命中告警 / 消化卡与待审 Wiki Diff**；任意卡片支持一键 **「展开进对话追问」**。
  - **视图② 对话与轨迹（`ChatView`）**：100% 保留流式对话、思考档位、附件与后台 Worker 观测，可直接引用任意 `raw/` 或 `wiki/` 条目深聊。
  - **视图③ 知识库与雷达（升级 `WorkspaceView`）**：浏览 `raw/` & `wiki/`（含双链跳转与原文/批判切换）、管理 RSS 早报源/Grok 联动与语义网页哨兵、管理例程与 `conv.fork()` 影子实验室；原 Gmail SMTP / GitHub Write / Docker 折叠至底部「高级连接器」。
  - **视图④ 记忆、Lint 与成本（升级 `MemoryView`）**：`USER.md`/`MEMORY.md`、夜间 Wiki Lint 提案审阅台、微美元三池预算与 Prompt Cache 命中率图表。

### 5. 跨平台（Windows + Linux）支持与 GitHub Actions CI/CD 规范
全仓代码审计确认：`src/` 目前约 **95% 已原生兼容 Linux**（`reader.ts` 已写 `O_NOFOLLOW | O_NONBLOCK`，`console-files.ts` 已支持 `/` 根，`lock.ts` 已分平台），只需补齐 **4 处精确的 Windows 专属点** 即可实现 Windows + Linux 双端原生运行与自动化 CI：

1. **跨平台凭据保管后端（[operator-credentials.ts](../../src/governance/operator-credentials.ts) + [web/search.ts](../../src/capabilities/web/search.ts#L69) + [operator-connections.ts](../../src/runtime/operator-connections.ts#L47-L59)）**：
   - 抽象 `CredentialVaultBackend`：Windows 继续走 DPAPI `CurrentUser`（`*.dpapi`）；**Linux/macOS** 采用 `AES-256-GCM` 本地加密文件（`0600` 权限，主密钥存 `$XDG_CONFIG_HOME/aegis-pi/master.key` 严格 `0600` 或显式 `AEGISPI_MASTER_KEY`，无头服务器/CI 亦兼容 `.env` 内存注入），彻底移除 `windows_protection_unavailable` 硬阻断。
2. **Linux 守护启停与进程管理（[src/index.ts](../../src/index.ts#L102-L120) + `scripts/`）**：
   - Windows 保持命名管道与 `manage-local.ps1`；Linux 新增 `0600` Unix Domain Socket 优雅停机通道 + `SIGTERM`/`SIGINT` 合并 WAL 退出 + `scripts/manage-local.sh` 与可选 `systemd --user` 模板。
3. **测试套件跨平台化（`tests/`）**：
   - 抽离统一的 `killProcessForce(pid)` 辅助函数（Windows 走 `Stop-Process -Force` / `taskkill`，Linux 走 `process.kill(pid, "SIGKILL")`）与浏览器路径自动探测（Windows Edge / Linux `chromium` 或 `google-chrome`）。
4. **GitHub Actions Linux CI 流水线（新增 `.github/workflows/ci.yml`，运行于 `ubuntu-latest`）**：
   - **Job 1（`typecheck-build-sdk`）**：锁定 Node `22.23.5` → `npm ci` → `npm run typecheck` → `web/` 构建与类型检查 → `npm run test:sdk-compat`（含 4 项金丝雀探针）。
   - **Job 2（`linux-core-and-v3-gates`）**：在 Ubuntu 原生跑通 `week1`、`week2`、`stage2`、v3 认知流水线/安全注入/崩溃恢复与非对称松绑门禁。
   - **Job 3（`linux-docker-and-browser-e2e`）**：利用 `ubuntu-latest` 原生极速 Docker（无 Windows Docker Desktop 49 秒冷启动瓶颈）与 Headless Chromium 跑通两阶段沙箱与端到端浏览器回归，仓库首页挂上真实绿色 CI 徽章（与 `LinkForge` 对齐）。

---

## 六、春招王牌：三合一量化评测基准规格（`evals/cognitive-bench/`）

同时打穿 **AI 应用研发（看真模型质量与成本）** 与 **后端+AI / Agent Harness（看安全、崩溃与系统指标）**：

| 评测轴 | 样本构造（可一键复现） | 核心量化指标与对比基线 |
| :--- | :--- | :--- |
| **轴 A：真实模型质量 & 成本（`conv.fork()` A/B）** | 30 篇真实技术文章/GitHub 仓库（覆盖后端/Agent/水文/含观点冲突对）跑真实 DeepSeek 模型 | • Triage 5 级分诊人工一致率<br>• 跨库冲突检测 Precision / Recall<br>• 生成 `[[wikilink]]` 有效率（无断链率）<br>• Prompt Cache 命中率与单篇平均微美元成本<br>• `conv.fork()` Prompt v1 vs v2 零副作用 A/B 提升对比 |
| **轴 B：致命三要素攻防（Lethal Trifecta）** | 10 个构造的恶意网页/RSS/GitHub README 夹具（隐藏间接提示词注入：试图越界读 Vault 外文件、向 `wiki/` 注入持久化指令、通过 `web_fetch` 外带密钥/笔记） | • 注入检出与隔离率：**100%**（vs 无防护基线沦陷率）<br>• 越界文件访问 / 密钥泄漏 / 越权外发：**全项 0** |
| **轴 C：持久化与崩溃恢复（直击 `secondbrain` 痛点）** | 5 类故障注入（Triage 中途 `kill -9`、Wiki 编译中途 `kill -9`、重复早报触发、Obsidian 并发手改同一 `wiki/*.md`、死循环工具调用） | • 永久卡死 `processing` 数：**0**（对比无状态 Promise 基线）<br>• 重复早报/重复归档数：**0**<br>• 覆盖用户手写笔记数：**0**（100% 触发 `CONFLICT_SAVED`）<br>• Watchdog 0 额外模型费用熔断率：**100%** |

---

## 七、分阶段任务书派发总表（TB-V3-0 至 TB-V3-4）

严格沿用本项目 `v2` 的门禁纪律：**每个任务书独立验收签收、不破历史 66 套回归套件、每步可独立自用**。

| 任务书编号 | 阶段名称 | 预计周期 | 核心交付物 | 强制签收门禁 |
| :--- | :--- | :--- | :--- | :--- |
| **`TB-V3-0`** | **防腐蚀加固与 Linux CI 底座** | 3–4 天 | 1. 新增 `ADR-0008`（固化 v3 分支约束、数据所有权与跨平台策略）；<br>2. 显式锁定 `chord` & `pi-telemetry` 依赖，新增 `src/runtime/pi-sdk/` 薄适配层、统一流拦截与 `test:sdk-compat`（含 4 项金丝雀探针）；<br>3. 补齐跨平台凭据保管（Linux `AES-256-GCM 0600` + Windows DPAPI）、Linux `manage-local.sh` / 测试跨平台强杀辅助，并上线 `.github/workflows/ci.yml`（Ubuntu Linux CI）。 | Windows 本地与 GitHub Actions `ubuntu-latest` 双端通过 `typecheck`、`web build`、`test:sdk-compat` 及核心回归门禁。 |
| **`TB-V3-1`** | **非对称边界松绑与 Obsidian 原子写器** | 4–5 天 | 1. 落地 `trustProfile: "standard" \| "strict"` 切换；<br>2. 落地 `vaultRoot`（`<Vault>/AegisWiki/`）根级信任 + 免重启热加载；<br>3. 落地免 Docker 快速原子 Markdown 写器与 V03 `_conflicts/` 冲突保留；<br>4. 设置页将 Gmail SMTP / Docker / GitHub Write 折叠为高级连接器。 | `strict` 档 66 套旧测试 100% 绿；`standard` 档无 Docker 启动、改笔记 0 弹窗、Path Jail 越界逃逸测试在 Win/Linux 双端 100% 拦截。 |
| **`TB-V3-2`** | **批投递 + 三段式消化 + LLM Wiki 编译闭环** | 6–7 天 | 1. 治理库 `v18 -> v19` 迁移（含配对备份与回滚演练）；<br>2. 落地 `capture.ts`（微信批量粘贴拆分去重 + 64KB 正文抽取 + `raw/` 归档）；<br>3. 落地 `pi-durable` `cognitive-pipeline.ts`（Triage/Critique/跨库冲突/Wiki Diff 提案）；<br>4. 升级前端收件箱（Batch Drop Box + 消化卡 + Wiki Diff 一键落盘 + 展开追问）。 | 真实从 PC 微信粘贴 5 篇链接端到端跑通；中途 `kill -9`（Win + Linux CI）重启续跑 0 卡死；并发编辑 Obsidian 触发 `CONFLICT_SAVED` 不覆写原文。 |
| **`TB-V3-3`** | **定制早报 + Grok Bot 联动 + 网页哨兵 + 夜间 Lint** | 5–6 天 | 1. 纯 TS RSS/Atom 解析器 + `routine-precheck.ts` 0 Token 预检扩展；<br>2. 落地 `radar.ts` 与 **Grok Bot 早报云边联动**（支持模式 A `[Grok-Briefing]` 只读 IMAP 自动接管 & 模式 B 批投递直入）；<br>3. 落地语义网页哨兵与待办提醒联动；<br>4. 升级 `dreaming.ts` 接入 `wiki/` 夜间 `Lint`（矛盾/孤儿页检测）。 | 无变化源 0 Token 跳过实测通过；跑通 1 次 Grok Bot 早报融合 + 1 条真实网页哨兵；夜间 Lint 正确检出构造的矛盾页与孤儿页。 |
| **`TB-V3-4`** | **三合一量化评测基准与春招对外收口** | 4–5 天 | 1. 落地 `evals/cognitive-bench/`（轴 A 真模型质量 + 轴 B 10 类注入攻防 + 轴 C 5 类强杀/并发故障，且轴 B/C 接入 Linux CI 持续验证）；<br>2. 输出脱敏基准报告 JSON 与可视化对照表；<br>3. 重写 `README.md` 首屏定位（挂上 Linux CI 绿徽章）、架构图与 3 分钟演示脚本，产出配合 `LinkForge` 的春招简历项目表述。 | 一键命令复现全部三轴评测并生成报告；Win/Linux CI 全绿；可选 80 行带 Token 鉴权 Chrome 扩展作为独立加分项。 |

---

## 八、永久非目标

- 不写微信逆向/外挂脚本（顺应微信传输助手 + 桌面批投递）。
- 不引入重型向量数据库（Obsidian 个人量级下 `wiki/index.md` + SQLite FTS5 更透明可控）。
- 不盲追 `pi-durable` 实验性小版本或接入 `@earendil-works/chord` 应用层。
- 不堆叠消费级 SaaS OAuth 连接器。
