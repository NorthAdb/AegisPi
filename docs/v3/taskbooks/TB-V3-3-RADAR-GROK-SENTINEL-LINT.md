# TB-V3-3 · 定制早报 + Grok Bot 联动 + 语义网页哨兵 + 夜间 Lint 任务书

> **阶段定位**：AegisPi v3 第 3 阶段（让引擎从“被动批投递”升级为“7×24 主动情报雷达 + Grok Bot 云边协同 + 语义网页哨兵 + 夜间知识库自愈 Lint”）。
> **前置依赖**：`TB-V3-2` 签收通过。
> **批次划分**：**单批次整体交付（Batch 4 / 5）**，内含 3 项连续工作项，一次打通主动雷达、Grok 云边联动、网页哨兵与夜间 Lint。

---

## 工作项 1 · 纯 TS RSS/Atom 解析器、0 Token 预检扩展与定制早报引擎

### 目标与范围
1. **零新依赖纯 TS RSS 2.0 / Atom 1.0 解析器（`src/capabilities/cognitive/rss-parser.ts`）**：
   - 支持 RSS 2.0（`<item>`：`title`/`link`/`guid`/`pubDate`/`description`/`content:encoded`）与 Atom 1.0（`<entry>`：`title`/`link[@href]`/`id`/`updated`/`summary`/`content`），兼容 CDATA 与常见 HTML 实体解码；
   - **安全防护硬约束**：输入 XML 严格限制字节上限（默认 512 KB）、显式拒绝 `<!DOCTYPE` / `<!ENTITY`（防 XXE 与实体膨胀炸弹）、使用线性扫描或有界正则（防 ReDoS）；
   - 覆盖 GitHub Release Atom、Hacker News RSS、arXiv RSS 与常规技术博客源。
2. **0 Token 预检扩展（`src/runtime/routine-precheck.ts` + `src/capabilities/timers/routines.ts`）**：
   - 在 `RoutinePrecheckSpec` 与 `createRoutinePrecheck()` 中新增：
     - `rss_feed_delta`：拉取并解析 RSS/Atom（经既有 `web/http.ts` 防 SSRF），取规范化条目 ID/链接集合计算稳定哈希；与 `radar_sources.last_content_hash` 一致时 **0 模型请求直接跳过**；
     - `web_content_delta`：经升级后的 `web/reader.ts` 抽取清洗后正文并计算 SHA-256；内容哈希未变时 **0 模型请求直接跳过**。
   - 连续失败沿用既有失败去重策略，记录 `radar_sources.consecutive_failures`。
3. **定制技术早报引擎（`src/capabilities/cognitive/radar.ts`）**：
   - 管理 `radar_sources` 的增删改查、启停与立即拉取；
   - 聚合过去 24 小时来自 `rss` / `search_query` / `grok_briefing` 的新条目，跨源 URL 规范化去重；
   - 读取本地 `wiki/index.md` + `USER.md` 关注目标，调用 `router` 槽位做个性化相关性重排与精炼摘要；
   - **幂等生成每日早报**：以 `(principal_id, scope_id, date_key)` 唯一键落盘至 `briefings/YYYY-MM-DD-morning.md`（经 `vault-writer.ts`）并写入 `cognitive_briefings`（精确记录 `cost_mu`、关联条目与命中主题），重复触发同日早报不产生重复记录；
   - 每条早报附可一键触发 `POST /api/v3/cognitive/items/:id/compile-wiki` 的元数据引用。

### 新增测试
- `tests/v3/run-rss-and-briefing.ts`：
  1. RSS 2.0 / Atom 1.0 夹具解析 + XXE/`<!DOCTYPE`/超限 XML 拒收；
  2. 源内容未变时验证 `fake-model-server` `totalPhysicalRequests === 0`（实证 0 Token 跳过）；
  3. 重复触发同一 `date_key` 早报验证幂等性（仅 1 条 `cognitive_briefings` 记录，无重复文件）。

---

## 工作项 2 · Grok Bot 云边早报联动与语义网页哨兵

### 目标与范围
1. **Grok Bot × AegisPi 云边早报联动（`src/capabilities/cognitive/grok-bridge.ts`）**：
   - **模式 A（全自动只读 IMAP 接管）**：
     - 复用现有只读 IMAP 客户端（`src/capabilities/mail/imap-client.ts`，严格 `EXAMINE + BODY.PEEK`，不改 `\Seen`，不要求启用 SMTP）与 `imap_unread_delta` 0 Token 预检；
     - 筛选主题含固定标签 `[Grok-Briefing]` 的邮件 → 解析结构化 Markdown 条目（标题、X/GitHub 原链、亮点、争议点）→ 每条强制过 `scanner.ts` 13 类提示词注入扫描并标注 `source_kind = "grok_briefing"` → 接入三段式消化/跨库冲突检测并自动融合进当日 `briefings/YYYY-MM-DD-morning.md`。
   - **模式 B（0 配置批投递直入）**：
     - 在 `capture.ts` 批解析器中增加对 Grok Bot 结构化早报文本的自动识别，用户无需配置 IMAP 即可直接整段粘贴进顶部 Batch Drop Box，自动拆条打标 `source_kind = "grok_briefing"` 并走完整消化流水线。
   - **模式 C（可选反向聚焦闭环）**：
     - 提供只读生成端点 `GET /api/v3/radar/grok-focus-prompt`：从最近 `wiki/index.md` 与 `wiki/log.md` 提炼 5 行“当前关注焦点提示词”，供用户按需一键复制回 Grok Bot Routine（不依赖任何外部写权限）。
2. **语义网页哨兵（`src/capabilities/cognitive/sentinel.ts` + 运行时调度接入）**：
   - 支持配置 `kind = "web_sentinel"` 的 `radar_sources`（目标 URL + 自然语言 `watch_rule` + 轮询间隔）；
   - 先走 `web_content_delta` **0 Token 正文哈希预检**；仅当正文哈希变化时，包裹 `untrusted_external_web_data` 标签调用便宜 `router` 槽位（`thinkingLevel: "off"`）做二元语义匹配（`{ matched: boolean, confidence, reason, evidenceQuote }`）；
   - 命中后：
     1. 写入 `cognitive_items`（`source_kind = "sentinel"`）并记录 `last_triggered_at`；
     2. 经 SSE 推送置顶哨兵告警事件；
     3. 自动联动 `src/governance/todos.ts` 创建一条带来源链接的个人待办提醒（幂等去重，防同一变更反复刷屏）。

### 新增测试
- `tests/v3/run-radar-grok-sentinel.ts`：
  1. 模拟 `[Grok-Briefing]` 只读 IMAP 邮件（验证 `EXAMINE + BODY.PEEK` 不改已读状态）与模式 B 直接粘贴双路径；
  2. 含隐藏提示词注入的恶意 Grok 转发条目被 13 类扫描检出并隔离；
  3. 网页哨兵：首轮抓基线 → 无变化轮次 **0 次模型调用** → 变更含目标关键词（如“2027 春招 Agent 实习岗位开放”）触发 `matched: true`、SSE 告警与个人待办创建，且重复轮询不重复建待办。

---

## 工作项 3 · 夜间 Wiki `Lint`（复接 `dreaming.ts`）与前端雷达/哨兵/Lint/成本视图升级

### 目标与范围
1. **夜间 Wiki `Lint`（`src/capabilities/cognitive/wiki-lint.ts` + 接入 `src/capabilities/memory/dreaming.ts` 静默窗口）**：
   - 复用 `dreaming.ts` 的静默窗口调度与 CJK 相似度引擎，扫描 `<vaultRoot>/wiki/topics/*.md`、`wiki/index.md` 与 `wiki/log.md`；
   - 检测 4 类知识库腐化问题：
     1. **孤儿页（Orphan）**：无任何其他页 `[[wikilink]]` 入链且不在 `index.md` 活跃区；
     2. **断链（Broken Wikilink）**：页面引用的 `[[Target]]` 在 `wiki/topics/` 不存在；
     3. **高相似重复概念页（Duplicate）**：CJK/Token 相似度超阈值；
     4. **潜在矛盾或过期结论（Contradiction / Stale）**：高相似主题页经便宜模型核查发现结论冲突或超期未核验。
   - 所有修复建议严格以 `origin_kind = "lint"` 写入 `wiki_proposals`（`status = "PENDING"`），**严禁夜间后台直接改动磁盘上的 `wiki/` 文件**；待用户晨间审阅一键 `apply`（附 V03 冲突保护）。
2. **前端视图升级**：
   - **升级 `web/src/views/ApprovalsView.tsx`（今日收件箱）**：补齐顶部/分区的 **「今日定制早报卡片（每条支持一键编译进 Wiki）」** 与 **「语义哨兵命中置顶告警区」**；
   - **升级 `web/src/views/WorkspaceView.tsx`（知识库与雷达）**：新增 **「雷达源 / Grok 联动 / 网页哨兵」** 管理面板（支持增删启停源、立即拉取、一键复制 5 行 Grok 关注焦点提示词）；
   - **升级 `web/src/views/MemoryView.tsx`（记忆、Lint 与成本）**：新增 **「夜间 Wiki Lint 提案审阅区」**，并在预算区补充展示 **Prompt Cache 命中率与认知流水线微美元成本明细**。

### 新增测试
- `tests/v3/run-wiki-lint.ts`：在合成 Vault 中构造 1 组矛盾页、1 组高相似重复页、1 个孤儿页与 1 处断链，执行 Lint 后验证 4 类问题全部产出 `origin_kind = "lint"` 的 `wiki_proposals` 且磁盘原文件未被暗改。

### 统一验收命令与签收标准（Batch 4）
```bash
npm run typecheck
npx --prefix web tsc -p web/tsconfig.json --noEmit
npm run build --prefix web
node tests/v3/run-rss-and-briefing.ts
node tests/v3/run-radar-grok-sentinel.ts
node tests/v3/run-wiki-lint.ts
```
- 全部退出码为 `0`；
- 无变化 RSS/网页源实证 `0` 次模型请求跳过；同日早报幂等不重复；
- Grok Bot 模式 A（`[Grok-Briefing]` 只读 IMAP `EXAMINE + BODY.PEEK`）与模式 B 批投递双路径通过且注入条目被隔离；
- 网页哨兵命中触发 SSE + 个人待办（重复轮询不刷屏）；夜间 Lint 正确检出矛盾/重复/孤儿/断链且不直接暗改磁盘文件。
