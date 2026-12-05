# TB-V3-2 · 批投递 + 三段式消化 + LLM Wiki 编译闭环任务书

> **阶段定位**：AegisPi v3 第 2 阶段（打通核心产品主干：PC 微信/Grok 批量粘贴 → `raw/` 不可变归档 → `pi-durable` 崩溃可恢复三段式消化 → Karpathy LLM Wiki 非破坏性 Diff 提案与一键落盘）。
> **前置依赖**：`TB-V3-1` 签收通过。
> **数据铁律**：100% 业务数据落盘在 `<Vault>/AegisWiki/` Markdown 与宿主 `aegis-gov.sqlite`（`v19`），严禁写入 `pi-durable.sqlite` 私有文档。
> **批次划分**：**单批次整体交付（Batch 3 / 5）**，内含 3 项连续工作项，一次打通从批投递到收件箱/知识库前端的完整闭环。

---

## 工作项 1 · 治理库 `v18 -> v19` 迁移与 `capture.ts`（微信批粘贴 + 64KB 正文抽取 + `raw/` 归档）

### 目标与范围
1. **宿主治理库 `v18 -> v19` 向前迁移（`src/governance/db.ts` + `src/governance/cognitive-store.ts`）**：
   - 在 `src/governance/db.ts` 中沿用 `PRAGMA user_version` + `withImmediateTx` 规范实现幂等迁移 `18 -> 19`，新增 4 张宿主表（字段与约束见总蓝图 §四.2）：
     - `cognitive_items`（`UNIQUE(principal_id, scope_id, content_sha256)`、`status` CHECK 约束、`verdict` CHECK 约束）；
     - `wiki_proposals`（`origin_kind IN ('ingest','lint')`、`status IN ('PENDING','APPLIED','CONFLICT_SAVED','REJECTED','SUPERSEDED')`）；
     - `radar_sources`（`kind IN ('rss','web_sentinel','search_query','grok_imap')`）；
     - `cognitive_briefings`（`UNIQUE(principal_id, scope_id, date_key)`）；
     - 辅助 FTS5 虚表 `wiki_pages_fts`（`trigram` 分词，索引 `wiki/topics/*.md` 标题与正文摘要，支持 CJK/英文双语精准召回，随 `wiki_proposals` 落盘与索引刷新同步更新）。
   - 新建 `src/governance/cognitive-store.ts` 封装 4 张表的 CRUD、幂等插入、状态机转换与启动未终态扫描查询。
   - 验证 `--paired-backup`、`--verify-paired-backup`、`--restore-paired-backup` 在 `v18` 升级至 `v19` 与回滚恢复全流程正常。
2. **多源批投递解析器与正文抽取升级（`src/capabilities/cognitive/capture.ts` + `src/capabilities/web/reader.ts`）**：
   - 新建 `src/capabilities/cognitive/capture.ts`：
     - **PC 微信文件传输助手批量粘贴解析器**：支持一次粘贴 1–20 条混合内容（纯 URL、微信转发多行“标题 + URL”块、GitHub/X/知乎链接、Markdown `[title](url)`、纯文本碎片、结构化多条目列表）；确定性拆分条目、规范化 URL（去 UTM/跟踪参数、统一大小写 host）、按 URL 与正文 `sha256` 双重去重；
     - **安全抓取与 `raw/` 不可变归档**：对 URL 条目调用升级后的 `web/reader.ts`（保留全部 SSRF 防护与重定向校验）抓取清洗后正文；对所有外部文本强制执行 `scanner.ts` 13 类提示词注入扫描并记录 `injectionWarnings`；通过 `vault-writer.ts` 以 `createOnly` 写入 `raw/YYYY-MM/<slug>-<shortHash>/{meta.json, source.md}`（`source.md` 附 YAML frontmatter 与 `untrusted_external_web_data` 溯源头）。
   - 升级 `src/capabilities/web/reader.ts`（纯 TS 零新依赖）：
     - 优先抽取 `<article>` / `<main>` 区块并剥离 `<nav>` / `<footer>` / `<aside>` / `<script>` / `<style>`；
     - 新增可控选项支持将原典抽取上限放宽至 `64 KB`（默认旧工具调用限额不变，避免破坏既有回归测试）。

### 新增测试
- `tests/v3/run-db-v19-migration.ts`：从 `v18` 夹具升级至 `v19`、幂等重复打开、配对备份与回滚演练、`UNIQUE` 去重与 CHECK 约束验证。
- `tests/v3/run-capture-batch.ts`：混合 12 条模拟 PC 微信粘贴文本拆分/去重、SSRF 拦截私网 URL、注入载荷打标、`raw/` 不可变归档。

---

## 工作项 2 · `pi-durable` 持久化三段式消化流水线与 Karpathy LLM Wiki 编译器

### 目标与范围
1. **Wiki 知识库读写与双链管理器（`src/capabilities/cognitive/wiki-store.ts`）**：
   - 解析/更新 `wiki/index.md`（每页 1 行紧凑摘要，护住模型上下文与 Prompt Cache）；
   - 追加 `wiki/log.md`（不可篡改追加式编译/Lint 日志，记录时间戳、来源 `raw_rel_path`、变更页列表）；
   - 同步刷新 `wiki_pages_fts`，提供 `retrieveRelatedWikiPages(query, topK)`（结合 `index.md` + FTS5 召回 Top-K 相关概念页，严格限制单次注入字符预算）；
   - 校验并计算 `unifiedDiff` 与 `[[wikilink]]` 列表；实现 `applyWikiProposal(proposalId)`（经 `vault-writer.ts` 二次校验 `base_content_sha256`，成功则更新磁盘与 `index.md`/`log.md` 并标 `APPLIED`，并发冲突则落盘 `_conflicts/` 并标 `CONFLICT_SAVED`）。
2. **`pi-durable` 持久化三段式消化编排（`src/runtime/cognitive-pipeline.ts`）**：
   - **强制经 `src/runtime/pi-sdk/` 调用**（严禁直接修改 `harness.ts` 或手工伪造 `"pi.durable.phase"` Span）：
   - **Phase 1 — Triage + Critique**（使用便宜 `router` 槽位，`thinkingLevel: "off"`，包裹 `untrusted_external_web_data` 边界）：
     - 输出严格 JSON：`verdict`（`must_read | worth_reading | skim | summary_only | skip`）、`readMinutes`、`densityScore`（1–10）、`originalityScore`（1–10）、`takeaways[]`、`critique: { assumptions[], biases[], verifyPoints[] }`；
     - 超长正文（>16KB）自动分段摘要再聚合，杜绝超时截断；
     - 落盘至 `raw/.../critique.json` 并更新 `cognitive_items` 状态为 `LINKING`。
   - **Phase 2 — 跨库支持/重复/冲突检测**：
     - 读取 `wiki/index.md` + FTS5 Top-K 相关页，判断新资料与既有概念页的关系（`supports | repeats | contradicts` + 原文证据摘录）；
     - 异常隔离：Phase 2 失败或超时仅记录告警并保留 Phase 1 成果，不阻断条目进入 `READY`。
   - **Phase 3 — Karpathy LLM Wiki `Ingest` 编译提案**（使用 `worker` 槽位；对 `must_read`/`worth_reading` 自动触发或支持用户人工一键触发）：
     - 仅喂入目标概念页（若已存在）+ `wiki/index.md` + 本条消化结果；
     - 产出更新后概念页、`index.md` 摘要行、`log.md` 增量与 `[[wikilink]]`；
     - 经 `scanMemoryText` 13 类复检通过后写入 `wiki_proposals`（状态 `PENDING`），**绝不直接覆写 `wiki/`**，并通过 SSE 推送新提案事件。
   - **崩溃自愈（Recovery）**：
     - 宿主启动时扫描 `cognitive_items` 中状态为 `QUEUED | FETCHING | TRIAGING | LINKING` 的未终态条目，自动恢复/续跑，杜绝永久卡死 `processing`。

### 新增测试
- `tests/v3/run-cognitive-pipeline.ts`（使用 `tests/fakes/fake-model-server.ts` 确定性回放，不依赖外网）：
  1. 端到端跑通 `batch_paste` 5 条混合输入 → Phase 1/2/3 → 生成 `wiki_proposals` → 一键 `apply` 落盘 `wiki/topics/*.md` + `index.md` + `log.md`；
  2. **故障注入 1**：在 Phase 1 `TRIAGING` 与 Phase 3 Wiki 编译途中各执行一次 `killProcessForce(host.pid)`，重启宿主后自动续跑至 `READY`/`PENDING`，卡死数为 `0`；
  3. **故障注入 2**：提案生成后模拟 Obsidian 手改目标 `wiki/topics/*.md`，点击 `apply` 触发 `CONFLICT_SAVED`，用户原文 0 破坏；
  4. **安全断言**：恶意网页含隐藏指令时仍标记 `untrusted_external_web_data`，且含注入指令的 Wiki 提案被复检拦截。

---

## 工作项 3 · 收件箱与知识库前端原地升级及端到端闭环

### 目标与范围
1. **后端 HTTP / SSE API（`src/web/server.ts` + `src/runtime/console-facade.ts`）**：
   - `POST /api/v3/cognitive/capture-batch`：接收批量粘贴文本，返回新建/去重条目清单并异步启动消化；
   - `GET /api/v3/cognitive/items` & `GET /api/v3/cognitive/items/:id`：分页筛选列表（按状态/`verdict`/`source_kind`）与详情（含原文、Critique、跨库关联、注入警告）；
   - `POST /api/v3/cognitive/items/:id/compile-wiki`：手动一键触发 Phase 3 编译进 Wiki；
   - `GET /api/v3/wiki/proposals`、`POST /api/v3/wiki/proposals/:id/apply`、`POST /api/v3/wiki/proposals/:id/reject`；
   - `GET /api/v3/wiki/tree` & `GET /api/v3/wiki/file?path=...`：安全只读浏览 `vaultRoot` 内 `raw/`、`wiki/`、`briefings/`、`_conflicts/`（强制 Path Jail）；
   - SSE 增量事件：`cognitive_item_updated`、`wiki_proposal_created`、`wiki_proposal_updated`。
   - 所有接口延续既有 Console Token 鉴权、Same-Origin/CSRF 保护与 Principal/Scope 隔离（彻底根治 `CORS: *`）。
2. **前端视图原地升级（不推倒重写 React）**：
   - **升级 `web/src/views/ApprovalsView.tsx`（今日收件箱 `InboxView`）**：
     - 顶部置顶 **「批量投递箱（Batch Drop Box）」**（大输入框 + 一键提交，支持直接 `Ctrl+V` PC 微信多条消息或 Grok 早报，实时显示拆分条数与消化进度）；
     - 主区清晰分栏/标签：**消化卡队列（显示 5 级 Verdict、阅读耗时、信息密度、Critique 批判、跨库支持/冲突、注入警告角标）** + **待审 Wiki Diff 卡（双栏/行内 Unified Diff 预览、一键落盘/拒绝、`CONFLICT_SAVED` 冲突提示）** + 保留既有 L2 高危操作审批卡；
     - 任意消化卡/Wiki 卡提供一键 **「展开进对话追问」**，携带只读引用上下文跳转 `ChatView`。
   - **升级 `web/src/views/WorkspaceView.tsx`（知识库视图）**：
     - 增加 `Vault` 浏览器标签，支持浏览 `raw/`、`wiki/`、`briefings/`、`_conflicts/`，支持点击 `[[wikilink]]` 页内跳转，以及原文/Critique 切换。

### 新增测试
- `tests/v3/run-inbox-e2e.ts`：覆盖鉴权拦截、批投递 API、提案审批/冲突 API、Vault Path Jail 越界 API 拒绝，以及 Headless Edge/Chromium 页面渲染与基础交互冒烟测试。

### 统一验收命令与签收标准（Batch 3）
```bash
npm run typecheck
npx --prefix web tsc -p web/tsconfig.json --noEmit
npm run build --prefix web
node tests/v3/run-db-v19-migration.ts
node tests/v3/run-capture-batch.ts
node tests/v3/run-cognitive-pipeline.ts
node tests/v3/run-inbox-e2e.ts
```
- 全部退出码为 `0`；
- `v18 -> v19` 升级与 `--paired-backup` 回滚演练通过，100% 业务数据归宿主持有不入 `pi-durable.sqlite`；
- 端到端跑通微信批粘贴 → `raw/` 不可变归档 → Triage/Critique/跨库冲突 → Wiki Diff 审批落盘；Phase 1/Phase 3 中途强杀重启 0 卡死；并发编辑 Obsidian 触发 `CONFLICT_SAVED` 不覆写原文。
