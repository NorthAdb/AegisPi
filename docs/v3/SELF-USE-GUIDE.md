# AegisPi v3 自用操作指南

本指南面向 Windows 与 Linux 日常自用场景，涵盖安装启停、模型供应商与自定义端点配置、Obsidian Vault 挂载、认知收件箱与雷达工作流、预算与安全边界，以及常见排障。

---

## 一、环境准备与启停

### 1. 工具链与首次构建

统一使用 **Node `22.23.5`**（内置 SQLite `3.54.1`）与 **npm `10.9.9`**：

```sh
node --version
node -p process.versions.sqlite
npm ci
npm ci --prefix web
npm run build --prefix web
```

### 2. Windows 启停

```powershell
# 前台启动并自动打开浏览器、复制登录口令到剪贴板（默认端口 4310）
.\scripts\start-local.ps1 -NodeExe (Get-Command node.exe).Source -OpenBrowser -CopyConsoleToken

# 使用独立数据目录与自定义端口启动隔离测试实例（不影响日常数据）
.\scripts\start-local.ps1 -DataDir "$env:LOCALAPPDATA\AegisPi-sandbox" -Port 4311 -CopyConsoleToken

# 后台常驻管理（启停 / 状态 / 复制口令 / 轮转口令）
.\scripts\manage-local.ps1 -Action start
.\scripts\manage-local.ps1 -Action status
.\scripts\manage-local.ps1 -Action copy-token
.\scripts\manage-local.ps1 -Action stop
```

### 3. Linux / WSL 启停

```sh
export AEGISPI_STAGE=3
bash scripts/manage-local.sh start
bash scripts/manage-local.sh status
bash scripts/manage-local.sh stop
```

Linux 下凭据默认使用 Node 原生 `AES-256-GCM` 加密保存（权限 `0600`），主密钥优先读取环境变量 `AEGISPI_MASTER_KEY`，未设置时自动持久化至 `$XDG_CONFIG_HOME/aegis-pi/master.key`（`0600`）。控制台口令位于对应实例的私有运行目录 `*.token` 文件中。

---

## 二、首次配置：模型、信任档位与 Obsidian Vault

登录后点击左侧栏底部 **「设置」**，按以下两步完成初始化：

### 1. 配置模型与 API Key（设置 → 模型）

- **官方 API Key 供应商（`standard` 档）**：内置 `@earendil-works/pi-ai@1.6.0` 官方 API Key 模型目录（DeepSeek、OpenAI、Anthropic、Google、OpenRouter、xAI、Moonshot AI、MiniMax、Z.AI、Groq、Mistral 等）。选择供应商与模型后填入 API Key、勾选授权即可保存。
- **自定义 OpenAI 兼容端点（`standard` 档）**：选择「自定义 OpenAI 兼容」，填写供应商名称、`Model ID`、`API 地址`（如 `https://.../v1`）、上下文窗口、最大输出与参考单价：
  - 远端地址默认强制 `https://` 且走宿主 DNS Pin + SSRF 拦截（禁止指向内网/元数据 IP）；
  - 如需接入本机 **Ollama / LM Studio / vLLM**（如 `http://127.0.0.1:11434/v1`），勾选 **「允许本机环回端点」**，API Key 可留空（请求自动省略 `Authorization` 头）。
- **免重启热生效**：保存模型或轮换 API Key 后内存槽位立即切换，无需重启进程。密钥仅驻留操作系统保护存储与宿主内存，不写入双 SQLite、WAL、日志或前端。
- **输出上限与上下文压缩**：新配置默认输出上限为 `4,096` token（从 `v3.0` 升级的老实例若曾持久化 `1,024`，可在设置面板手动调高至 `4,096` 或模型上限）。对话较长时可点击底栏 **「压缩上下文」** 弹窗确认后以摘要释放窗口。

### 2. 配置信任档位与 Obsidian Vault（设置 → 工作区与预算）

- 个人日常知识库推荐选择 **`standard`（标准信任档）**，将 **Obsidian Vault 目录** 指向既有 Obsidian 库内的独立子目录（例如 `<YourVault>/AegisWiki`），保存后热生效且**无需 Docker**。
- 首次挂载后会在该目录下维护四类只归宿主持有的目录：
  - `raw/YYYY-MM/`：**硬只读原典归档**（`source.md` + `critique.json`），记录带本地时区偏移（如 `+08:00`）的抓取时间，永不覆写历史原典；
  - `wiki/`：正式知识库（`index.md`、`log.md`、`topics/*.md`），所有修改均通过非破坏性 Diff 提案审批落盘；
  - `briefings/`：每日定制早报归档；
  - `_conflicts/`：并发冲突保护副本。若审批落盘前你在 Obsidian 里手改过同一概念页，原手改页完整保留，模型草案存入 `_conflicts/` 供双栏对比合并。
- 如需切换回 **`strict`（严格信任档）**，须先在「设置 → 模型」切换为已核验模型合同（如官方 `deepseek / deepseek-flash`），否则会返回 `409 strict_verified_model_required` 保护提示。

---

## 三、日常认知工作流（四视图分工）

控制台提供 **对话**、**等你处理**、**工作台**、**记忆与成本** 四个主视图，并随时支持 **`Ctrl+K`** 全局检索历史会话、Vault 笔记、消化条目与快捷命令。

### 1. 对话（Chat）
- 支持直接引用已授权的 Vault 文件（模型可直接通过 `vault:wiki/...`、`vault:raw/...` 只读检索知识库）。
- 回复支持 Markdown 表格、代码高亮、宽松有序列表、单条回复 **「存为笔记」**（自动去重写入 L2 记忆）或 **「存到工作区」**。
- 可在消息工具胶囊查看中文步骤轨迹，点击 **「刷新快照」** 同步最新状态，或在预算/上下文接近上限时点击 **「压缩上下文」**。

### 2. 等你处理（收件箱、早报与 Wiki Diff 审批）
- **批量投递箱**：直接粘贴 PC 微信转发的链接/段落（每批最多 20 条，自动去重）或整段中英文 Grok 早报；可使用导入模式切换 `自动识别 / 早报 / 批投递`。
- **消化队列**：后台自动完成防注入抓取、Triage（五级优先级、阅读时长、密度/原创度评分）、Critique 批判与跨库对照。支持按 `待处理 / 全部 / 失败与隔离 / 已忽略` 筛选、勾选「隐藏已跳过」、单条「忽略/恢复」、失败条目「重试」与「一键归档跳过项」。
- **Wiki 提案审阅**：对高价值条目点击「编译进 Wiki」后在右侧审阅 Diff（支持自动换行、落盘或拒绝）；点击「展开进对话追问」会以短标题开启独立对话并预填原典路径。若落盘遇并发冲突，点击「查看冲突副本」可直达 Vault 双栏对比视图。
- **今日定制早报**：汇总高价值动态，支持点击「立即刷新早报」手动生成或刷新。

### 3. 工作台（Vault 浏览器与雷达哨兵）
- **Vault 浏览器**：按 `原典 / Wiki / 简报 / 冲突副本` 分类筛选，支持关键词过滤、富文本/源码视图切换、`[[wikilink]]` 页内跳转、`critique.json` 格式化浏览，以及冲突副本与当前版本双栏对比。
- **雷达与网页哨兵**：配置 RSS、网页哨兵、搜索查询或只读 Grok IMAP 源（保存时前置校验 SSRF，拒绝私网与环回地址）。网页哨兵正文哈希未变化时跳过模型调用（0 Token）；内容变化命中关注规则时在「等你处理」生成告警与待办。
- **高级运行时治理（v2 兼容）**：Gmail/GitHub 连接器连通性、C4 MCP 工具指纹 Pin 与三级技能披露默认折叠于此，按需展开使用。

### 4. 记忆与成本（L0–L2 记忆、Wiki Lint 与三池预算）
- **Wiki 巡检（Lint）**：除静默时段自动扫描矛盾、过期、孤儿页与断链外，可随时点击 **「立即巡检 Wiki」** 手动触发，并在同一面板审阅「应用 / 拒绝」提案。
- **L0–L2 记忆管理**：支持新建/编辑 Markdown 笔记（新建自动去重）、导出 `MEMORY.md`、通过应用内弹窗显式授权/撤销送模权限，以及 Tombstone 遗忘（同步清理 FTS 索引）。
- **预算与成本图表**：以统一币种展示三池（生产/影子/摘要）当日预算、临时预留、保守计费、缓存命中率趋势与认知流水线 Router/Worker 成本（悬停金额可查看精确 USD 与 μUSD）。

---

## 四、常见排查

| 现象 | 排查方式 |
| --- | --- |
| 登录后无法发对话或提示未配置模型 | 打开「设置 → 模型」，确认已选模型、填写 API Key（本机环回需勾选允许环回）并点击保存；无需重启。 |
| 从 `v3.0` 升级后长回答仍在约 1,024 token 处截断 | 老实例 `operator-settings.json` 保留了历史 `1,024` 配置；打开「设置 → 模型」将 Router/Worker 输出上限调至 `4,096` 或更高并保存。 |
| 切换 `strict` 档时提示需使用已核验模型 | `strict` 档只允许已核验模型合同；请先切回已核验官方模型后再切换信任档位。 |
| 添加雷达或哨兵时提示 SSRF 防护拦截 | 雷达与网页哨兵禁止监控 `127.0.0.1`、`localhost` 及 RFC 1918 私网地址，请使用公开可访问的 HTTP(S) URL。 |
| 遗忘登录口令或怀疑泄漏 | Windows 运行 `.\scripts\manage-local.ps1 -Action copy-token` 重新复制，或带 `-RotateConsoleToken` 轮转口令（旧 Cookie 与 SSE 立即失效）。 |
| 多标签页操作是否会阻塞 | `v3.1` 起各视图复用单条应用级 `/api/events` SSE 连接，双标签页并发操作不再触发 HTTP/1.1 连接池耗尽。 |
