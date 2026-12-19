# AegisPi v2 深度复盘与方向调研报告（v3 转型立项依据）

> **调研范围**：本报告汇总 2026-12-05 两轮深度调研与代码审计结果，覆盖 AegisPi `v2`（基线 Tag `v2-zero-trust-runtime-baseline` / `6e5315c`）4.9 万行代码摩擦点审计、2025–2026 常驻个人 Agent 社区留存复盘、零信任与审批疲劳悖论、8 类差异化开源产品切面，以及国内 2025–2026 校招/实习岗位边界校准。最终收敛方案见 [AegisPi v3 全局架构总蓝图](AEGISPI-V3-MASTER-BLUEPRINT.md)。

---

## 一、核心矛盾诊断：“默认点 Yes”下的零信任悖论

### 1. 为什么全量逐次审批会变成“安全剧场”？

- **实证数据**：Anthropic 对 Claude Code 的遥测数据显示，在默认逐次人工确认模式下，开发者对权限弹窗的批准率高达 **~93%（部分团队达 97%）**。因为日常动作 95% 以上无害，人类大脑会迅速形成条件反射（“无脑按回车”），真正夹杂其中的恶意动作反而会被淹没。
- **行业解法（把边界从“问人”挪到“环境和可逆性”）**：Anthropic 将日常读写和命令收进 OS/容器沙箱边界内自主放行后，人工权限弹窗直接下降了 **84%**——减少低价值弹窗反而大幅提升了剩余高危审批的真实安全性。

### 2. 安全面真正发挥价值的场景在哪里？

**零信任不是为了在本人盯着屏幕聊天时防着自己，而是为了让 7×24 常驻 Agent 在无人值守状态下接入外部输入、私有知识与外部出口时依然可控。**

2025–2026 年三起标志性事件精准命中了 AegisPi 现有防御体系：

| 真实行业事件 / 威胁模型 | 发生了什么（为什么“全信任”崩盘） | AegisPi 现有代码如何天然防住 |
| :--- | :--- | :--- |
| **Simon Willison「致命三要素（Lethal Trifecta）」**（2025.06，[simonwillison.net](https://simonwillison.net/)） | 只要 Agent 同时具备 **① 私有数据访问 + ② 暴露于不可信外部内容（邮件/网页/公开 Issue/第三方技能）+ ③ 外部通信/写出口**，间接提示注入就会结构性成立，单靠更聪明的模型或系统提示词永远修不好。 | 宿主侧来源追踪 + 不可变外发审批 + 凭据永不进模型上下文/双库（[policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/policy.ts)、[models.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/models.ts)）。 |
| **Summer Yue 邮箱误删事故**（2026.02，Meta AI 对齐总监使用 OpenClaw） | 聊天里明确要求“只建议、不要删邮件”，但在大邮箱扫描触发**上下文压缩（Compaction）**后，模型忘掉了聊天禁令，开始批量删掉数百封真实邮件，连在聊天里连发 `STOP` 都拦不住，最后被迫物理杀进程。 | 约束完全在**带外宿主代码 + `aegis-gov.sqlite`** 执行，`pi.compaction` 永远无法抹掉宿主审批门与读/写边界（[aegis-policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/extensions/aegis-policy.ts)）。 |
| **OpenClaw 2026 安全连环爆雷**（`ClawJacked` CVE-2026-25253 / `ClawHavoc` 恶意技能占社区 ~20%） | 本地环回网关没校验 `Origin`/Cookie，任意恶意网页即可接管本地 Agent 偷密钥跑 Shell；社区技能商店约 20% 夹带窃密/注入代码；纯文本记忆文件被间接注入套出密钥。 | 同源 `Host/Origin` + `HttpOnly`/`SameSite=Strict` + C4 MCP 二进制/Schema 哈希钉扎（[mcp-pin.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/mcp-pin.ts)）+ 13 类注入扫描 + 禁止自动生成可执行脚本。 |

---

## 二、AegisPi v2 代码库资产与 UX 摩擦根因审计

### 1. v2 基线资产规模（`v2-zero-trust-runtime-baseline`）

总计 **49,028 行应用代码 + 33,051 行测试代码**（共 179 个核心源码/测试文件）：

| 分层 | 目录 | 文件数 | 代码行数 | 实际承担的职责 |
| :--- | :--- | ---: | ---: | :--- |
| **L1 治理内核** | `src/governance/` | 26 | 11,014 | 双库治理存储、不可变审批、两次 CAS 效应、三池微美元预算、配对恢复、C4 MCP Pin、凭据/DPAPI、泄漏/注入扫描 |
| **L2 能力层** | `src/capabilities/` | 26 | 10,044 | 受管工作区 Path Jail & Docker 导入（3,178 行）、30s 例程（1,593 行）、IMAP/SMTP（1,379 行）、记忆/Dreaming（1,255 行）、Skills、两阶段沙箱 |
| **L3 运行时防腐蚀层** | `src/runtime/` | 22 | 11,518 | 全仓**唯一**导入 `@earendil-works/pi-*` 的边界层：`harness.ts`（4,123 行）、`aegis-policy.ts`（1,871 行）、`models.ts`（1,313 行）、`submitter.ts`、`shadow-replay.ts`、`background-workers.ts`、`watchdog.ts`、`code-mode.ts` |
| **L4 网关与入口** | `src/web/` + `src/cli/` + `src/index.ts` | 7 | 7,591 | Hono HTTP/SSE API（4,104 行）、鉴权、只读 trace CLI、单进程组合根 |
| **独立前端** | `web/src/` | 32 | 8,861 | React 19 + 官方 Elanor 设计系统四视图控制台、时间线、三类内联卡、预算 SVG 图表 |
| **验证套件** | `tests/` | 66 | 33,051 | 契约探针、强杀恢复、安全边界、阶段二/三与双视口 Edge 回归测试 |

### 2. 日常配置与审批摩擦的 4 处代码级根因

1. **元凶 ①：工作区不允许信任目录根，且修改路径必须重启服务**
   - `workspace` 默认 `undefined`（[src/index.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/index.ts#L490)）。
   - [path-jail.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/capabilities/workspace/path-jail.ts#L54-L65) 的 `validateAndResolveWorkspacePath()` 显式拒绝 `""`、`"."`、`".."` 和 `"*"`，导致必须在设置页逐行手填文件/子目录（[SettingsPanel.tsx](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/web/src/views/SettingsPanel.tsx#L428-L433)）。
   - [operator-settings.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/operator-settings.ts#L122-L148) 仅热切模型配置，修改工作区路径强制重启并在 `beforeResume` 同步授权（[src/index.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/index.ts#L942-L962)）。
2. **元凶 ②：读本地文件受“双层门禁 + 精确字节 SHA-256 绑定”限制**
   - 加入 `readPaths` 只通过 `source_read_grants`，仍会在 [aegis-policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/extensions/aegis-policy.ts#L1419) 触发 `workspace_disclosure_required`。
   - UI 授权接口 [server.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/web/server.ts#L1836-L1886) 将 `model_disclosure_grants` 绑定至 **`workspace:relPath` + 精确 SHA-256 + 精确 `(provider, modelId, baseUrl)`**（[policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/policy.ts#L891-L893)）。编辑 1 字节、新建文件或切换模型均导致授权失效；尽管底层 [policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/policy.ts#L931-L940) 已支持无版本与 `*`，UI 并未开放目录级默认信任。
3. **元凶 ③：记忆（L0/L1/L2）与人设（`SOUL.md`）存在相同版本墙**
   - 编辑记忆导致 `v1 -> v2` 变化即失效（[policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/policy.ts#L991-L1000)）；召回未逐条授权的 L1/L2 笔记会导致下一轮请求在 [models.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/models.ts#L941-L966) 直接 `disclosure_denied`。
4. **元凶 ④：Tier 1“记住规则”接入不完整，且本地写强绑 Docker**
   - [rules.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/rules.ts#L490-L496) 声明了 5 个 Tier 1 工具，仅 `memory_save` 与无预检 `routine_*` 真正调用 `matchRememberedRule`；非只读自定义 MCP 工具一律直落 Tier 2 挂起（[aegis-policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/extensions/aegis-policy.ts#L1608-L1627)）；文件写路径校验硬依赖 Docker 镜像绑定。

### 3. 全仓最稀缺的 6 项硬核工程资产

1. **双 SQLite 配对谱系恢复与回滚隔离**（[recovery.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/recovery.ts)、[harness.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/harness.ts#L808-L920)）。
2. **两次 CAS 唯一提交器 + RFC 8785 规范化哈希 + `UNKNOWN` 防重发协议**（[approvals.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/approvals.ts)、[effects.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/effects.ts)、[submitter.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/submitter.ts)）。
3. **统一 `Models` 计费与出站咽喉点**（三池微美元双账户原子预留、Wire 契约校验、Prompt Cache 账本、流式跨分片脱敏：[models.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/models.ts)、[budget.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/budget.ts)、[model-stream-secrets.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/model-stream-secrets.ts)）。
4. **C4 MCP 二进制/Schema 加密钉扎 + 受控只读 QuickJS Code Mode**（[mcp-pin.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/mcp-pin.ts)、[code-mode.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/code-mode.ts)）。
5. **基于 `pi-durable` 原语的三件套治理循环**（确定性 Watchdog、零副作用 `conv.fork()` A/B 影子回放、来源联动失效的 L3 Dreaming：[watchdog.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/watchdog.ts)、[shadow-replay.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/shadow-replay.ts)、[dreaming.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/capabilities/memory/dreaming.ts)）。
6. **两阶段无网 Docker 沙箱（`acquisition -> execution` + Host Oracle）与 TOCTOU 防护工作区**（[path-jail.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/capabilities/workspace/path-jail.ts)、[importer.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/capabilities/workspace/importer.ts)、[sandbox/index.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/capabilities/sandbox/index.ts)）。

---

## 三、2025–2026 招聘赛道与岗位边界校准

### 1. 四条技术赛道的真实界线

| 维度 | 1. 传统 AI Infra（大模型基础设施） | 2. Agent Harness / Agent Runtime（智能体运行时） | 3. 后端 + AI 工程（后台开发-AI方向） | 4. AI 应用研发 / AI 全栈 |
| :--- | :--- | :--- | :--- | :--- |
| **核心问题** | 让模型训得更大、推得更快更省（算力/显存/吞吐/通信） | 让模型能**可靠、安全、长周期地干完活**（状态机/沙箱/记忆/MCP/评测/权限与预算） | 把模型与 Agent 接入**高并发生产服务**（网关/队列/多租户/限流/持久状态） | 把模型做成**能打的产品工作流**（场景拆解/知识编译/Tool Use/Eval/交互闭环） |
| **典型技术栈** | **C++ / CUDA / Triton / Python**；vLLM、SGLang、Megatron、NCCL | **Go / Python / TypeScript / Rust**；Docker/gVisor 沙箱、持久状态机、MCP、SQLite/PG、SSE、Eval | **Java / Go（主流）**、Python；Redis、Kafka、MySQL/PG、gRPC、K8s、LLM 网关 | **Python / TypeScript / React**；自定义 Harness/LangGraph、Eval 流水线、多端体验 |
| **2026 代表大厂岗名** | 阿里云灵骏、字节 Seed-Infra、混元底座、DeepSeek 推理引擎 | **DeepSeek Agent Harness 团队**、**腾讯 WXG/CSIG Agent Harness 研发/全栈**、**阿里通义/Qoder Harness 工程师**、**百度 MEG Agent Harness**、**字节 AI Infra（Agent方向）/TRAE/Coze**、**Kimi AI Agent 系统研发（Runtime）** | 腾讯后台开发-AI模型服务、字节后端研发-AI平台、MiniMax 平台架构、京东 LLM 智能体软件开发 | 各大厂 AI 应用研发、AI 全栈实习生、Agent 创业公司 |
| **AegisPi 匹配度** | ❌ **完全不沾边（严禁裸标 AI Infra）** | 🎯 **100% 正中靶心** | ✅ **强匹配（由 Java 后端项目 [LinkForge](https://github.com/NorthAdb/LinkForge) 托底传统后端栈与高并发基本功）** | ✅ **强匹配（需补齐真实场景闭环与真实模型任务级 Eval）** |

### 2. 双项目协同与面试深挖要点
- **切忌裸标「AI Infra」**：国内招聘语境下裸 `AI Infra` 专指 CUDA/vLLM/训推引擎，正确定位应为 **`Agent Harness / Agent Runtime`** 或 **`后端+AI / 智能体工程底座`**。
- **后端+AI 面试必答**：准备好从单机本地 SQLite WAL + 双库向云端多租户分布式（PostgreSQL + Redis 分布式锁 + Temporal/DBOS + K8s/gVisor）演进的架构映射。
- **AI 应用面试必答**：补齐环回假服务之外的 **真实模型任务级 Eval**（真实文章 Golden Set、Bad Case 归因、成本与缓存命中率量化）。

---

## 四、2025–2026 个人常驻 Agent 真实留存复盘与 8 个非邮件产品切面

### 1. 社区 30 天真实复盘：为什么多数个人 Agent 一周后吃灰？
综合 Hacker News、Reddit（`r/LocalLLaMA`、`r/selfhosted`、`r/ObsidianMD`）、V2EX 与 Linux.do 复盘：
1. **同步交互场景干不过 ChatGPT / Cursor**：单纯聊天和临时改文件，网页端和 IDE 永远更快。
2. **无节制后台心跳导致 Token 失控**（OpenClaw 早期单日 \$60–\$250 账单）与 **Review Slop（低质量产出审阅负担）**。
3. **“自动回邮件 + 管日历”是第 1 周弃坑率最高的硅谷高管剧本**，不契合学生与普通开发者的日常高频需求。
4. **真正长期活下来的工作流特征**：① 离线异步不占白天注意力；② 跨天/跨周状态累积与增量 Diff；③ 确定性外环控流程与预算 + 窄 LLM 内核做判断；④ 产出结构化沉淀或低频高信号 Staging 审阅卡。

### 2. 8 个非邮件依赖的新颖切面评估与 v3 采纳决议

| 编号 | 切面名称 & 行业真实参照 | 核心价值与 `pi-durable` 契合点 | v3 采纳决议 |
| :--- | :--- | :--- | :--- |
| **切面 1** | **夜间自维护 LLM Wiki / 知识库园丁**<br>*参照：Karpathy LLM Wiki、`obsidian-second-brain`、`ryannli/secondbrain`、`Letta Sleep-Time Compute`* | 以 `raw/`（只读原典）+ `wiki/`（`index.md` + `log.md` + `[[双链]]`）替代黑盒个人 RAG，结合 Triage/Critique/跨库冲突检测与夜间 Lint。 | ✅ **核心主轴采纳** |
| **切面 2** | **活态专题技术/开源情报雷达**<br>*参照：`ai-research-radar`、`Linnet`、Grok Bot 云边早报* | 结合本地 `wiki/index.md` 过滤 GitHub/HN/RSS 及上游 Grok Bot X 讨论，0 变化 0 Token 跳过，输出定制晨报并支持一键编译进 Wiki。 | ✅ **核心主轴采纳** |
| **切面 3** | **代码库 Doc-Drift & Issue 最小复现守护**<br>*参照：`agent-drift`、`GitResolve`、Temporal SDLC* | 监控代码与文档语义漂移及沙箱 Bug 复现；但当前个人活跃多仓数量有限。 | ❌ **舍弃为主场景** |
| **切面 4** | **Inbox 收件箱式异步工作台**<br>*参照：Show HN 2026.09 `Pizza Bot`* | 以「今日收件箱（批投递 + 早报 + 待审 Wiki Diff / 哨兵告警）」承载异步交付，保留随时原地展开 Chat 追问。 | ✅ **改良半采纳** |
| **切面 5** | **文档即控制面**<br>*参照：Show HN 2026.11 `Solipsist`* | 在 Markdown 内写指令块驱动后台任务；避免引入额外自定义指令语法负担。 | ❌ **暂不采纳** |
| **切面 6** | **语义级网页变更哨兵**<br>*参照：`Firecrawl /monitor`、`changedetection.io + MCP`、`JobFinderOS`* | 0 Token 正文哈希预检 + 廉价模型自然语言语义匹配（盯奖学金公示、春招放坑等），过滤日期/广告误报。 | ✅ **轻量附加采纳** |
| **切面 7** | **跨周学习/刷题反思教练**<br>*参照：`Letta Sleep-Time Compute`* | 学习沉淀直接归入切面 1 的 LLM Wiki，不另起独立教练体系。 | ❌ **并入切面 1** |
| **切面 8** | **手机远程服务器运维守护**<br>*参照：V2EX/HN VPS Bot* | 明确不纳入当前范围。 | ❌ **舍弃** |

### 3. 参照项目 `ryannli/secondbrain` 源码深度对照
通过公开仓库审查 `https://github.com/ryannli/secondbrain`（64 stars，Next.js 16 + React 19，MIT），验证了其与 AegisPi 的高度互补性：
- **值得吸收的产品设计**：反水文三段式消化（Triage 评分 + Critique 批判 + 跨库 `supports/repeats/contradicts`）、结合知识库的个性化早报、原典与派生分离的本地文件系统哲学。
- **AegisPi 碾压性补齐的四大工程硬伤**：
  1. `secondbrain` 后台消化为 Next.js 内存 `fire-and-forget` Promise，崩溃/超时后条目永久卡死 `processing`，直接 `fs.writeFile` 无原子写/冲突保护 -> AegisPi 以 `pi-durable` + 原子写 + V03 `CONFLICT_SAVED` 根治。
  2. `secondbrain` `/api/capture` 开放 `CORS: *` 无鉴权、路径校验仅 `startsWith`、聊天模式无沙箱直开 Claude `Bash` -> AegisPi 以同源鉴权 + Path Jail + SSRF 防护 + 13 类注入扫描 + 非对称边界根治。
  3. `secondbrain` 无成本预算、无双槽位控费、无 Prompt Cache 观测，9k 字长文超时 -> AegisPi 以统一 `Models` + 三池微美元硬顶 + `router/worker` 分层 + Watchdog 根治。
  4. `secondbrain` 无 AI 质量评测 -> AegisPi 以 `conv.fork()` 影子回放 + 三合一量化基准补齐。

---

## 五、主要参考来源

- **本地代码审计证据**：[README.md](../../README.md)、[v2 基线封存（Tag `v2-zero-trust-runtime-baseline`）](https://github.com/NorthAdb/AegisPi/tree/v2-zero-trust-runtime-baseline)、[src/index.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/index.ts)、[src/governance/policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/policy.ts)、[src/governance/rules.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/rules.ts)、[src/governance/recovery.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/recovery.ts)、[src/governance/effects.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/effects.ts)、[src/governance/mcp-pin.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/governance/mcp-pin.ts)、[src/runtime/models.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/models.ts)、[src/runtime/extensions/aegis-policy.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/extensions/aegis-policy.ts)、[src/runtime/shadow-replay.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/runtime/shadow-replay.ts)、[src/capabilities/workspace/path-jail.ts](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/src/capabilities/workspace/path-jail.ts)、`node_modules/@earendil-works/pi-durable/{README.md,CHANGELOG.md}`。
- **行业、学术与开源参照**：Simon Willison *The Lethal Trifecta*（[simonwillison.net](https://simonwillison.net/)）；Google DeepMind / ETH Zurich *CaMeL: Defeating Prompt Injections by Design*（[arxiv.org/abs/2503.18813](https://arxiv.org/abs/2503.18813)）；Microsoft Research *FIDES*；Anthropic *Building Effective Agents* / *Effective Context Engineering* / *Effective Harnesses for Long-Running Agents* 与 Claude Code Sandboxing 遥测报告（[anthropic.com](https://www.anthropic.com/)）；Manus *Context Engineering for AI Agents*（[manus.im](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)）；Andrej Karpathy *LLM Wiki* 范式；Earendil Works `@earendil-works/pi-durable`（[github.com/earendil-works/pi](https://github.com/earendil-works/pi/blob/main/packages/durable/docs/spec.md)）；`ryannli/secondbrain`（[github.com/ryannli/secondbrain](https://github.com/ryannli/secondbrain)）；`Pizza Bot`（[github.com/pizza-bot-app/pizza-bot](https://github.com/pizza-bot-app/pizza-bot)）；`obsidian-second-brain`（[github.com/eugeniughelbur/obsidian-second-brain](https://github.com/eugeniughelbur/obsidian-second-brain)）；`Letta Sleep-Time Compute`（[github.com/letta-ai/sleep-time-compute](https://github.com/letta-ai/sleep-time-compute)）；`ai-research-radar`（[github.com/mlnjsh/ai-research-radar](https://github.com/mlnjsh/ai-research-radar)）；`Firecrawl /monitor`（[github.com/firecrawl/firecrawl](https://github.com/firecrawl/firecrawl)）；OpenClaw 2026 `ClawJacked`（CVE-2026-25253）与 Summer Yue 公开报道。
