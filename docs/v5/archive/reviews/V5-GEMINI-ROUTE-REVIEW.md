# AegisPi v5 · 应用宿主独立技术路线评审报告（Gemini）

> **评审日期**：2026-12-26\
> **本地基线**：工作区 `d:\AegisPi\aegis-pi`，分支 `codex/v5.0.0`，HEAD 提交 `35dc5e611565f3f1d895d5b141d32722b1e84152`（含工作区实际文档与未提交/未跟踪规划稿；外部对照 v4 合并树 [`5318c41`](https://github.com/NorthAdb/AegisPi/tree/5318c4136f1f5e25889cb20676c161edd94779f3)）；发行基线 v4.1.0，v4.1.1 已合并未发行，v5 尚未开发。\
> **上游基线**：[`earendil-works/pi`](https://github.com/earendil-works/pi) 共同复核基准 `v1.11.0`（`968e93846beaa5c881d32ed95dd8b7be072e323f`，2026-12-21）、最新正式发行版 `v1.12.0`（`145f6b3a1f9239e82e587ad60a17290227ae1b55`，2026-12-25）及未发布 `main`（`99807607b652a36197568751315ed14405b5c9d4`，2026-12-26）。\
> **评审纪律**：全程严格只读核查本地源码、文档与上游公开源码；未修改仓库代码、未执行测试或实验、未读取 `.env`、私有样本或任何其他评审者本轮的路线评审报告。\
> **证据标注约定**：全文严格区分 **`[事实]`**（本地/上游源码或官方文档直接核实）、**`[已有实验记录]`**（来自 `V5-VALIDATION.md` 或 `V4.1.0-IMPLEMENTATION.md` 的已落盘实测记录）、**`[源码推断]`**（基于源码结构与契约作出的工程推演）、**`[个人判断]`**（结合单人维护者定位作出的架构权衡与投票）、**`[证据不足]`**（尚未实测或上游未定案的空白项）。\
> **术语消歧**：**路线 A** = 继续以 AegisPi 为主应用（情景一）；**路线 A'** = Clean-Break 瘦身版 AegisPi（情景二）；**路线 B / B'** = 以 Pi Roam 为主应用 + 自定义个人插件（情景一 / 情景二）。涉及 `V5-PROPOSAL.md` / `ADR-0027` 内部原称的 SDK 选型时，统一写作 **SDK-A（锁 1.10.0）**、**SDK-B（升 1.11.0 + 裸 Node）**、**SDK-C（升 1.11.0 + `pi-env`）**，以免与评审路线 A/B 混淆。

---

## 1. 执行摘要与明确推荐

### 1.1 四象限独立终判表

本评审在严格区分**情景一（保持现有已确定的核心产品能力与全部零信任安全结果）**与**情景二（允许两条路线同等大胆精简 S1–S7，面向单人长期使用的最小个人产品）**，并分别回答“今天从零开始”与“考虑现有 v4.1 资产与迁移成本”的基础上，给出不和稀泥的明确推荐 **`[个人判断]`**：

| 决策情景与视角（Windows 主环境 + Linux 验收） | 最终推荐主宿主 | 置信度 | 一句话核心裁决 | 决定性前置/触发条件 |
| --- | --- | :---: | --- | --- |
| **情景一 · 保持全部核心能力与零信任安全结果**（带资产 / 从零一致） | **继续以 AegisPi 为主应用（路线 A）** | **90%** | 严禁为满足情景一去 Fork 高速变动的 Roam 核心（4 天 600 commits）；立即修订当前 v5 规划（特别是 `ADR-0027`/`0030`），在 Node `22.23.5` 下直接升级复用仍兼容 Node 22 的上游 SDK `1.12.x` 底层包（`pi-durable`/`pi-env`/`pi-codemode`/`pi-ai`）。 | 若上游彻底完成 `ERNDL-1059`/`1712` 并开放工具级在途撤权中断与内置搜索/工具隔离，方可重评。 |
| **情景二 · 今天从零开始**（Windows 主 + Linux） | **Pi Roam + 自定义个人插件（路线 B'）** | **80%** | 稳态维护面仅为瘦身 AegisPi 的 **1/3**（`~7,500–10,000` 行 vs `~25,000–30,000` 行）；源码已证无 Fork 即可借 `HKLM` Device Policy + 自定义 `ModelProvider` 接管出站并补齐 Windows DPAPI；从零绝无理由自建并永久维护 1.1 万行聊天前端与重型 Harness。 | **必须先通过最小 Windows 门控验证 E1**（`v1.12.0` 实机稳定、Node 26 兼容、无失控残留、自定义 Provider 与插件 UI 可用）。 |
| **情景二 · 带现有 v4.1 资产迁移（未来 2 年唯一主宿主）** | **门控转向 Pi Roam（路线 B'）；E1 硬失败时回落 Clean-Break 瘦身版 AegisPi（路线 A'）** | **70%（B'） / 30%（A' 备选）** | **明确否决三种坏方案**：① 否决“在 14.3 万行旧泥球上渐进叠建 v5”；② 否决“不做 Windows 门控就直接全切 Alpha 态 Roam”；③ 否决“长期双宿主并行”。执行三步反陷阱路径：**冻结 v4.1 通用壳 → 抽离 ~6,000–8,000 行皇冠资产为宿主无关纯 TS 包 + Markdown-first 存储 → 执行 E1 门控**，过则 2 周验证迁移至 Roam 并归档 v4.1，败则启动 Clean-Break 瘦身 A'。 | 仅当 E1 在 Windows 主环境硬失败，或 Roam 插件 UI 无法承载 Wiki Diff 与项目面板时，触发 30% 回落路径（Clean-Break A'）。 |

### 1.2 总路线决策树

```mermaid
flowchart TD
    Start["v5 宿主选型评审起点 (单人本机 · Windows 主 + Linux)"] --> Q1{"维护者裁决: 选情景一还是情景二?"}
    Q1 -->|"情景一: 死守全部 v1-v4 零信任安全合同"| S1["路线 A: 继续 AegisPi 为主宿主 (置信度 90%)"]
    S1 --> S1A["严禁 Fork Roam 核心; 修订 ADR-0027/0030; 复用兼容 Node 22 的 Pi SDK 1.12 底层包"]

    Q1 -->|"情景二: 接受对称精简 S1-S7 与最小个人底线"| S2["立即冻结 v4.1 通用壳 (零新增 v5 聊天壳投入)"]
    S2 --> S2A["抽离 ~6,000-8,000 行皇冠资产为宿主无关纯 TS 包 + Markdown-first 存储"]
    S2A --> E1{"执行最小门控验证 E1: Windows 实测 Roam v1.12.0 + 自定义 Provider/DPAPI + 插件 UI"}
    E1 -->|"E1 通过 (推荐主路径 · 置信度 70%)"| BPrime["路线 B': 全面转向 Pi Roam 唯一主宿主"]
    BPrime --> BPrimeA["2 周验证迁移 (ETL 迁 24 资产表 + 挂插件) -> v4.1 只读归档 (不长期双宿主)"]
    E1 -->|"E1 硬失败 (受控回落 · 置信度 30%)"| APrime["路线 A': Clean-Break 瘦身版 AegisPi"]
    APrime --> APrimeA["发 Clean-Break ADR: 归档 ~4.2 万行旧测试 + 砍 >70% 历史包袱 + 20 表新库 + 复用 Node 22 兼容 Pi SDK 1.12"]
```

### 1.3 情景二不是“零成本逃逸”：对称精简边界声明

本评审严守反双标原则：**情景二下任何对 Roam 放宽的条款，AegisPi（路线 A'）获得完全对等的减负收益** **`[个人判断]`**。同时，情景二必须由维护者显式签字确认放弃的具体能力与风险归属（详表见第 6.3 节）：

- **S1（退役 `strict` 档与 `0020-integrity.json` 费率冻结）**：放弃发送前数学可证模型费率合同与 v2 strict 历史基线，用户承担上游目录价格滞后风险。
- **S2（微美元三池最坏预留 → 单池日/任务硬顶 + 并发限流）**：放弃最坏整窗锁死预留，用户承担极端并发下超出 1 笔请求费用（约 USD 0.05–1.00 级）与超时缺回执估算误差风险。
- **S3（`ADR-0026` 逐片撤权与撤权重授反复活 → 边界查当前策略 + 主动 Abort）**：放弃毫秒级流式逐片遮罩与“撤 G1 秒重授 G3 仍杀旧任务”机制，用户承担撤权瞬间数秒流式尾段展示的竞态窗口。
- **S4（强确认项：可信本机命令脱敏输出默认送往所选前台模型）**：不再把“允许本机跑命令”与“允许脱敏后的命令诊断送模”拆为两维独立开关；用户承担命令输出打印未命中脱敏规则的机密进而送模的风险——**此项直接修改了 `V5-ROUTE-REVIEW.md` 追问前提，必须经维护者书面重新确认**。
- **S5（13 类注入正则从硬阻断降级为外部输入警告）**：保留真实密钥脱敏与高危写入人工确认，不再硬阻断本地代码/CSV/Wiki；用户承担更依赖模型指令边界与人工确认的风险。
- **S6（取消双库水印配对恢复）**：执行轨迹库与个人业务资产彻底解耦；大版本引擎升级前须先排空/停止在途对话（不支持“卡在半路的对话热续跑”），但项目、Wiki、记忆与 `UNKNOWN` 外部回执零丢失。
- **S7（剥离/冻结 Docker 写入通路、影子回放、多主体认证、邮件/GitHub 自动外发）**：无容器隔离运行陌生第三方代码能力（遇不可信代码退回纯静态分析）；低频连接器改为独立脚本、草稿交接或延期。

---

## 2. 初步判断、深入复核后的判断及变化原因

### 2.1 看证据前的初判（仅基于 `V5-ROUTE-REVIEW.md` 第一部分）

在阅读源码、ADR、验证记录与上游 Roam 代码前，仅依据 [`V5-ROUTE-REVIEW.md`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/planning/V5-ROUTE-REVIEW.md#L1-L39) 第一部分的用户画像（单人维护者、Windows 主 + Linux 副、三项共同任务、隐私与费用可控、未来两年可跟上升级）形成如下初始评价框架与初判 **`[个人判断]`**：

- **核心评价标准**：① 三项共同任务（四文件对账、修复自己项目、一周后再继续）能否零代跑独立闭环；② Windows 主环境的一等可用性与子进程可靠回收；③ 个人长期资产（Obsidian Markdown、项目事实、记忆）是否归宿主所有且可无损退出；④ 单人维护者在未来两年的升级税与代码心智负担是否可持续。
- **各自初看最强理由**：
  - *AegisPi*：已具备针对单人隐私的 `raw/` 只读、Wiki Diff、费用硬顶、在途撤权与不可逆外部写入防重发，避免迁移断档。
  - *Pi Roam*：直接提供持久化对话工作台、文件/变更/终端视图与上游团队维护的底座，避免单人独自背负通用聊天前端与工具链追赶税。
- **主要未知**：① Roam 公开插件接口能否在模型发包前阻断受限内容、控制费用或接入个人知识库；② Roam 在 Windows 下的真实工程成熟度；③ AegisPi 现有代码究竟有多少是不可替代资产、多少是可删除的历史负资产。
- **看证据前初判**：
  - **情景一**：暂偏 **AegisPi**（高度担忧 Roam 缺乏公开的发模拦截、撤权与微美元预算接口）。
  - **情景二与从零开始**：**悬而未决**，完全取决于 Roam Windows 实况、公开插件边界以及 AegisPi 自身瘦身的真实成本。

### 2.2 促使判断锚定与反转的 5 项硬源码铁证

深入审计本地源码、四份 ADR、16 节前置实验与上游 `v1.11.0` / `v1.12.0` / `main` 源码后，以下 5 项铁证彻底重塑了决策天平：

1. **铁证一（彻底击碎路线 A' “温和瘦身”幻想）**：`[事实]` 本地全仓高达 **517 文件 / 143,608 行**（生产代码 75,239 行，测试与评测 68,369 行），`aegis-gov.sqlite` 膨胀至 **92 张表**（25 步迁移），[`src/governance/credentials.ts#L246-L265`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/src/governance/credentials.ts#L246-L265) 的 `VERIFIED_MODEL_BOUND_CONTRACTS` **全库仅登记了 1 个模型（`deepseek/deepseek-flash`）**！更致命的是，`tests/` 中 **167/191 个测试文件（56,717 行，占 95.3%）**耦合 `stage 1|2`/`strict`/`trustProfile`/`view1`，且 [`tests/suites/regression.ts#L22-L76`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/tests/suites/regression.ts#L22-L76) 硬编码锁死 4 份 manifest/lockfile SHA-256、6 个核心文件哈希与 `FROZEN_PATHS` 对 `d1599008` 的 `git diff`。真正稀缺的皇冠资产仅 **~6,000–8,000 行**（占生产代码不足 11%）；即便路线 A' 做 Clean-Break 砍掉 >70%，两年稳态维护面仍高达 **25,000–30,000 行**，是路线 B'（**7,500–10,000 行**）的 **3 倍**。
2. **铁证二（彻底锁死情景一 Roam 必 Fork）**：`[事实]` 上游 `v1.12.0` [`packages/durable/src/harness/scheduler.ts#L2811-L2830`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/scheduler.ts#L2811-L2830) 证实 `GenerationHooks.beforeRequest` 抛错被捕获跳过（**Fail-Open**），无法阻断发模；[`apps/roam/plugins/tools/worker.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/tools/worker.ts#L6) 与 [`environments/worker.ts#L154`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/environments/worker.ts#L154) 明示 `a call already running finishes`（无单工具在途强杀）；[`apps/roam/plugins/secrets/file-vault.ts#L5-L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/secrets/file-vault.ts#L5-L6) 证实 Windows 主密钥明文落盘无 DPAPI；[`apps/roam/docs/data.md#L149-L163`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/data.md#L149-L163) 明示 `Pi Roam has no rollback`（`ERNDL-1712` 未建）；[`apps/roam/src/bin.ts#L278-L279`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/bin.ts#L278-L279) 每次启动打印 `Windows is in progress (ERNDL-1059)`。情景一下转 Roam 必陷高频 Alpha 核心 Fork。
3. **铁证三（打通情景二无 Fork 接管出站与 DPAPI 的关键缺口）**：`[事实]` 深度核验 `v1.12.0` 证实，通过 Windows 注册表 Device Policy（`HKLM\SOFTWARE\Policies\Pi` `REG_SZ` `Policy`，[`places.ts#L85-L90`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/config/places.ts#L85-L90)）禁掉内置 44 个 Provider 并仅放行自定义 `ModelProvider`，结合同会话单 worker 进程内的 `ToolHooks.afterTool` 污点标记、复用 AegisPi 现成的 `operator-credentials.ts`（192 行）做 DPAPI 密钥解密，即可在**不 Fork Roam 核心**的前提下实现 Fail-Closed 发模阻断、DNS Pin/SSRF、费用硬顶与 Windows DPAPI；且源码证实 Roam 标题生成（不调 LLM）、压缩摘要、子代理、Cache Warming 与图像/分类工具**无任何硬编码内置 Provider 旁路**（仅注意 `CompactionTask` 不触发 `beforeRequest`，须在 `completeSimple` 入口自检）。这直接把情景二路线 B' 从“必裸奔/必 Fork”拉入“可行且稳态成本低 2/3”的强胜出区间。
4. **铁证四（厘清 `Node >= 26.15.1` 边界，解除路线 A/A' 的 SDK 升级恐惧）**：`[事实]` 跨 `v1.11.0`、`v1.12.0`、`main` 三版全量核验 `package.json` 证实：**全仓仅 `apps/roam` 强制要求 `Node >= 26.15.1`**（[`apps/roam/src/minimum-node.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/minimum-node.ts#L6)），而全部底层 SDK 包（`chord`、`pi-durable`、`pi-env`、`pi-codemode`、`pi-ai`、`pi-coding-agent`）均保持 `>=22.19.0`，与 AegisPi 锁定的 Node `22.23.5` 100% 兼容。这说明路线 A（及备选 A'）无需升 Node 26 即可直接使用 `pi-env@1.12.0`（已修复断连截断）与 `pi-durable@1.12.0`（1 MiB bash 输出），直接动摇了 `ADR-0027` “拒绝 `pi-env`、自研 Win32 Job 监督进程”的前提。
5. **铁证五（上游速率与共有缺陷警示）**：`[事实]`/`[已有实验记录]` 上游 `v1.11.0 → v1.12.0` 仅 4 天推进 **600 commits**、`v1.12.0 → main` 1 天改动 **293 个 `apps/roam` 文件**（证明单人 Fork 绝对不可承受，也提示 Alpha 插件 API 存在短期震荡税）；同时 `H2`/`H4`/`5B–5C` 证实 `pi-durable` `edit-diff.ts` 模糊误改、`read` 静默回退候选文件名、`pi-env` `P7s` 静默后代存活、以及崩溃恢复跳过 `beforeTool` 均为**双路线共有上游问题**，切 Roam 不会自动免费消失。

### 2.3 与前三轮历史 Gemini 评审的对比及推翻的 4 项历史结论

复核历史评审 [`V5-GEMINI-REVIEW.md`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/planning/reviews/V5-GEMINI-REVIEW.md)（一审）、[`V5-GEMINI-REVIEW-2.md`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/planning/reviews/V5-GEMINI-REVIEW-2.md)（二审）、[`V5-GEMINI-REVIEW-3.md`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/planning/reviews/V5-GEMINI-REVIEW-3.md)（三审）后，识别出其 4 个结构性历史盲区 **`[事实]`**：
1. **全程锁死情景一**：把 5.7 万行零信任治理底座视为不可触碰公理，从未评估情景二（对称精简）与全仓 14.3 万行 / 92 表 / `strict` 单模型的真实成本结构。
2. **默认留宿主打补丁**：仅用简短排雷否决 Roam，未拆解 Roam 公开插件架构（`ModelProviderCode`/`VcsBackends`/`HarnessPlugins`/`SessionControl`）在情景二下的承载力。
3. **局部行数乐观偏差**：将 F2（~25 行）、B1（~25 行）、`v26` 视作轻量补丁，忽略其叠加在 3,764 行 `harness.ts` + 59,497 行强耦合测试之上的系统级维护税。
4. **时间窗口局限（止于 2026-12-23）**：未能覆盖其后才落盘的 `ADR-0026` 20 文件复杂度、`H4` 裸 Node 12/12 失守倒逼自研 Win Job、`H8-3` 产品级防误开失败以及 12-25 发布的 `v1.12.0`（600 commits）。

本轮独立评审明确推翻/修正以下 4 项历史结论 **`[个人判断]`**：

| # | 前 1–3 轮历史 Gemini 评审结论 | 本轮独立评审的新立场 | 推翻的核心新证据 |
| --- | --- | --- | --- |
| 1 | “100% 保留 5.7 万行 AegisPi 治理底座是不可替代的护城河，只需在现有基础上增量补丁做 v5。” | **彻底推翻**：现存生产代码 **>80% 为过度工程与历史兼容税**，稀缺皇冠资产仅 **~6,000–8,000 行**；无论留 AegisPi 还是转 Roam，都严禁在旧泥球上渐进叠建。 | 全仓定量审计：143,608 行、92 表、`strict` 全库仅 1 模型、4,386 行 Docker 写通路、1,757 行单方法 `start()`、95.3% 测试耦合旧契约。 |
| 2 | “Pi Roam 在任何情况下对 AegisPi 都是负收益（直接否决）。” | **按情景拆分并实质逆转情景二**：情景一仍否决 Roam（90% 留 AegisPi）；但**情景二下 Roam 已成强首选**（从零 80%、带资产门控切换 70%），稳态维护面仅 A' 的 1/3，且自定义 `ModelProvider` 可无 Fork 补齐 DPAPI 与出站控制。 | `v1.12.0` 公开插件源码与 `HKLM` Device Policy 核查 + S1–S7 对称精简消除了“用企业零信任标尺拷打 Roam”的双标。 |
| 3 | “`ADR-0026` 全链路在途撤权、`ADR-0030` 六维持续授权与微美元三池最坏预留不可妥协。” | **重大修正**：在单人本机（且任务二已授 OS 账户委托）威胁模型下，`D06` 撤权重授反复活、5 秒套接字宽限、最坏整窗 `upper_mu` 预留、六维正交授权均属**严重过度防御**，即使走路线 A/A' 也应裁剪。 | `V4.1.1-IMPLEMENTATION.md` 20 文件/多轮返工与 Linux CI 超时实证；`V4.1.0-IMPLEMENTATION.md` 单笔 `CHARGED_BOUND` 占实费 9 倍中断试用；Red Team 第一性原理重估。 |
| 4 | “SDK-B（升 6 包 + 裸 `NodeExecutionEnv`，不引 `pi-env`）是维护成本最低的现成方案。” | **部分推翻**：裸 `NodeExecutionEnv` 在 Windows P6 失守 12/12，`ADR-0027` 被迫在无依赖约束下自研 Win32 Job 监督进程，隐性 OS 成本被严重低估；应重评直接复用仍兼容 Node 22 的模块化 `@earendil-works/pi-env@1.12.0`。 | `V5-VALIDATION.md` §9/§13（探针用 Python+`pywin32`/PS+C# 不可等同 Node 无依赖生产实现）+ 上游 `packages/env/package.json` 证实 `>=22.19.0`。 |

---

## 3. 两条路线的目标架构图

> 说明：以下两张架构图均对应**情景二对称精简后的健康终态架构**（同时标注情景一在路线 A 中需保留的额外治理模块）。核心共同战略是：**先将 ~6,000–8,000 行“皇冠资产”抽离为宿主无关的纯 TypeScript 包 + Markdown-first 存储**，确保核心资产永不被任何执行引擎绑架。

### 3.1 路线 A'：Clean-Break 瘦身版 AegisPi（情景二备选 / 情景一经修订后的演化基准）

```mermaid
flowchart TD
    subgraph UserLayer["用户入口层 · 自维护轻量 Web 壳 (约 8,000-11,000 行 React 19 + elanor-react)"]
        WebUI["精简工作台 UI: 对话 · 项目面板 · Wiki Diff 审阅 · 记忆/研究/关注"]
        Auth["本地 Web 安全门禁: auth.ts (30 天 Cookie · Host/Origin 校验 · 手工登录)"]
    end

    subgraph CrownPkg["宿主无关皇冠资产纯 TS 包 (约 6,000-8,000 行 · 双路线 100% 复用)"]
        SecCore["安全原语内核 (约 870 行 · 修复 4 处缺陷): vault-writer · path-jail · http(SSRF+gzip) · scanner(告警级) · operator-credentials(DPAPI)"]
        BizCore["个人业务域: 项目决定与跨周交接 · Obsidian Wiki 编译/锚点/Diff · 中文分层记忆 · 定时 Radar/研究范围核验"]
    end

    subgraph ThinHost["Clean-Break 瘦身宿主运行时 (重写 harness/models/index · 归档 4.2 万行旧测试)"]
        Runtime["薄 Runtime 调度器 (约 600-800 行 · 无多主体 RBAC · 无双库水印配对)"]
        Egress["简化模型出口: 单池日/任务硬顶 + 并发限流 + 标准目录 + DNS Pin (情景一保留撤权/CAS 模块)"]
        Tools["原生工具薄适配: F2/精确编辑守卫 + 外部写入确认与 UNKNOWN 状态机"]
    end

    subgraph PiSDK["上游 Pi SDK 1.12.x 底层包 (保持 Node 22.23.5 · 全部兼容 >=22.19.0)"]
        Durable["@earendil-works/pi-durable (SqliteStorage · maxTurns · 1 MiB bash)"]
        PiEnv["@earendil-works/pi-env (Win Job Object / Linux pgroup 命令回收)"]
        CodeMode["@earendil-works/pi-codemode (QuickJS WASM 纯计算沙箱)"]
        PiAI["@earendil-works/pi-ai (多模型目录 · 自定义 fetch 透传)"]
    end

    subgraph Storage["解耦数据归属 (取消双库互锁)"]
        Vault["Obsidian Vault Markdown-first: raw/(硬只读) · wiki/ · briefings/ · _conflicts/"]
        BizDB["全新 v5 轻量业务库 (约 20 表 · 由 v4 92 表一次性 ETL 导入)"]
        TraceDB["可归档执行轨迹库 pi-durable.sqlite (大版本升级排空即归档)"]
    end

    WebUI --> Auth --> Runtime
    Runtime --> BizCore
    Runtime --> Egress
    Runtime --> Tools
    BizCore --> SecCore
    Egress --> PiAI
    Tools --> Durable
    Tools --> PiEnv
    Tools --> CodeMode
    SecCore --> Vault
    BizCore --> BizDB
    Durable --> TraceDB
```

### 3.2 路线 B'：Pi Roam 唯一主宿主 + 宿主无关皇冠包 + 无 Fork 自定义 Provider（情景二主推荐）

```mermaid
flowchart TD
    subgraph RoamHost["Pi Roam v1.12.x 唯一主宿主 (Node >= 26.15.1 · 彻底甩掉 2.3 万行通用壳与 Harness)"]
        RoamUI["Roam 原生工作台: Chat · Files · Changes(VcsBackends) · Terminals · SessionSpend"]
        RoamServer["Roam Server 常驻进程 (Chord + 插件热加载 pi-roam apply)"]
        RoamWorker["单会话独立 Worker 进程 (Durable StoreStorage + CodeMode 64 MiB + Subagents)"]
        PiEnvD["pi-env Rust 守护进程 (Windows Job Object 命令回收 · Git Bash)"]
    end

    subgraph DeviceLock["系统级无 Fork 策略锁 (可选加固 · 无需修改 Roam 核心)"]
        Policy["Windows HKLM/SOFTWARE/Policies/Pi Policy 或 Linux /etc/pi/pi.json: 禁内置 44 Provider, 仅放行自定义 ModelProvider"]
    end

    subgraph CustomPlugins["自研 Roam 个人插件套件 (约 7,500-10,000 行 · 复用同源 React 19 + elanor-react)"]
        CustomProv["自定义 ModelProvider 插件: Server 侧 DPAPI(operator-credentials.ts) 内存签发密钥 · Worker 侧 streamSimple/completeSimple Fail-Closed 发模门禁 + SSRF/DNS Pin + 单池硬顶"]
        GuardHook["HarnessPlugins 守卫: ToolHooks.afterTool 脱敏/污点标记 + raw/ 只读拦截 + 精确编辑校验 + 不可逆写入审批(beforeTool+RequestSettled)与 replay:unsafe CAS"]
        CrownPlugin["皇冠业务插件 (直接包装宿主无关纯 TS 包): 项目决定与 PromptSection 跨周注入 · Obsidian Wiki 编译/Diff 面板 · 中文记忆工具 · Server 侧后台 Radar/Research 调度(SessionControl.send)"]
    end

    subgraph AssetStore["长期个人资产与一次性迁移 (资产所有权完全脱离 Chord)"]
        Vault2["Obsidian Vault Markdown-first: raw/(硬只读) · wiki/ · briefings/ · _conflicts/"]
        PluginDB["插件轻量资产库 / Markdown Frontmatter (项目 · 记忆 · 关注 · 外部回执)"]
        ETL["一次性只读离线 ETL 脚本 (约 200 行): 从 v4 aegis-gov.sqlite 迁出 24 张资产表, 67 张旧治理表归档退役"]
        RoamStore["Roam 每会话独立 Chord StoreStorage (仅作执行轨迹, 可丢弃)"]
    end

    Policy -.->|"限制可用 Provider Kind"| RoamServer
    RoamUI --> RoamServer --> RoamWorker
    RoamWorker --> PiEnvD
    RoamServer --> CrownPlugin
    RoamServer --> CustomProv
    RoamWorker --> CustomProv
    RoamWorker --> GuardHook
    GuardHook -.->|"同 Worker 进程内存污点共享"| CustomProv
    CrownPlugin --> Vault2
    CrownPlugin --> PluginDB
    ETL -.->|"迁移完成后 v4.1 只读归档"| Vault2
    ETL -.->|"迁移完成后 v4.1 只读归档"| PluginDB
    RoamWorker --> RoamStore
```

---

## 4. 逐模块复用与迁移矩阵

### 4.1 三项共同任务与核心维度双路线总对比表

| 评估维度 | 路线 A / A'（AegisPi 为主应用） | 路线 B / B'（Pi Roam 为主应用 + 自定义插件） | 证据来源与等级 |
| --- | --- | --- | --- |
| **任务一：四文件对账**（无 Docker/无 Shell，复读验证正确 CSV） | 启用 `ADR-0029` QuickJS 纯计算（32 KiB 源码/32 MiB 堆）+ 受管读写；**隐患**：`scanner.ts` 13 类扫描易误杀含 `node,https://...` 或大 CSV（须按 S5 降级）；纯 QuickJS 无只读桥接能否免手抄完成 4 文件对账（H1/H3）**尚未实测**。 | 原生自带 QuickJS Code Mode（64 MiB 堆 + `api()` 动态发现）与文件工具；无 13 类正则误杀；**共有隐患**：模型自身算术/误导摘要陷阱仍需对账复读工作流，且上游 `read` 存在静默候选回退（`H2`）。 | `[已有实验记录]` `V4.1.0-IMPLEMENTATION.md#L366-L372`、`V5-VALIDATION.md` §10；`[证据不足]` H1/H3 均未实测；`[事实]` `ADR-0029#L5-L16` |
| **任务二：修复自己的项目**（OS 账户委托、复跑、Diff、取消回收） | 需新建 F2 精确编辑代理（应对 `edit-diff.ts` 缺陷）、新建 B1 输出拦截、并在路线 A 中按 `ADR-0027` 自研无依赖 Win32 Job 监督进程（或修订 ADR 改引 `pi-env@1.12.0`）；受管→原生单对话工具集锁定且切「仅分析」须强开新对话。 | 原生具备 Files / Changes / Terminals 与 `pi-env` Windows Job Object（P6/P7w 0/6 残留）；**隐患**：共享上游 `edit-diff.ts` 模糊误改与 `pi-env` `P7s` 静默后代；Windows 下 `pi-roam stop` 用 `TerminateProcess` 强杀且 `ERNDL-1059` 进行中。 | `[已有实验记录]` `V5-VALIDATION.md` §9/§10/§13；`[事实]` [`local-mode.ts#L90-L93`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/environments/local-mode.ts#L90-L93)、[`bin.ts#L278-L279`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/bin.ts#L278-L279) |
| **任务三：一周后再继续**（重启后无摘要模型取最新项目事实） | 已有 `project-store.ts` / `project-match.ts` / `project-impacts.ts` / `project-handoff.ts` 成熟数据模型（~900 行）；但现有 `project-context.ts` 因强绑版本披露链导致改一条记忆或项目决定即致旧对话脱敏/失效；`v26` 迁移（H6）未测。 | 内置 `Project` 仅存默认目录/模型（[`coding/project.ts#L20-L56`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/coding/project.ts#L20-L56)）；但可通过自定义插件 + `PromptSection`（[`prompt/README.md#L8-L35`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/prompt/README.md#L8-L35)）+ `handoff`/FTS5 零摘要模型注入最新项目事实，逻辑复用度极高。 | `[事实]` `src/governance/project-store.ts`、`apps/roam/plugins/coding/project.ts`；`[已有实验记录]` `V4.1.0-IMPLEMENTATION.md#L359-L360`；`[证据不足]` H6 未测 |
| **日常体验**（开箱即用、登录、启动、UI 顺滑度） | 自研 4 视图 React 前端 + 30 天 Cookie 手工登录 + `manage-local.ps1`；v4.1.0 试用暴露多处设置跳转割裂、能力失同步、前端 key 复用等壳子缺陷；升级追赶上游交互（文件树/终端/分支）全靠单人自写。 | 原生现代工作台（Chat/Files/Changes/Terminals/热加载/会话费用）；**Windows 痛点**：需装 Node `>=26.15.1` + Git Bash + `pi-env`，官方包缺 `npm`（`ERNDL-1375`），每条命令打印 `ERNDL-1059` 警告，无自动回滚。 | `[已有实验记录]` `V4.1.0-IMPLEMENTATION.md#L356-L391`；`[事实]` [`install.md#L57-L66`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/install.md#L57-L66)、[`minimum-node.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/minimum-node.ts#L6) |
| **个人特色资产**（Obsidian 原典只读、Wiki Diff、记忆、研究、关注） | 全部已落地于源码中，但与 92 表治理库和 `AegisHostRuntime` 高度混装；不剥离权限胶水难以清爽迭代。 | 均非 Roam 原生能力（`pi.markdown-documents` 是 Chord CRDT 非本地 Vault）；需将抽离后的皇冠纯 TS 包包装为 Roam 插件（后端 ~5–6.5k 行 + 同源 `elanor-react` 领域 UI ~2.5–3.5k 行，MVP 仅 ~1.2–1.5k 行）。 | `[事实]` `src/capabilities/cognitive/`、[`markdown-documents/README.md#L3-L5`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/markdown-documents/README.md#L3-L5) |
| **权限、隐私与恢复** | **情景一绝对优势**：可控全部出站 `fetch`、在途撤权、三池硬顶、DPAPI、配对恢复；但维护代价极高（`ADR-0026` 占 20 文件/1,630+ 行，产品级错版误开至今未过）。情景二下可按 S1–S7 大幅瘦身。 | **情景一无法免 Fork 满足**（`beforeRequest` Fail-Open、无在途强杀、无回滚、内置搜索/工具缺围栏）；**情景二可行**：通过 `HKLM` Device Policy + 自定义 `ModelProvider` + `afterTool` 污点 + `operator-credentials.ts`（DPAPI）补齐个人底线，但须接受 UAC 策略锁与 `CompactionTask` 入口自检。 | `[事实]` [`scheduler.ts#L2811-L2830`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/scheduler.ts#L2811-L2830)、[`file-vault.ts#L5-L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/secrets/file-vault.ts#L5-L6)、[`data.md#L149-L163`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/data.md#L149-L163) |
| **首版投入**（相对模块量级） | **情景一**：叠建 4 份 ADR + 自研 Win Job + 错版守卫 + v26 迁移，叠加 5.6 万行旧测试阻力，风险极高。<br>**情景二（A'）**：Clean-Break 归档 ~4.2 万行旧测试、删 ~3.5–4 万行、重写 4 个巨型泥球（`harness`/`index`/`models+budget+policy` 合计 ~9.5k 行）+ 补齐 V5 编辑/命令/前端。 | **情景一**：需 Fork 核心并重构 5 大子系统，**首版即不可控**。<br>**情景二（B'）**：抽离 ~6–8k 皇冠后端 + 移植 ~1.2–1.5k MVP UI（全量 ~2.5–3.5k）+ ~200 行 ETL + 自定义 Provider；**前提是先做 E1 门控**。 | `[源码推断]` 详见第 6 节与第 9 节量化拆解 |
| **两年稳态维护压力** | **情景一**：全仓 ~14.3 万行基数持续膨胀，单人不可持续。<br>**情景二（A'）**：瘦身后仍有 **~25,000–30,000 行活体代码**（含 ~1.1 万行聊天/工作区前端）+ 永久 Pi SDK 升级税。 | **情景二（B'）**：**~7,500–10,000 行插件代码**（A' 的 **1/3**），彻底甩掉通用聊天与工作台壳；**代价**：需承受 Roam Alpha 期高频变更（4 天 600 commits）带来的插件 API 短期适配税。 | `[事实]` 代码量统计与上游提交记录；`[源码推断]` 稳态面估算 |
| **未来再次切换 / 退出难度** | 若仍把项目/记忆耦合在 92 表治理库中，退出成本中偏高；若先按本报告抽离为**宿主无关纯 TS 包 + Markdown-first**，未来退出成本降至**极低**。 | Obsidian Vault 零锁定；只要插件个人数据坚持存宿主 Markdown + 独立轻量 SQLite（**绝不锁死在 Roam Chord 私有表**），未来退出 Roam 仅需替换薄插件适配器（成本极低），但 Roam 历史会话轨迹（`StoreStorage`）不兼容 `SqliteStorage` 只能导出 Markdown 归档。 | `[事实]` [`packages/durable/src/storage/store/tables.ts#L14-L82`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/storage/store/tables.ts#L14-L82) |

### 4.2 对 `V5-ROUTE-REVIEW.md` 七项共同追问的正面回答

| 共同追问 | 路线 A（情景一）/ 路线 A'（情景二瘦身） | 路线 B'（情景二 Pi Roam + 插件） |
| --- | --- | --- |
| **1. 日常哪些操作可免确认？** | 受管目录内已授权只读、QuickJS 纯计算、Vault 归档至 `raw/`（只写不覆写）及草稿生成免弹窗；正式 `wiki/` 改写走 Diff 审阅；可信本机按项目/会话显式开启后免逐条命令弹窗。 | 同左：Roam Workspace 已授权读/Code Mode/草稿生成免确认；自定义插件守住 `raw/` 硬只读与 `wiki/` Diff 审阅；仅不可逆外部写入触发 `beforeTool` + `RequestSettled` 审批。 |
| **2. 哪些行为可在技术上阻止？** | 受管路径 Path Jail（防逃逸与 `raw/` 改写）、SSRF/DNS Pin、密钥不落盘与脱敏、本地 Web Host/Origin/Cookie 校验、发模前 Fail-Closed 拦截与预算硬顶。*坦诚边界*：可信本机同 OS 账户子进程无法在技术上防绕过（`ADR-0028#L17`）。 | 自定义 `ModelProvider` 可在技术上阻止 `local-only`/密钥送模、SSRF 与超预算；自定义工具可阻止 `raw/` 写入与外部重发；**无法技术阻止**的边界：同 OS 账户本机命令绕过、以及未通过 Device Policy 禁用时的内置 `pi.search`/`pi.tools` 直接访问。 |
| **3. 允许本机命令但拒绝输出送模会怎样？** | **情景一**：走 `ADR-0029` B1（关原始溢写、截早期 `api.output()`、结束脱敏后按 `ADR-0030` 独立送模许可拦截）。**情景二（S4，需书面确认）**：合并为“选可信本机即默认允许脱敏/截断后的诊断输出送往所选前台模型”。 | **情景一**：无法免 Fork 拦住内置工具溢写与全部发模。**情景二（S4）**：默认允许脱敏后送模；若仍需拦截敏感输出，可在同 worker 进程通过 `ToolHooks.afterTool` 替换/脱敏工具结果（`[事实]` [`types.ts#L1354-L1369`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/types.ts#L1354-L1369)），并由自定义 `ModelProvider` 做最终兜底。 |
| **4. 在途撤权、随后重授和崩溃恢复会发生什么？** | **情景一**：完整执行 `ADR-0026`（原依据不可替换，撤 G1 重授 G3 仍杀旧任务，跨重启 `C1–C6` 拦截）。**情景二（S3）**：简化为请求/工具 `execute()` 入口查当前策略 + 撤权主动 `abort` 清排队；崩溃恢复跳过 `beforeTool`（`5C` 铁证）故检查下沉至 `execute()`。 | **内置行为**：`a call already running finishes`（单工具撤权不杀运行中调用，仅整会话 Stop 触发 `AbortSignal`）；崩溃恢复默认 `replay: "unsafe"` 写回 `interrupted` 不重放（[`tool.ts#L244-L280`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/tool.ts#L244-L280)）；撤权后重授视为新策略生效（不实现 `D06` 反复活）。 |
| **5. 如何核对已发费用与不明外部效果？** | **情景一**：三池微美元预留 + `CHARGED_BOUND` 保守扣费 + 滞后账单校正；外部写入走两次 CAS + `UNKNOWN` 阻断重发。**情景二（S2）**：单池已结算日志 + 日/任务硬顶；外部写入（若保留）仅留幂等键 + `PENDING/SUBMITTING/DONE/UNKNOWN` 轻量状态机。 | 原生 `SessionSpend` 仅内存展示且取消按 100ms 节流易漏计；**情景二插件方案**：由自定义 `ModelProvider` 持久化每次真实/估算用量与日硬顶；若插件保留外部写入工具，依托 `replay: "unsafe"` + `api.memo` + 插件库维护 `UNKNOWN` 人工核实态。 |
| **6. 哪些历史资产必须可读、可导出或可继续执行？** | **必须可读/可继续**：Obsidian `<Vault>/AegisWiki/` 全部 Markdown、项目决定/进展/影响（`projects*`）、长期记忆（`memory_notes*`）、Wiki 提案与来源（`cognitive_items`/`wiki_proposals`）、雷达源与关注规则（`radar_sources`/`watches`）、未核实 `UNKNOWN` 外发回执。**可只读归档/丢弃**：67 张运行态治理表与旧 `pi-durable.sqlite`（对话可导出 Markdown）。 | 同左。`<Vault>/AegisWiki/` **零迁移原样复用**；`aegis-gov.sqlite` 中约 24 张个人业务资产表经 ~200 行只读离线 ETL 导出为 Markdown / 插件轻量库；旧 `pi-durable.sqlite` 因 `SqliteStorage` 与 Roam `StoreStorage` 不兼容，仅导出 Markdown 归档不直接挂载。 |
| **7. 手工登录、错实例、重启和断线怎样处理？** | 保留 `src/web/auth.ts`（30 天 Cookie、Host/Origin 校验、手工口令）、`manage-local.ps1` 端口/PID/目录归属防错实例、断线保留草稿、重启 `execute()` 重查策略绝不自动重跑未核实外部写入。 | Roam 原生提供一次性登录链接与本机服务管理；**短板**：`apps/roam-windows` 不管理后台启停，Windows 下 `pi-roam stop` 硬杀无优雅退出且崩溃后 detached worker 可能滞留（`ERNDL-1059`），重启后 Durable `replay: "unsafe"` 防自动重跑工具。 |

### 4.3 逐模块复用与迁移矩阵（L1–L4 / Web / CLI / Docker / 存储 / 测试）

> 代码行数均来自本地源码实测审计 **`[事实]`**；判定值严格取自五档：**`直接复用`** / **`适配`** / **`重写`** / **`删除`** / **`延期`**。

| 架构层 / 模块 | 代表文件与真实规模 | 路线 A'（Clean-Break 瘦身 AegisPi） | 路线 B'（Pi Roam + 自定义插件） | 核心架构与源码依据 |
| --- | --- | --- | --- | --- |
| **L1/L2 安全原语内核** | `vault-writer.ts`(174), `path-jail.ts`(167), `web/http.ts`(222), `scanner.ts`(140), `operator-credentials.ts`(192) · **~870 行** | **`适配`**（修 4 处缺陷后直接复用） | **`适配`**（修 4 处缺陷后抽为独立包供插件与自定义 Provider 复用，直接补齐 Roam Win DPAPI 缺口） | 零业务耦合纯金内核；但复用前必须修复 4 处硬伤（见第 6.4 节）。 |
| **L1/L3 项目决定与交接** | `project-store/match/impacts.ts`, `project-handoff.ts`, `project-context/models/sources.ts` · **12 文件 / 1,783 行** | **`适配`**（剥离 `project-disclosure` 重型版本锁，保留核心 ~613 行） | **`适配`**（抽离核心 ~700–900 行，通过 Roam `PromptSection` + 自定义 Thing/Markdown 接入） | 最稀缺的跨周连续性资产；剥离权限胶水后与宿主解耦度极高。 |
| **L2/L3 Obsidian Wiki 编排** | `capture.ts`, `wiki-store/index/anchors/window/lint.ts`, `wiki-compiler/publication.ts` · **19 文件 / 3,288 行**（不含正则） | **`适配`**（剥离 `vault-ledger` 与 `wiki-revisions` 重型披露链） | **`适配`**（抽离 ~1,500–1,800 行，用 `VcsBackends` 或自定义 `thingPage` 做 Diff 审阅） | `raw/` 硬只读 + 原句字节锚点（`wiki-anchors.ts` 79 行）+ `_conflicts/` 是核心护城河。 |
| **L2 中文混排长期记忆** | `capabilities/memory/{store,tokenizer,dreaming,tool-save}.ts` · **4 文件 / 1,363 行** | **`适配`**（删 ~35% 多 scope / `hasProductionConversation` 胶水） | **`适配`**（抽离 ~700–850 行作为 Roam Memory 插件或独立 MCP） | L0 预算区 + 中文双字精确 FTS + 墓碑机制实用，内聚度高。 |
| **L2/L3 雷达早报与持续关注** | `radar*`, `rss-parser`, `grok-bridge`, `watch-*` · **16 文件 / 2,825 行** | **`适配`**（去 `pi-sdk/cognitive-job` 强绑，改为纯宿主轻调度） | **`适配`**（~1,200–1,500 行，放 Roam 常驻 `server.ts` 定时调度 + `SessionControl.send`） | 不应放 Durable `sleepUntil`（否则每个等待任务保活独立 worker 进程，`wakeups.ts`）。 |
| **L2/L3 委托研究工作流** | `research-runtime/loop/evidence/synthesis.ts`, `research-job.ts` · **14 文件 / 2,228 行** | **`重写`**（去掉双库/预算胶水，改为轻量循环 + 原句锚点核验） | **`重写`**（~600–800 行，多步循环交 Roam Agent/Subagents，只留范围约束与原句锚点） | 现有实现为绕开双库与预算锁写了大量胶水；核心护城河仅是范围与引文核验。 |
| **L2 封闭正则事实推理** | `wiki-facts.ts`(199), `watch-condition.ts`(373), `research-claims.ts`(272), `wiki-claims.ts`(419) · **1,263 行** | **`删除`**（仅留 `wiki-anchors.ts` 79 行原句存在性核验） | **`删除`**（同左） | 过拟合 `Quartz 1.0/2.0` 评测句型（`wiki-facts.ts#L23-L28,L82-L88`），真实文档泛化差。 |
| **L1 多主体 RBAC / 披露链 / 在途撤权** | `policy.ts`(1,547), `request-authority.ts`(727), `request-guard.ts`(807), `vault-ledger.ts`, `access.ts` · **~3,400+ 行** | **`重写`**（情景二降为单用户隐私目录分级 + 边界查策略；*情景一须保留*） | **`删除`**（情景二由 `afterTool` 污点 + 自定义 `ModelProvider` 替代） | 个人本机过度工程化重灾区，也是对话频繁断链与流式批处理卡顿根源。 |
| **L1/L3 审批 / CAS 外发 / 邮件栈** | `approvals.ts`(1,073), `effects.ts`(576), `signal-outbox/delivery`, `submitter.ts`, `decisions.ts`, `mail/*`(1,395) · **~4,810 行** | **`删除` / `重写`**（删自写 IMAP/SMTP 与 Outbox/Challenge；仅留 ~200 行外部写入 `UNKNOWN` 轻状态机） | **`删除` / `延期`**（外发走草稿交接或标准 MCP + `beforeTool`/`replay:"unsafe"`） | 卸掉 4,800 行代码与 10+ 表，同时彻底消除对 Pi 内部 memo 键的私有穿透。 |
| **L1/L3 模型出口 / 微美元三池 / `strict`** | `models.ts`(1,593), `budget.ts`(930), `usage.ts`(175), `credentials.ts` 合同段 · **~3,522 行** | **`重写`**（删仅 1 模型的 `strict` 合同与三池最坏预留，改 ~500 行标准目录 + 单池硬顶） | **`重写`**（~400–600 行自定义 `ModelProvider` 插件承接 DPAPI、DNS Pin 与单池硬顶） | `VERIFIED_MODEL_BOUND_CONTRACTS` 全库仅 1 个模型，继续背双轨毫无性价比。 |
| **L3 超重 Harness / Worker / CodeMode 包装** | `harness.ts`(3,610), `background-workers.ts`(499), `code-mode.ts`(132), `src/index.ts`(1,780) · **~6,021 行** | **`重写`**（拆毁 1,757 行 `start()` 与 1,826 行 `index.ts`，重写为 ~1,000 行薄壳并复用 SDK 1.12） | **`删除`**（全面交由 Pi Roam 原生 Server/Worker/Subagents/CodeMode 接管） | 与上游高度重叠；路线 A' 若不推倒重写，每次 SDK 升级都会持续爆改。 |
| **L1/L2/L3 MCP Pin / 技能影子回放 / NL 例程** | `mcp-bridge/pin`(1,598), `skills/*`(905), `shadow-replay.ts`(568), `routines.ts`(1,568) · **~4,900 行** | **`删除` / `延期`**（删影子回放、技能候选、手写 NL 定时与二进制 SHA-256 绑定） | **`删除`**（由 Roam 原生 MCP/Skills 生态替代） | 企业级/平台级功能堆砌，个人场景投入产出比极低。 |
| **L2/Docker 沙箱与冻结导入器** | `docker-sandbox.ts`(1,073), `importer.ts`(1,614), `capabilities/sandbox/*`(872), `docker/*`(827) · **~4,386 行** | **`删除` / `延期`**（从默认通路彻底移除，未来仅按需作可选外部插件） | **`删除`**（日常走 Roam 原生环境 + `pi-env`，不可信代码不做容器执行仅静态分析） | `docker-sandbox.ts` 连 sync/async 都复制双份，且直接阻塞任务二编程体验。 |
| **L1/L3/CLI 双库配对恢复与私有表穿透** | `recovery.ts`(569), `trace-boundary.ts`(96), `src/cli/trace.ts`(71) · **~736 行** | **`删除`**（情景二取消双库互锁，大版本升级排空即归档旧轨迹；*情景一须修补误开守卫*） | **`删除`**（资产脱离执行库后不再存在双库撕裂） | 消除直读 `pi-durable.sqlite` 文件头字节 24–27 与私有 `entries` 表的脆弱耦合。 |
| **L4 后端 Web + React 前端 + v2 视图①** | `src/web/*`(6,636) + `web/src/*`(16,586) · **~23,222 行**（含 `view1.ts` 870 行） | **`删除` `view1.ts` 与治理页**；**`适配` 保留** ~11,000 行对话/工作区/业务前端 | **`删除` 71.3%（47 文件 / 11,826 行通用壳与治理页）**；**`重写`/移植** 31 文件领域视图为 ~2,500–3,500 行插件 UI（MVP ~1.2–1.5k 行） | 路线 B' 最大红利即彻底甩掉通用聊天前后端；同源 `React 19` + `elanor-react` 显著降低领域视图移植成本。 |
| **运维脚本 `scripts/`** | `manage-local.ps1`(307), `manage-local.sh`(119), `start-local.ps1`(80) · **506 行** | **`适配`**（随薄宿主精简） | **`删除`**（改由 `pi-roam` CLI 与可选薄封装脚本管理） | 减少自研进程/端口/多实例防护维护面。 |
| **数据存储（Obsidian / 治理库 / 轨迹库）** | `<Vault>/AegisWiki/` · `aegis-gov.sqlite`(92 表) · `pi-durable.sqlite` | Obsidian **`直接复用`**；治理库 **`重写`**（~20 表干净 v5 库 + 一次性 ETL）；轨迹库排空归档 | Obsidian **`直接复用`**；治理库 24 资产表经 ~200 行 ETL 迁出、67 旧表 **`删除`归档**；轨迹库导 Markdown 归档 | 彻底剥离资产表对 `principal_id`/`scope_id`/`runtime_epoch` 的历史外键绑架。 |
| **测试与评测 `tests/` + `evals/`** | `tests/` 193 文件 59,497 行 + `evals/` 34 文件 8,872 行 · **68,369 行** | **Clean-Break 归档 ~4.2 万行旧治理/`strict` 测试**；**`适配`** ~1.3 万行皇冠资产与安全原语测试 | 归档旧宿主测试；**`直接复用`/`适配`** 皇冠纯 TS 包单测 + 新建 E1/插件集成与三任务回归测试 | `95.3%` 旧测试耦合 `strict`/Stage/`view1`，渐进保旧测试必被反噬。 |

---

## 5. Roam 公开接口和扩展可行性证据

### 5.1 五类上游状态边界表（严禁混淆宣传文案、未发布变更与第三方接口）

| 状态类别 | 精确版本 / 锚点 | 核心内容与工程边界 **`[事实]`** |
| --- | --- | --- |
| **1. 共同复核基准（已发布）** | `v1.11.0` · [`968e9384`](https://github.com/earendil-works/pi/tree/968e93846beaa5c881d32ed95dd8b7be072e323f)（2026-12-21） | 含 `apps/roam` 1.11.0（`engines.node >= 26.15.1`）、45 个内置插件、Chord + Durable `StoreStorage`、Code Mode 64 MiB、`pi-env` Win Job Object、Git `VcsBackends`、`RequestSettled` 审批流。 |
| **2. 最新正式发行版（已发布）** | `v1.12.0` · [`145f6b3a`](https://github.com/earendil-works/pi/tree/145f6b3a1f9239e82e587ad60a17290227ae1b55)（2026-12-25，领先 `v1.11.0` **600 commits**） | 新增会话内存费用展示 `SessionSpend`（含子代理分摊 `51d8c1cc`）、Durable bash 输出扩至 `1 MiB`（`8e9c39d9`）、`pi-env` 断连大文件截断修复（`011a543e`）、Google AI Ultra 登录（`d9f5a45b`）、移除 `p2`/`p2-mac`（`0fee867b`）。下文未特注时均锚定此版。 |
| **3. 主分支未发布能力** | `main` · [`99807607`](https://github.com/earendil-works/pi/tree/99807607b652a36197568751315ed14405b5c9d4)（2026-12-26，1 天改动 **293 个 `apps/roam` 文件**） | 新增 `MessageFoot`/`RunHead` UI 扩展点、Chord `updatePrincipal`；关键安全修复 `d123d48b`（修复 `rc-approvals` 规则移除后挂起命令意外放行）与 `c2e4c26c`（删改工具集/指令需 `Admin`）；全量工具集化重构进 `AgentTools`。 |
| **4. 官方设计目标 / 计划项（未落地或禁用）** | `v1.12.0` 官方文档工单追踪 | **ERNDL-1059**（Windows DPAPI/ACL、优雅停进程组、SSH 支持均未完成，[`base.md#L761-L774`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/base.md#L761-L774)）；**ERNDL-1712**（无迁移前还原点/无回滚，[`data.md#L149-L163`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/data.md#L149-L163)）；Backup UI 仍锁死 `"Coming soon"`（[`backup/README.md#L27-L30`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/backup/README.md#L27-L30)）；**ERNDL-1375/1827**（安装包无 `npm`、`npm:` 插件源默认拒）；**ERNDL-1634**（`/v1/search` 仍为 proposed）；`target-api.md` §17 导入导出标 `(to be decided)`。 |
| **5. 内置特权 vs 第三方公开接口** | `apps/roam/package.json` `exports` & `test/api-surface.test.ts` | 全部内置插件 `0` 处 `../../` 越界导入，但存在 **5 项实质内置特权**：① `pi.*`/`earendil.*` 命名空间独占（[`plugins.md#L65`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/plugins.md#L65)）；② 6 个核心内置插件不可关闭（第三方仅靠系统级 Device Policy `required` 实现，[`plugins.md#L25-L37`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/plugins.md#L25-L37)）；③ `own*.ts`（如 `providers/own.ts`、`sessions/own.ts`）未从 `package.json` 导出；④ 内置 44 种 Provider 走私有 `bound` 通道，第三方不可劫持或注入 `fetch`（[`held-provider.ts#L107-L189`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/held-provider.ts#L107-L189)）；⑤ Web facet 禁止直接导入 Chord 及未暴露宿主子路径，`pluginFile(path)` 标 `not approved yet`（[`plugins.md#L144-L151`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/plugins.md#L144-L151)）。<br>**第三方公开入口**：`@earendil-works/pi-roam/v1{,/server,/worker,/worker/harness}` 及 `/v1/{server,worker,web}/<plugin>`（Server/Worker 为受信任 Node 代码，重导出 `pi-ai`/`pi-durable`/`pi-env`/`pi-mcp`）。 |

### 5.2 关键边界补充核实：`Node >= 26.15.1` 与无 Fork 自定义 `ModelProvider` 路径

#### (A) `Node >= 26.15.1` 真实影响范围（`v1.11.0` / `v1.12.0` / `main` 三版全一致）`[事实]`

| 上游包路径 | `v1.11.0` (`968e9384`) | `v1.12.0` (`145f6b3a`) | `main` (`99807607`) | 与 AegisPi Node `22.23.5` 兼容性 |
| --- | :---: | :---: | :---: | --- |
| 根仓 `package.json` 及 `packages/{chord,durable,env,codemode,ai,coding-agent}/package.json`（全 6 个底层 SDK 包） | `>=22.19.0` | `>=22.19.0` | `>=22.19.0` | **100% 兼容**（路线 A/A' 可零 Node 摩擦直接复用 `pi-env`/`pi-durable`/`pi-codemode`/`pi-ai` `1.12.0`） |
| **`apps/roam/package.json#L121`** 与 **`apps/roam/src/minimum-node.ts#L6`** | **`>=26.15.1`** | **`>=26.15.1`** | **`>=26.15.1`** | **硬性不兼容**（低于 `26.15.1` 直接 `process.exit(1)`，仅影响路线 B/B'） |

#### (B) 无 Fork 绕过内置 44 Provider 的源码实证路径（`HKLM` Device Policy + 自定义 `ModelProvider`）`[事实]`

1. **Windows 策略机制与提权代价**：Windows 下不存在 `/etc/pi` 目录（[`places.ts#L85-L90`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/config/places.ts#L85-L90)，`folder: undefined`），仅支持注册表键 **`HKLM\SOFTWARE\Policies\Pi`** 下的 `REG_SZ` 值 **`Policy`**（完整 `pi.json` JSON），由 [`os-policy.ts#L118-L148`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/config/os-policy.ts#L118-L148) 调绝对路径 `powershell.exe` 读取（10s 超时）。结合 [`pi-config.ts#L90-L108`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/config/pi-config.ts#L90-L108) 与 [`providers/server.ts#L45`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/server.ts#L45)（`thingInterface(host, ModelProvider, { restrict: true })`），可设 `kinds["pi.providers.model-provider"].make = "none"` 并仅对自定义 kind 覆写 `make = "kind"`。**实操代价**：写 `HKLM` 强制要求 Windows 管理员 UAC 提权，且用户态 `configDir` 权限校验在 Windows 上为 `UNCHECKED`（`places.ts#L59`）。
2. **全仓内置功能无对话级 LLM 旁路**：标题生成（[`sessions/naming.ts#L1-L164`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/sessions/naming.ts#L1-L164)）不调 LLM（纯截首条前 100 字）；压缩摘要（[`compaction.ts#L162-L189`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/compaction.ts#L162-L189)）走 `runtime.models.completeSimple`；子代理（[`subagents/worker.ts`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/subagents/worker.ts)）走 `runtime.models.streamSimple`；Cache Warming（[`cache-warming.ts#L364`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/cache-warming.ts#L364)）走持有 Provider（令 `promptCache.warm = false` 即关闭）；图像/分类工具（[`model-calls.ts#L153,L226`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/model-tools/model-calls.ts#L153)、[`codemode/models.ts#L264,L280`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/codemode/models.ts#L264)）均走 `api.models`。唯一硬编码 `loadProvider("radius")` 仅用于目录同步，不发对话内容。
3. **上下文可见性与三条真实限制**：Server 侧 `authorize`（[`providers/contract.ts#L263-L267`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/contract.ts#L263-L267)）仅收 `{ model?, revision? }`（适合做 DPAPI 解密并在内存中下发密钥、及粗粒度预算预检）；Worker 侧 `Provider.streamSimple`/`completeSimple`（[`held-provider.ts#L280-L288`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/held-provider.ts#L280-L288)）拿到完整 `context.messages`、`model`、`options.signal`、`options.sessionId`，且与同会话 `ToolHooks.afterTool` 共享同一 worker 进程，可在 `streamSimple` 内做 **Fail-Closed 阻断、自定义 `fetch`（DNS Pin/SSRF）与预算硬顶**。**三条限制**：① 入参不含 `conversationId`（主对话与并发子代理共享同 worker，需借 `options.sessionId` 或消息指纹关联）；② **`CompactionTask`（`compaction.ts#L189`）不触发 `beforeRequest` 直接调 `completeSimple`**，须在 `completeSimple` 入口自检 `context.messages`；③ 仍无法阻止内置 `pi.search` 索引或内置 `pi.tools` 写 `raw/`（除非同步限制）。

### 5.3 11 项 Roam 可行性逐项核验表（全部附 6 级结论与固定版本源码锚点）

> 6 级结论严格取自：`公开接口直接支持` / `可以通过薄适配实现` / `需要独立本地服务` / `需要修改 Roam 核心` / `证据不足` / `无法满足`。

| # | 核验问题 | 6 级明确结论 | 源码事实与固定版本 GitHub URL 锚点（均以 `v1.12.0` `145f6b3a` 为基准） **`[事实]`** |
| --- | --- | --- | --- |
| **Q1** | 第三方插件接入模型请求生命周期（拦截/改写/审计/路由） | 改写/审计：**`公开接口直接支持`**<br>拦截内置 Provider：**`需要修改 Roam 核心`**<br>全流量走自定义 Provider + Device Policy：**`可以通过薄适配实现`** | [`packages/durable/src/harness/types.ts#L1179-L1200`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/types.ts#L1179-L1200)（`GenerationHooks` 仅改写无阻断）；[`scheduler.ts#L2811-L2830`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/scheduler.ts#L2811-L2830)（`hooks.each` 吞错 **Fail-Open**）；[`types.ts#L729-L745`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/types.ts#L729-L745)（`ConversationStreamOptions` 无 `fetch`）；[`providers/contract.worker.ts#L12-L19`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/contract.worker.ts#L12-L19)（`ModelProviderCode` 允许自定义 Provider）。已遍查 `harness/` 与 `providers/`，无包装其他已注册 Provider 的公开 API。 |
| **Q2** | 控制模型真正发送前的授权检查（如允许本机命令但拒绝输出送模） | 工具输出脱敏/截留：**`可以通过薄适配实现`**<br>对内置 Provider 做全量发模前 Fail-Closed 阻断/挂起：**`需要修改 Roam 核心`**（全走自定义 Provider 可做 Fail-Closed 阻断，但不可挂起审批） | [`packages/durable/src/harness/types.ts#L1354-L1369`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/types.ts#L1354-L1369)（`ToolHooks.afterTool` 可在入账/送模前替换工具结果，经 [`harness/contract.worker.ts#L92-L95`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/harness/contract.worker.ts#L92-L95) `HarnessPlugins` 全局注册，但无 `sleep` 挂起能力）；非工具内容（`@` mention、`AGENTS.md`）无法在 `beforeRequest` Fail-Closed 阻断。 |
| **Q3** | 在途撤权、工具中断、进程树回收（Win/Linux）及崩溃恢复 | 整会话中断与崩溃防重放：**`公开接口直接支持`**<br>单次命令 Win/Linux 回收：**`公开接口直接支持`**（*附重要限制校正*）<br>在途单权限撤权强杀工具：**`需要修改 Roam 核心`** | **撤权硬缺口**：[`tools/worker.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/tools/worker.ts#L6) 与 [`environments/worker.ts#L154`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/environments/worker.ts#L154) 均明示 `a call already running finishes`。<br>**进程回收交叉校正**：Win 下 [`local-mode.ts#L90-L93`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/environments/local-mode.ts#L90-L93) 用 `pi-env` Job Object 在取消/超时（P6/P7w：0/6 残留）显著优于裸 Node（12/12 失守），Linux 用 `process.kill(-pid, "SIGKILL")`（[`env/node.ts#L329-L355`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/env/node.ts#L329-L355)）；**但必须校正**：① `P7s` 静默后台后代在 `pi-env`/Node/WSL 全部存活；② `pi-env` 协议允许无 Job 静默降级且无执行前入组确认；③ `pi-roam stop` 用 `TerminateProcess` 强杀且崩溃后 detached worker 滞留（[`base.md#L769-L772`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/base.md#L769-L772)）。<br>**崩溃恢复**：[`tool.ts#L244-L280`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/tool.ts#L244-L280) 默认 `replay: "unsafe"` 写回 `interrupted`（注意恢复跳过 `beforeTool` 直进 `execute()`）。 |
| **Q4** | 微美元级预算硬顶、三池或等价预算控制与取消后费用结算 | 管控内置 Provider：**`需要修改 Roam 核心`**<br>全流量走自定义 Provider/外置代理：**`可以通过薄适配实现`** / **`需要独立本地服务`** | [`usage.ts#L11-L63`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/usage.ts#L11-L63)（`UsageDoc` 单会话浮点美元，无硬顶/三池）；[`sessions/spend.ts#L1-L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/sessions/spend.ts#L1-L6)（`v1.12.0` 新增 `SessionSpend` 注释明示 `Nothing is stored`）；[`generation.ts#L697-L704,L741-L785`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/generation.ts#L697-L704)（取消仅按 100ms 节流 partial 计费，流尾上报或首包取消易漏计为 0）。 |
| **Q5** | 接入现有记忆、Markdown、Obsidian 与非破坏性 Wiki Diff 修订流程 | **`可以通过薄适配实现`** | 内置 [`markdown-documents/README.md#L3-L5,L66`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/markdown-documents/README.md#L3-L5) 为 Chord SQLite CRDT（上限 2 MiB，不碰磁盘 Vault）；内置 `pi.tools` 无 `raw/` 只读与 `_conflicts/`（[`env/node.ts#L64-L78`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/env/node.ts#L64-L78)）。第三方插件可在 `server.ts` 复用 `vault-writer.ts` 读写磁盘 Vault，经 [`vcs/contract.server.ts#L20-L65`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/vcs/contract.server.ts#L20-L65) `VcsBackends` 或自定义 `thingPage` 呈现 Wiki Diff 审阅。 |
| **Q6** | 复用项目状态、跨周项目连续性（无摘要模型）与长期业务资产 | **`可以通过薄适配实现`** | 内置 [`coding/project.ts#L20-L56`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/coding/project.ts#L20-L56) 仅存默认目录/模型；插件可读写独立 Markdown/SQLite（不锁入 Chord）并通过 `PromptSection` / `AGENTS.md`（[`prompt/README.md#L8-L35`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/prompt/README.md#L8-L35)）及内置 `handoff`/CJK FTS5（[`harness.md#L565-L574`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/harness.md#L565-L574)）实现零摘要模型跨周接续。 |
| **Q7** | 研究（Research）、主动关注（Follow/Radar）和后台定时自动化 | **`可以通过薄适配实现`** | 全仓无内置 Cron/Radar/Research；Durable `sleepUntil` 会将对应会话标为 `WorkerBusy = 1` 长期保活整个 Node worker（[`harness/wakeups.ts#L1-L69`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/harness/wakeups.ts#L1-L69)、[`harness/runtime.ts#L4-L5,L286`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/harness/runtime.ts#L4-L5)）。正确做法是在常驻 `server.ts` 插件内跑统一调度器并通过 `SessionControl.send`（[`sessions.md#L218-L246`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/sessions.md#L218-L246)）投递，外网抓取复用 `web/http.ts` SSRF 防护。 |
| **Q8** | 个人资料披露分级、审批机制、不可逆外部副作用防重发（CAS/UNKNOWN） | 审批流：**`公开接口直接支持`**<br>CAS/UNKNOWN：**`可以通过薄适配实现`**<br>全链路披露分级（含内置工具/搜索/Provider）：**`需要修改 Roam 核心`** | 审批流：[`recipes/rc-approvals/worker.ts#L69-L115`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/recipes/rc-approvals/worker.ts#L69-L115)（`beforeTool` + `raiseAsAgents` + `RequestSettled`；注意 `v1.12.0` 曾有规则移除误放行漏洞，`main` `d123d48b` 已修）；防重发：[`tool.ts#L244-L280`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/tool.ts#L244-L280) `replay: "unsafe"` + `api.memo`；披露缺口：全仓零 SSRF/DNS Pin/注入扫描/Path Jail/`raw/`只读，且内置 `pi.search` 自动索引对话正文（[`sessions.md#L276-L285`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/sessions.md#L276-L285)）。 |
| **Q9** | 处理 AegisPi 历史数据（双库 + Obsidian）与配对备份回退 | 历史资产迁移：**`需要独立本地服务`**（离线 ETL）<br>配对备份与可验证回退：**`需要修改 Roam 核心`** | AegisPi 用单库 `SqliteStorage`（[`sqlite/schema.ts#L10-L39`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/storage/sqlite/schema.ts#L10-L39)），Roam 用每会话独立 Chord `StoreStorage`（[`harness/runtime.ts#L40,L82`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/harness/runtime.ts#L40)、[`store/tables.ts#L14-L82`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/storage/store/tables.ts#L14-L82)），底层彻底不兼容；[`data.md#L149-L163`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/data.md#L149-L163) 明示 **`Pi Roam has no rollback`**，[`backup/README.md#L27-L30`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/backup/README.md#L27-L30) UI 仍锁死 `"Coming soon"`。 |
| **Q10** | Windows（主环境）与 Linux 实际原生支持情况 | Linux (glibc)：**`公开接口直接支持`**<br>Windows 主环境：**`需要修改 Roam 核心`**（官方明确未就绪，须实机 E1 门控） | 强要求 `Node >= 26.15.1`（[`minimum-node.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/minimum-node.ts#L6)）；CLI 每次告警 `ERNDL-1059`（[`bin.ts#L278-L279`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/bin.ts#L278-L279)）；**主密钥明文无 DPAPI**（[`file-vault.ts#L5-L6,L252-L254`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/secrets/file-vault.ts#L5-L6)）；SSH 在 Win 直接拒绝（[`ssh/runtime.ts#L52-L56`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/ssh/runtime.ts#L52-L56)）；缺 `pi-env` 拒启且字符串命令依赖 Git Bash；`roam-windows` 仅 Win11+.NET 10 壳不管后台服务（[`roam-windows/README.md#L12-L16`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam-windows/README.md#L12-L16)）；安装包缺 `npm`（`ERNDL-1375`）；Web 需 Navigation API 浏览器（[`apps/roam/README.md#L5-L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/README.md#L5-L6)）。 |
| **Q11** | 情景一 vs 情景二是否必须 Fork 或修改 Roam 核心？ | 情景一：**`需要修改 Roam 核心`**（必 Fork）<br>情景二：**`可以通过薄适配实现`**（Linux 无需改核心；Windows 靠自定义 Provider 补 DPAPI，但受 `ERNDL-1059`/`1712` 掣肘，须 E1 验证） | 情景一撞死在 `beforeRequest` Fail-Open、在途单工具撤权、无回滚、内置搜索/工具隔离与 `ERNDL-1059`；情景二按 S1–S7 对称精简并借 `HKLM` Device Policy + 自定义 `ModelProvider` 可零 Fork 运行，但 Windows 实机稳定性属 **`[证据不足]`**，须由 E1 门控。 |

---

## 6. 现有 AegisPi 过度设计与可删除清单

### 6.1 全仓规模与结构性腐化定量证据 `[事实]`

全仓共 **517 个文件 / 143,608 行**，虽然 L4→L3→L2→L1 单向依赖与 `@earendil-works/*` 隔离纪律极严（`0` 违规），但已演化出严重的过度工程与历史包袱：

- **代码体量失衡**：生产代码 **75,239 行**（后端 `src/` 57,320 行 + 前端 `web/src/` 16,586 行 + Docker/运维 1,333 行），测试与评测 **68,369 行**（`tests/` 59,497 行 + `evals/` 8,872 行）。其中 `web/src/` + `src/web/` 仅自研聊天壳与控制台就占 **23,222 行**。
- **92 表治理库与资产混装**：[`src/governance/db.ts#L440-L489`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/src/governance/db.ts#L440-L489) 包含 **91 张业务表 + 1 张 FTS5 虚表 = 92 张表**、25 步增量迁移；其中仅约 **24 表**是长期个人资产，**67 表**是企业级零信任/运行态账本，且个人资产表在 Schema 层硬绑 `principal_id`/`scope_id`/`vault_binding`/`runtime_epoch`。
- **最震撼的 `strict` 单模型实证**：[`src/governance/credentials.ts#L246-L265`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/src/governance/credentials.ts#L246-L265) 的 `VERIFIED_MODEL_BOUND_CONTRACTS` **全库仅登记了 `deepseek/deepseek-flash` 1 个真实模型**！为这 1 个模型与历史 Stage 1/2 兼容，全仓 30+ 文件背负 200+ 处 `strict`/`stage` 分支与 936 行废旧 v2 [`src/web/view1.ts`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/src/web/view1.ts)。
- **95.3% 历史测试反噬与硬锁门禁**：全量扫描 191 个 `.ts` 测试文件证实，**167/191（56,717 行，95.3%）**耦合 `stage 1|2`/`strict`/`trustProfile`/`view1`；56/191（26,454 行，44.5%）耦合微美元预留；20/191（11,155 行）耦合双库配对；19/191（10,001 行）耦合 Docker/Importer；9/191（11,035 行）耦合 CAS/Outbox；仅 39/191（13,415 行，22.5%）对应皇冠资产。同时 [`tests/suites/regression.ts#L22-L76`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/tests/suites/regression.ts#L22-L76) 硬锁 SHA-256 与相对 `d1599008` 的 `git diff`。
- **4 处结构性腐化**：① `harness.ts` 3,764 行、`start()` 单方法达 **1,757 行**（L677–L2434），`models.ts` `createHostModelsEgress()` 单函数 850 行，`index.ts` 1,826 行；② `trace-boundary.ts#L70-L100` 穿透读取 `pi-durable.sqlite` 文件头字节 24–27 并直查私有 `entries` 表，`signal-delivery.ts#L23-L25` 依赖内部 memo 键格式；③ `request-authority.ts#L11-L28` 把 `audit_events` 审计表当隐藏运行态 KV 表使用（并在 SQL `includeAll: true` 层强行过滤隐藏）；④ `docker-sandbox.ts` sync/async 代码几乎完整复制双份（L144–L645 vs L647–L1112）。

### 6.2 第一性原理拆解：6 项必留个人安全目标 vs 7 项过度沉重实现

在单人本机工作站（且任务二已接受当前 OS 账户级委托，`ADR-0028`）前提下，子进程天然拥有当前用户全部文件与 `CurrentUser` DPAPI 权限 **`[事实]`**。必须把**值得长期保留的 6 项个人安全目标**与**过度沉重的 7 项企业级/历史实现**彻底剥离 **`[个人判断]`**：

#### 必须保留的 6 项个人安全目标（情景二亦不可突破的 Minimum Personal Floor）
1. **防静默数据损毁**：`raw/` 硬只读不可覆写、并发手改保留 `_conflicts/`、正式 `wiki/` 非破坏性 Diff 审阅。
2. **防无意隐私送模与密钥卫生**：明确区分普通 / 私密 / 仅本地资料（含 `.env`/私钥），密钥明文绝不入 prompt、日志、数据库、WAL、URL。
3. **防失控费用与死循环**：硬性日/任务费用上限 + `maxTurns`/停滞熔断。
4. **防不可逆外部误发与重复发送**：凡保留邮件/GitHub 等不可逆外部写入，必须人工确认 + 崩溃后 `UNKNOWN` 状态绝不自动重发。
5. **非信任输入的能力隔离**：外部网页/邮件/项目说明仅作资料不自动赋权；宿主侧抓网页保留基本 SSRF 内网/元数据拦截。
6. **本机进程与本地入口可控**：点击停止能可靠终止子进程；本地 Web 保留手工认证与 Host/Origin 校验（开启本机 Shell 后防浏览器跨站/DNS Rebinding 致本机 RCE——**绝不可放宽**）。

#### 过度沉重的 7 项企业级/历史实现与可删除清单（含放弃后的真实风险）

| 过度沉重实现 | 源码位置与真实规模 | 现实体验伤害 | 放弃/简化后用户承担的真实风险 |
| --- | --- | --- | --- |
| **1. `strict` 档 + Stage 1/2 + `view1.ts` + 费率冻结** | `credentials.ts#L246-L440`、`operator-settings.ts`、`view1.ts`(936行)、30+ 文件 200+ 分支 | 仅服务 1 个模型，却阻塞每次 Pi SDK 升级（1.10→1.11 88 项费率变）并绑死 95.3% 旧测试。 | 无发送前数学可证模型费率合同担保，接受上游目录参考价与真实账单的滞后误差；退役 v2 strict 基线。 |
| **2. Docker 工作区写入通道与冻结导入器** | `docker-sandbox.ts`(1,073)、`importer.ts`(1,614)、`sandbox/*`(872)、`docker/*`(827) · **~4,386 行** | 直接阻碍日常编程/改文件复跑迭代（`FEATURES.md#L47`），Win/WSL/Docker Desktop 桥接脆弱。 | 无容器级隔离运行陌生第三方不可信代码（遇不可信代码必须拒绝执行，退回纯静态分析）。 |
| **3. 伪多租户 RBAC + 逐源版本披露链 + `ADR-0026` 撤权重授反复活** | `policy.ts`(1,547)、`request-authority.ts`(727)、`request-guard.ts`(807)、`vault-ledger.ts` · **~3,400+ 行** | 改一句记忆或换模型即致旧对话脱敏失效；1,630+ 行高度耦合 Durable 内部周期；流式批处理引入 250–3000ms 延迟；5s 套接字宽限致 Linux CI 翻车。 | 流式撤权瞬间有数秒尾段展示竞态（已发远端字节本就不可追回）；崩溃前撤权又立刻重授同一文件时旧任务可能续跑。 |
| **4. 两阶段 CAS 审批挑战 + Signal Outbox + 自研 IMAP/SMTP 栈** | `approvals.ts`(1,073)、`effects.ts`(576)、`signal-outbox/delivery`、`submitter.ts`(641)、`decisions.ts`(724)、`mail/*`(1,395) · **~4,810 行** | 为低频无人值守外发维护 RFC 8785 规范化哈希、Challenge、异步唤醒信号与手写 Socket 邮件栈，并穿透 Pi 内部 memo 键。 | 改为草稿交接或轻量确认+`UNKNOWN` 状态机后，不再支持复杂多主体审批挑战与内置异步无人发信。 |
| **5. 微美元三池最坏整窗预留** | `budget.ts`(930)、`usage.ts`(175)、`models.ts` 预留段 · **~1,400+ 行** | 128K–1M 上下文按最坏 `upper_mu` 预留致小预算发不出 200 字请求；v4.1.0 试用 1 笔 `CHARGED_BOUND` 占实际费用 9 倍迫使中途停机核账。 | 改为单池已结算+并发限流后，极端大请求或并发尾包可能超日预算 1 笔费用（USD 0.05–1.00 级），超时缺回执不自动锁死估算额。 |
| **6. 双库水印配对恢复与 Epoch 强锁** | `recovery.ts`(569)、`trace-boundary.ts`(96)、`cli/trace.ts`(71) · **~736 行** | 单机人为制造分布式双库一致性难题；`H8-3` 实证产品级防误开至今未过，成为 v5 数据切换硬卡点。 | 取消双库互锁后，大版本引擎升级不支持“半途卡住的对话无缝热续跑”（须先排空/停止再升级），但业务资产零丢失。 |
| **7. 13 类硬阻断正则扫描 + 封闭正则 NLP + 技能影子回放/NL 定时** | `scanner.ts` 硬阻断调用、`wiki-facts/watch-condition/research-claims/wiki-claims`(1,263)、`skills/*`(905)、`shadow-replay`(568)、`routines`(1,568) · **~4,300+ 行** | `node,https://...` 命中 `exfil_commands`、>256KB 报 `[restricted_tool_output]` 毁坏对账与编码；封闭正则过拟合 Quartz 语料；影子回放个人零使用。 | 13 类降级为外部输入告警后少一层静态正则拦截（本就挡不住语义注入）；事实核对转为 LLM 结构化提取 + `wiki-anchors.ts` 确定性原句核验。 |

### 6.3 情景二对称精简总表（S1–S7）

| 编号 | 对称精简条款（路线 A' 与 B' 同时享有） | 风险承担方 | 须维护者书面确认？ |
| --- | --- | --- | :---: |
| **S1** | 退役 `strict` 档、Stage 1/2 与 `0020-integrity.json` 费率冻结 | 维护者/用户（依赖上游目录价，退役 v2 strict 基线） | **是** |
| **S2** | 微美元三池最坏预留 → 单池日/任务硬顶 + 并发限流 + `maxTurns` | 维护者/用户（单笔/并发尾包超支 USD 0.05–1.00 级） | **是** |
| **S3** | `ADR-0026` 逐片复核与撤权重授反复活 → 边界查当前策略 + 主动 Abort | 维护者/用户（撤权瞬间数秒尾段竞态） | **是** |
| **S4** | 可信本机执行与脱敏诊断输出送模合并，不再拆为两维独立授权 | 维护者/用户（未命中脱敏规则的命令输出机密送模风险） | **强确认** |
| **S5** | 13 类注入正则从硬阻断降级为外部输入警告（保留密钥脱敏与写确认） | 维护者/用户（依赖模型边界与人工写入确认） | **是** |
| **S6** | 业务资产与执行轨迹解耦，取消跨库水印与配对热续跑 | 维护者/用户（大版本升级前须排空在途对话） | **是** |
| **S7** | Docker 写入通路、影子回放、多主体认证、邮件/GitHub 自动外发剥离或冻结 | 维护者/用户（无容器跑陌生代码；低频连接器独立或延期） | **是** |

### 6.4 ~6,000–8,000 行稀缺皇冠资产与 870 行安全原语必修 4 处缺陷

全仓真正不可替代的长期复利资产共两档（合计 **~6,000–8,000 行**精简后纯核心代码） **`[事实]`**：
1. **第一档 · 零业务耦合纯金安全原语（~870 行）**：`vault-writer.ts`（174 行，无锁竞争检测 + `raw/` 硬只读 + `_conflicts/`）、`path-jail.ts`（167 行）、`web/http.ts`（222 行）、`scanner.ts`（140 行）、`operator-credentials.ts`（192 行，Win DPAPI + Linux AES-256-GCM）。
2. **第二档 · 5 大稀缺个人业务域（现存 65 文件 11,487 行 → 剥离 L1 胶水与封闭正则后仅 ~5,000–6,500 行）**：v4.1 项目决定演进与六字段交接（核心 613 行 → ~700–900 行）、Obsidian Wiki 采集/原句字节锚点/Diff 审阅（~1,500–1,800 行）、中文混排分层记忆与墓碑（~700–850 行）、雷达早报与持续关注（~1,200–1,500 行）、委托研究固定范围与引文核验（~600–800 行）。

> **红队交叉校正（复用 870 行安全原语前必须先修的 4 处缺陷）** **`[事实]`**：
> 1. **`scanner.ts`（140 行）**：当前硬阻断会误杀正常代码（`node,https://...`）、HTML 注释、200+ 字符哈希/Base64、文档提及 `.env` 与大文件 → **必修**：降级为外部网页/邮件/MCP 风险标注，严禁硬阻断本地代码/CSV/Wiki，保留 `leak-scanner.ts` 真实密钥脱敏。
> 2. **`capabilities/web/http.ts#L127,L196`（222 行）**：当前强制 `accept-encoding: identity` 拒绝 `gzip/br` 且模型请求全量缓冲 → **必修**：开放流式有界 `gzip/br` 解压（保留有界字节上限防压缩炸弹），避免真实网站/代理失败。
> 3. **`governance/operator-credentials.ts#L7-L28`（192 行）**：Windows 下每次存取密钥均同步 `spawnSync("powershell.exe", ...)` 调 DPAPI，启动/热切慢且易触安全软件告警 → **必修**：改为启动时单次加载驻留内存缓存（或原生轻量 DPAPI 绑定），禁止请求热路径反复拉起 PowerShell。
> 4. **`workspace/path-jail.ts`（167 行）**：当前一刀切拒绝所有 symlink、NTFS junction/reparse point、硬链接（`nlink !== 1n`），伤及 `pnpm`/`npm` 工作区与 OneDrive 同步的 Obsidian Vault → **必修**：区分只读/受管场景，允许指向授权根内的安全链接与正常同步盘重解析点，守住 `realpath` 前缀围栏与敏感路径黑名单（`.env`/密钥/`dataDir`/`raw/`）。

---

## 7. 四份 ADR（ADR-0027、0028、0029、0030）的逐项处置意见

| ADR | 核心假设与隐含维护代价 **`[事实]`/`[源码推断]`** | 路线 A（情景一）/ A'（情景二）处置 | 路线 B / B'（Pi Roam）处置 | 转 Roam 后仍具价值的原则 | 影响用户的具体取舍 |
| --- | --- | --- | --- | --- | --- |
| **[ADR-0027](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/adr/0027-pi-sdk-and-execution-environment.md)**<br>Pi SDK 版本、执行环境与成对切换 | **假设**：拒引 `pi-env`，由宿主在“无新增依赖”下自研 Win 每命令 Job 保护程序 + Linux 进程组，且每次 SDK 升级重做目录清理（42 删/88 变）、凭据重绑与产品级误开守卫。<br>**代价**：H4 探针用 Python+`pywin32`/PS+C#，无依赖 Node 生产实现被严重低估；且最新实证底层 `pi-env@1.12.0` 仍兼容 Node 22。 | **路线 A：修订 + 补证**（保留升 SDK 与误开保护；**强烈建议修订为升 `1.12.x` 并重评直接引入兼容 Node 22 的 `pi-env@1.12.0`**，避免自研 Win Job）。<br>**路线 A'：大幅修订**（取消 `0020-integrity.json` 费率锁与双库误开配对，直接复用 `1.12.x` + `pi-env`）。 | **主体撤销**（Node 22 锁、价格指纹、自研 Job、双库误开守卫全部失效；Roam 原生跑 Node `>=26.15.1` + `pi-env`）。 | ① 警惕 `pi-env` Win Job 静默降级与 `P7s` 静默后代；② 升级前整目录冷备纪律（补 Roam 无回滚缺口）；③ 若做预算插件仍须跟进 `pi-ai` 目录费率变动。 | 若留 AegisPi 仍不引 `pi-env`，用户需承担自研 Job 的启动时延与双端缺陷风险；若转 Roam，用户须接受升级至 Node `>=26.15.1` 且无自动回滚。 |
| **[ADR-0028](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/adr/0028-work-modes-and-local-trust.md)**<br>工作方式、原生文件与本机账户委托 | **假设**：同时维护受管/可信本机/Docker 隔离三模式、四套文件通道、单对话工具集锁定、切只读强开新对话，以及在 `api.env` 层重写精确匹配预期字节的 F2 代理。<br>**代价**：F2 紧耦上游 `edit.ts` 内部调用序；自研启动脚本与多实例防护持续消耗精力。 | **路线 A：保留主体、修订 F2 + 补证**（保留三模式诚实边界；重评 F2 vs 独立窄精确编辑工具；补测强开新对话体验）。<br>**路线 A'：大幅精简**（移出默认 Docker 通路，收敛为受管 + 可信本机两模式，清理四套重复通道）。 | **实现层大部分冲突/撤销**（四视图、单对话双工具集切换、`vault-history.ts` 均失效）。 | ① **H2 暴露的 `edit-diff.ts` 模糊误改与 `read` 候选回退同样存在于 Roam**，须借插件拦截或上游修复解决；② 诚实认知 OS 账户级命令无隔离；③ `raw/` 只读与 Wiki Diff 由专用插件守住。 | 保留三模式+强开新对话增加日常切换摩擦；放弃 Docker 写入则遇陌生第三方代码只能纯静态分析、不可运行。 |
| **[ADR-0029](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/adr/0029-computation-and-tool-results.md)**<br>轻量计算、工具发现与结果交付 | **假设**：无只读桥接的 QuickJS（32 KiB 源码）足以独立完成四文件对账；B1 禁止运行中实时输出 + 32 KiB/8 行脱敏尾行足够调试代码；13 类扫描不致高误报。<br>**代价**：H1/H3/H5/H7 **全未实测**；B1 持续耦合 `bash.ts` 缓冲契约；13 类扫描已显露误杀 `node,https://...` 与大文件。 | **路线 A：保留 + 急需补证（H1/H3/H5/H7）**（D7 统一只读能力解析高收益；须尽早实测对账与扫描误报）。<br>**路线 A'：修订**（按 S4/S5 放宽 13 类硬阻断与 B1 过严截断，直接复用 `pi-codemode@1.12.0`）。 | **机制层多撤销，治理意识保留**（Roam 原生自带 64 MiB Code Mode、`api()` 发现、实时终端与 `maxTurns`；硬搬 B1 禁实时输出与交互终端定位冲突）。 | ① `H4-B` 证实上游 `bash.ts` 全量溢写临时文件并直推 `api.output()`，在 Roam 用云端模型处理敏感仓库须通过 `afterTool` 脱敏与环境隔离；② 工具输出有界化与对账复读纪律。 | 严苛 B1 + 13 类硬阻断虽降泄露面，但显著伤害真实编译/测试堆栈排错体验；放宽后用户需注意勿在可信终端打印明文机密。 |
| **[ADR-0030](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/adr/0030-project-continuity-and-grants.md)**<br>持续许可、项目背景与跨重启接续 | **假设**：单人能忍受 **6 个正交授权维度**（含将“允许本机命令”与“允许脱敏输出送模”拆开）；无跨库事务下将 `ADR-0026` 原依据不可替换与恢复合同全量延展至 `v26` 新表。<br>**代价**：四份 ADR 中**复杂度与维护税最高**，极易造成状态组合爆炸与日常授权疲劳。 | **路线 A：保留目标、强烈建议修订简化**（保留无摘要模型项目接续与旧通配不升格；建议合并第 5/6 维授权并裁剪过度防御；补证 H6/H9）。<br>**路线 A'：撤销 `v26` 重授权引擎，保留项目事实模型**（按 S3/S4/S6 简化为 20 表干净业务库）。 | **授权引擎冲突撤销；项目连续性资产模型高度保留**（Roam 无 `aegis-gov.sqlite` 与请求闭包撤权，不可强搬）。 | **最值钱的可迁移核心**：独立于 Pi 执行轨迹的结构化项目事实模型（目标、已确认决定+版本匹配条件、硬限制、近期进展、待决、下一步、原典/Wiki 指针），无缝适配为 Roam 插件 + `PromptSection`。 | 保留 6 维授权 + `ADR-0026` 带来极高确认与维护摩擦；简化为目录/项目持续许可 + 可信本机默认送脱敏诊断（S4）极大提升日常顺滑度，但用户需明确承担 S3/S4 对应风险。 |


---

## 8. 前置验证的独立复核

### 8.1 前置验证矩阵：严格按四类证明边界切分

依据 [`docs/planning/V5-VALIDATION.md`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/planning/V5-VALIDATION.md) 与 [`docs/planning/V5-PROPOSAL.md#L1001-L1035`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/planning/V5-PROPOSAL.md#L1001-L1035)，逐项复核已完成实验与尚待产品验收项，严格防止把 AegisPi 宿主问题当成上游问题、或把单侧底座验证误推为 v5 产品成立 **`[已有实验记录]`/`[事实]`**：

| 实验 / 假设与落盘位置 | (a) 仅证明当前 AegisPi 宿主问题 | (b) 暴露 Pi 上游 / OS 共有问题 | (c) 直接影响 Roam 选型 | (d) 外推陷阱与决策空白 |
| --- | --- | --- | --- | --- |
| **H8-1 / H8-2**（SDK 1.11.0 兼容、取消、目录对照）<br>`V5-VALIDATION.md` §8（`#L302-L377`），Win11+WSL2 附条件支持 | `models.ts#L724` 硬编码 `priceVersion='pi-ai-1.10.0'` 致 88 项新费率失真并牵连凭据/预算；UI 未回传 `withdrawn`；Win 基线 S4 首败 `Stage three recovery required` 未定因。 | `pi-ai` 1.10→1.11 目录大变动（移除 57/新增 115，标准移除 42、88 费率/42 输出/18 上下文变）；`pi-durable` `abort()` 返回 `{ withdrawn }`。 | **中高**：量化路线 A 自持 SDK 的周期性目录/定价/合同升级税（Roam 由上游消化）；需结合最新 `v1.12.0` 及 Node 22 vs 26 边界重算。 | 1.11 新接口（`subject`/`onRunEnd`/`recordUsage`/挂起脚本重放）仅查导出未验行为；安装用 `--ignore-scripts`；WSL2 ≠ 原生 Linux CI；未测真实计费。 |
| **H8-3**（跨版升级、恢复与回退）<br>`V5-VALIDATION.md` §12（`#L581-L654`），恢复过、**误开保护未过** | 宿主 `harness.ts#L1655` 与备份清单无引擎版本校验，旧版仍会走到 SDK 打开入口（靠探针抛 `H83_STOP_BEFORE_SDK` 拦截）；Win `cpSync` 中文目录崩（`-1073740791`）。 | `pi-durable` 1.10→1.11 可无缝读旧库（两版 schema/migrations 相同）；未测反向降级打开。 | **间接**：暴露路线 A 双库配对误开的自建运维重担；同时对照 Roam `data.md#L149` 明示 **no rollback**，两边在升级回退上均非零成本。 | 治理库固定 `v25`，未覆盖 `v25→v26` + SDK 组合升级；`UNKNOWN` 为合成行；未测 Vault `blocked=1` 重授权与真实凭据迁移；**不能外推至未来 Pi schema 变更版**。 |
| **H4（§9）与 H4 Job 补证（§13）**（前台命令、输出与进程回收）<br>`#L379-L435`、`#L656-L705` | B1 禁止实时输出与溢写、最小环境白名单、有界脱敏尾行属 AegisPi 治理需求；若不引 `pi-env`，宿主须自研 Win Job 监督进程。 | **重大上游/OS 问题**：① Win 裸 `NodeExecutionEnv`（`taskkill /F /T`）P6 失败 **12/12**、P7w 失败 **6/6**；② **`P7s` 静默后代在 Node/`pi-env`/WSL 全存活**；③ `pi-env@1.11.0` 允许无 Job 降级且协议无入组确认；④ `bash.ts` 默认提前回调 `api.output()` 并全文溢写临时文件；⑤ PowerShell `-Command` 掩盖外部退出码。 | **极高**：实证 `pi-env` 在 Win 彻底消除 P6/P7w（0/6 残留、3s 准时超时），为 Roam 与路线 A' 引入 `pi-env@1.12.0` 提供硬证据；同时暴露 `P7s`/降级/溢写边界。 | **§13 重大陷阱**：80 次嵌套 Job 全过，**从未在真实 `pi-env` daemon 触发过无 Job 降级**（无法估概率）；探针用 Python+`pywin32`/PS+C# **绝不等同无依赖 Node 生产实现复杂度**；未测主宿主崩溃后保护进程残留；B1 32 KiB/8 行合成样本不证明足够调试真实编译堆栈。 |
| **H2**（原生文件工具 `read`/`write`/`edit`）<br>`V5-VALIDATION.md` §10（`#L437-L500`），F1 败、F2 附条件支持 | F2 代理设计与受管工作区四套文件通道（`reader.ts`/`console-files.ts`/`path-jail.ts`/`importer.ts`）对照。 | **重大上游 `pi-durable` 缺陷**（1.10/1.11 `edit-diff.ts` 同在）：① `read` 缺失原名静默读候选且无诊断（`F04b`）；② `edit` 模糊匹配拉直同行弯引号（`E05–E08`）、漏重叠起点（`E09` `aaa`/`aa`）、改坏混合换行（`E12`）、静默改候选（`E13`）、破坏无效 UTF-8（`EX2`）、写前后取消同报 `aborted`（`E14`）；③ 队列不防硬链接别名与跨进程手改。 | **高**：Roam 共用同一套 `pi-durable` 原生文件工具，**转 Roam 不会自动消除**模糊误改与候选回退，须在插件层拦截或等上游修；但同时证明原生分页/创建/排队可直接复用。 | 未测图片 PNG 边界、大文件回读开销、完整 Harness+Web 集成；F2 紧耦合 `edit.ts` 内部调用序，跨 SDK 版本易碎且不可照搬至 Roam。 |
| **H9（§11）与组合补证/复验（§14）**（普通工作区在途撤权、同槽异用）<br>`#L502-L580`、`#L707-L767` | **几乎全为 AegisPi 架构特有**：`project-models.ts` 漏无项目普通工作区；`memory_save` 披露撤权后 288–640 ms 仍落盘；`onStreamTextDelta` 预览旁路；当前布尔判断被快速重授绕过；`router`/`summary` 同槽多用途复用。 | 少量共有：`pi-ai` `EventStream` 队列与 `result()` 分离致撤权时已入队 12 条事件仍被消费（`R04`）；已交付 `toolUse` 须在派发/执行入口拦停。 | **高（选型分水岭）**：Roam 不具备原许可不可替换与同槽异用模型出口；H9 直接迫使决策者直面“这是单人刚需还是自设重负”。 | `d1` 仅实跑 `router` 前台 vs 影子，`summary` 仅查源码；`c1` 用计数替身非真实原生工具；§14 仅测 `memory_save` 且仅 Win 回环；**绝不能外推至已启动的本机 OS 命令**。 |
| **5A–5C**（v4.1 在途撤权修复路线）<br>`V5-VALIDATION.md` §15（`#L769-L845`），Win 1.10.0 | 5A（`models.ts` 闭包持原依据代 `AsyncLocalStorage`）、5C（`audit_events` 存依据、`memory_save` 恢复）。 | **三项跨版本上游铁证**（与 `v1.12.0` 源码 100% 互证）：① `scheduler.js#L2582` 捕获 `beforeRequest` 抛错后**仍继续调度（Fail-Open）**；② 生成任务 `memo` 终态不可读；③ **崩溃恢复已提交工具意图时直接跳入 `execute()`，`beforeTool` 调用数为 0（`C1–C4`）**。 | **中高**：若转 Roam 写权限/审批插件，绝不能依赖 `beforeRequest` 抛错阻断，且崩溃恢复拦截逻辑必须下沉至 `execute()`。 | 5A 通过人工 `AsyncLocalStorage.disable()` 构造（普通 `await` 未见自发丢失）；5C 为 `process.exit(77)` 非断电坏盘，未覆盖原生命令与多供应商。 |
| **H8 × ADR-0026**（修复后宿主与 1.11.0 交叉恢复）<br>`V5-VALIDATION.md` §16（`#L847-L918`），`35dc5e6` | 证实 v4.1.1 升 1.11.0 免改宿主代码；5s 宽限实测 5.09–5.25s；Win 基线 S4 再次首败未定因；Win Worker 请求数 1.10(55) vs 1.11(54) 差异。 | 确认 `pi-durable` 1.11.0 保持 `C1–C4` 恢复跳过 `beforeTool` 与 1.10→1.11 任务反序列化兼容。 | **中低**：主要为路线 A 升 1.11.0 扫清兼容疑虑，不构成对 Roam 的正负证据。 | 未测真实压缩中崩溃（`AUD-02` 为模拟空守卫）、未测 `v26` 迁移与 v5 新工具、WSL Worker 走 Win Docker Desktop 桥接、未测 Linux 浏览器与全量 CI。 |
| **尚未执行的产品验收：H1 / H3 / H5 / H6 / H7**<br>`V5-PROPOSAL.md` §9（`#L1001-L1035`），**全部空白** | H6（`v26` 迁移与项目接续）、H5（13 类扫描对开发文件误报）属 AegisPi 特有验证。 | H1（模型算账/自查独立完成度）、H3（QuickJS 限额下对账）、H7（15–30 轮长循环与压缩保真）关乎模型能力与宿主设计。 | **决定性空白！** 至今无原版 Pi/Roam vs AegisPi v4.1 同模型对照（H1），无法剥离壳子与模型各自的责任。 | **最大决策陷阱**：全部 16 节前置实验几乎全在验证“底座兼容与安全防御”，决定产品成败的 H1/H3/H5/H6/H7 **一项未做**，底座通过 ≠ 产品假设成立。 |

### 8.2 v4.1.0 真实试用与 v4.1.1 在途撤权维护的架构启示

1. **v4.1.0 真实试用痛点归因**（[`V4.1.0-IMPLEMENTATION.md#L340-L399`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/v4/releases/V4.1.0-IMPLEMENTATION.md#L340-L399)）**`[已有实验记录]`**：
   - *AegisPi 壳子/治理自伤*：缺本地执行与通用编辑闭环（返回 `sandbox_worker_required`，用户被迫充当脚本运行器与测试裁判）；权限确认与对话割裂（须跳设置逐文件授权再返回重选）；能力状态多处失同步与 UI 缺陷（`457811e`/`845e134`/`44fdc2e`）；改一条普通记忆即致旧对话脱敏失效；仅 1 笔缺回执的 `CHARGED_BOUND` 占用 `301,229` 微美元（约 `¥2.17`，占整轮实费 `¥0.246` 的近 **9 倍**）迫使中途停机核账。
   - *模型与工具共有问题（转 Roam 仍在）*：`deepseek-flash`（thinking=off）受误导摘要干扰把东区小计 13005 当总额、混用元/分与作废单 P3、首版代码浮点失精；模糊意图误调工具；长网页 16 KiB 截断与字数服从漂移。
   - *AegisPi 真正差异化护城河*：原典只读 + 非破坏性 Wiki Diff + 冲突保留手改（`IR-22`）、区分厂商公告与实测记录、项目决定版本匹配与主动提醒——全属于**个人长期知识与项目资产层**，而非通用聊天外壳。
2. **v4.1.1（`ADR-0026`）维护复杂度实证**（[`V4.1.1-IMPLEMENTATION.md`](https://github.com/NorthAdb/AegisPi/blob/ffd101ce3c671b0aa1f04ec06bc13665d11e5201/docs/v4/V4.1.1-IMPLEMENTATION.md)）**`[事实]`**：
   - 源自合成竞态实验（无生产事故），耗费多轮批次 + 自审加固 + 审计修订，横跨 L1–L4 约 **20 个源码与前端文件**，连带引发 503 重试归因破坏、`SETTLED` 合同破坏（被迫加 5 秒套接字宽限）、Linux CI 慢分片超时、将 `audit_events` 当隐藏状态机表使用与 512 层递归防环。这直接印证了在情景二（S3）下必须大幅裁剪个人本机过度防御。

---

## 9. 首版与两年维护成本比较

> 说明：严守方法论约束，不编造虚假精确人天或拍脑袋节省百分比；全部基于实测代码规模、文件/表数量、接口耦合面与上游演进频率给相对量级区间与显式假设 **`[事实]`/`[源码推断]`**。

### 9.1 情景一成本对比（保持全部既有能力与零信任安全结果）

| 成本维度 | 路线 A（继续 AegisPi，修订 ADR-0027/0030 并复用 SDK 1.12） | 路线 B（Pi Roam + 核心 Fork） | 关键假设与成本失控点 |
| --- | --- | --- | --- |
| **初始开发与迁移** | **高**：在 14.3 万行基数上叠加 F2 精确编辑代理、B1 输出扫描、产品级错版误开守卫、`v26` 持续许可与项目背景（建议改引兼容 Node 22 的 `pi-env@1.12.0` 以免自研 Win Job）。 | **极高（不可控）**：须 Fork 并改造 5 大核心（Durable `beforeRequest` Fail-Closed + `fetch` 透传、在途单工具撤权强杀、Win DPAPI、配对备份回退、全局微美元三池硬顶），再重写全套皇冠业务与领域 UI。 | 路线 B 的核心改造直接穿刺 `packages/durable` 与 `apps/roam` 核心插件私有边界。 |
| **复用 / 适配 / 重写 / 删除** | 复用既有治理/UI/业务大部，删除有限（情景一仍背 `strict`/双库/`ADR-0026`），适配重点在 `models.ts`/`harness.ts`/F2/B1。 | 仅 Obsidian Vault 与 870 行原语可复用；Roam 核心需深度改造，~6k 业务与 ~3k UI 需重建。 | 情景一封死了路线 A 的减负空间，也锁死了路线 B 的免 Fork 空间。 |
| **数据迁移与历史兼容** | `aegis-gov.sqlite` 增量 `v25→v26` + 42 个失效模型配置重验与凭据重绑；维持 `pi-durable.sqlite` 跨版只升不降守卫。 | 双库全部不兼容（`SqliteStorage` vs Chord `StoreStorage`），须做离线 ETL 且丢失旧会话热接续与配对回退合同。 | 路线 A 的错版误开保护至今未过（`H8-3`），仍属首版硬卡点。 |
| **测试与验收** | 维持 ~5.9 万行全量测试 + `regression.ts` 冻结门禁 + 每次 SDK 升级重跑 9 组 `H8×0026` 跨版恢复 + 补跑 H1/H3/H5/H6/H7。 | 须同时维护上游 Roam 全套回归与自研零信任安全回归，测试面倍增。 | 路线 A 测试回归成本高，但仍显著低于维护一个零信任版 Roam Fork。 |
| **两年升级与维护压力** | **高但可控**：永久承担 ~7.5 万行生产代码 + ~6.8 万行测试的单人维护，外加每季度 Pi SDK 目录/定价/API 适配税。 | **灾难级（单人必然崩盘）**：上游 `v1.11.0→v1.12.0` 仅 4 天 600 commits、`v1.12.0→main` 1 天 293 文件；核心 Fork 每次合并上游都将陷入大规模冲突。 | **决定性分水岭**：情景一下严禁 Fork Roam 核心。 |
| **独立开发者合理性与退出难度** | 长期疲惫度高，但风险边界清晰；数据已由宿主持有，未来若切换需先剥离 92 表治理外键。 | 对单人开发者完全不合理；一旦 Fork 深度偏离主线，既跟不上上游又无法回退。 | 情景一下路线 A 以 **90% 置信度**胜出。 |

### 9.2 情景二成本对比（对称精简 S1–S7 · 面向未来 2 年唯一主宿主）

| 成本维度 | 路线 A'（Clean-Break 瘦身版 AegisPi） | 路线 B'（门控转向 Pi Roam + 皇冠纯 TS 包 + 无 Fork 自定义 Provider） | 量化依据与结构性差距 |
| --- | --- | --- | --- |
| **初始开发与迁移** | **中高（一次性大手术）**：删 ~130 文件 / ~35,000–40,000 行旧生产代码；重写 4 个巨型泥球（`harness.ts` 3,764 + `index.ts` 1,826 + `models/budget/policy` 4,129 → ~1,500 行）；新建 ~20 表 v5 库 + ~200 行 ETL；新增 F2 精确编辑、`pi-env@1.12.0` 接入与对应前端交互。 | **中（分两步零沉没）**：① 先抽 ~6,000–8,000 行皇冠纯 TS 包（~870 行安全原语修 4 缺陷 + ~5,000–6,500 行 5 业务域）+ ~200 行 ETL；② 通过 E1 后，写 ~400–600 行自定义 `ModelProvider` 插件 + 移植同源 `React 19`/`elanor-react` 领域 UI（MVP 仅项目+Wiki Diff **~1,200–1,500 行**，全量 5 组视图 **~2,500–3,500 行**）。 | `web/src/`（77 文件 16,586 行）中，路线 B' 直接彻底甩掉 **71.3%（47 文件 / 11,826 行）**通用聊天壳与治理 UI！ |
| **复用 / 适配 / 重写 / 删除** | 删除 >70% 旧治理；复用皇冠包与精简后的 ~11,000 行前端壳；重写核心运行时与模型出口；直接复用兼容 Node 22 的 Pi SDK `1.12.x`。 | 删除整个旧宿主后端壳与 71.3% 前端；直接复用 `<Vault>/AegisWiki/`、870 行安全原语（含 DPAPI）与抽离的皇冠包；重写插件薄适配与领域 UI。 | 若先做“宿主无关皇冠包”再跑 E1，即使 E1 失败回落 A'，前置工作也 **100% 复用、零报废**。 |
| **数据迁移与历史兼容** | `<Vault>/AegisWiki/` 零迁移；`aegis-gov.sqlite` 24 张个人资产表经 ~200 行 ETL 导入全新 ~20 表 v5 库；67 张旧治理表与旧 `pi-durable.sqlite` 只读归档。 | `<Vault>/AegisWiki/` 零迁移；同上 ~200 行 ETL 将 24 张资产表导出为 Markdown-first / 插件独立轻库（**不锁死在 Chord 私有表**）；旧对话导 Markdown 归档，v4.1 经 2 周验证期后只读退役（绝不长期双宿主）。 | 两边数据迁移成本基本打平；关键纪律是**资产绝不锁入执行引擎私有库**。 |
| **测试与验收** | 必须发 Clean-Break ADR **归档 ~4.2 万行旧治理/`strict` 测试**（解除 `regression.ts` 硬锁），保留/适配 ~1.3 万行皇冠与安全原语测试 + 新增三任务端到端回归。 | 归档旧宿主测试；直接复用皇冠纯 TS 包单测 + 新建 E1/自定义 Provider 门禁测试 + 插件集成与三任务回归。 | 若路线 A' 不做 Clean-Break 试图保老测试，会被 95.3%（56,717 行）旧测试彻底拖死。 |
| **两年稳态维护压力** | **永久背负 ~25,000–30,000 行活体生产代码**（含 ~11,000 行自维护 React 聊天/工作区壳）+ 永久独自追赶 Pi SDK `1.12→2.x` 与工作台 UX 演进。 | **仅维护 ~7,500–10,000 行插件代码（A' 的 1/3！）**，永久免费享受上游 Roam 的 Chat/Files/Changes/Terminals/CodeMode/Subagents 演进。<br>**主要维护痛点**：前 3–6 个月须承受 Roam Alpha 期插件 API 震荡税与 Windows `ERNDL-1059` 跟踪成本（含 `HKLM` UAC 策略配置与冷备纪律）。 | **核心长期胜负手**：稳态维护面 **3:1** 差距；且避免“先投入 A' 外壳、6–12 个月后仍迁 Roam 致外壳二次报废”。 |
| **独立开发者长期合理性** | 中等（仍需单人兼任“前端聊天工作台 + 运行时底座 + 个人知识产品”三重角色）。 | **高（前提是 E1 通过）**：单人只专注真正产生复利的“个人知识/项目/记忆/研究”领域层，把通用 Agent 工作台外包给专业上游团队。 | 符合单人维护者精力约束的本质解。 |
| **未来再次切换 / 退出难度** | **低**（前提是坚持皇冠包与 Markdown-first 解耦）。 | **极低至低**：Obsidian Vault 零锁定，项目/记忆/关注存于独立 Markdown/轻库；若未来 Roam 路线生变，只需重包 1 个宿主薄适配器，核心资产零流失（仅 Roam 会话轨迹需导 Markdown 归档）。 | “宿主无关皇冠包 + Markdown-first”是双路线共同的退出保险丝。 |

---

## 10. P0、P1、P2 问题及优先级

以下 16 项问题分配独立稳定编号 `GEM-ROUTE-001`–`GEM-ROUTE-016`，覆盖路线选型、安全边界、平台可用性与成本陷阱：

| 编号 | 优先级 | 问题与核心风险 | 证据等级 | 源码 / 上游固定版本出处 | 适用路线 | 建议动作 |
| --- | :---: | --- | :---: | --- | :---: | --- |
| **GEM-ROUTE-001** | **P0** | **95.3% 历史测试耦合与 `regression.ts` 硬锁反噬**：167/191 测试文件（56,717 行）绑定 `strict`/Stage/`view1`，且硬锁 SHA-256 与相对 `d1599008` 的 `git diff`，试图渐进瘦身必被拖死。 | `[事实]` | `tests/suites/regression.ts#L22-L76`；`src/governance/credentials.ts#L246-L265` | A / A' | 严禁在旧泥球渐进叠建；走 A' 必须先发 Clean-Break ADR 归档 ~4.2 万行旧治理测试并解除冻结锁。 |
| **GEM-ROUTE-002** | **P0** | **Pi Roam Windows 尚未生产就绪（`ERNDL-1059`）与主密钥明文落盘**：CLI 每次打印未完成告警、`file-vault.ts` 无 DPAPI/ACL、`pi-roam stop` 硬杀且崩溃后 detached worker 滞留、SSH 拒启、强制非 LTS `Node >= 26.15.1`。 | `[事实]` | [`bin.ts#L278-L279`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/bin.ts#L278-L279)、[`file-vault.ts#L5-L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/secrets/file-vault.ts#L5-L6)、[`minimum-node.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/minimum-node.ts#L6) | B / B' | 严禁未验证直接全切；必须先跑 E1 Windows 门控，并通过自定义 `ModelProvider` 复用 `operator-credentials.ts`（DPAPI）绕开内置明文密钥库。 |
| **GEM-ROUTE-003** | **P0** | **`pi-durable` `beforeRequest` 抛错为 Fail-Open 且崩溃恢复跳过 `beforeTool`**：无法靠 `beforeRequest` 阻断内置 Provider 发模，且崩溃后恢复工具直进 `execute()`。 | `[事实]` + `[已有实验记录]` | [`scheduler.ts#L2811-L2830`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/scheduler.ts#L2811-L2830)、`V5-VALIDATION.md` §15（5B/5C） | A / A' / B / B' | B' 须靠 `HKLM` Device Policy + 自定义 `ModelProvider` 在 `streamSimple`/`completeSimple` 阻断；双路线所有工具权限复核必须下沉到 `execute()`。 |
| **GEM-ROUTE-004** | **P0** | **决定产品成败的五大产品验收（H1/H3/H5/H6/H7）全部空白**：16 节实验仅测底座兼容与撤权，从未做原版 Pi/Roam vs AegisPi 同模型对照，也未证无桥接 QuickJS 能否独立过四文件对账。 | `[事实]` + `[证据不足]` | `docs/planning/V5-PROPOSAL.md#L1001-L1035` | A / A' / B / B' | 在投入重型编码前，通过 E1/E3 补齐关键对照实测，防止基于未证实假设做两年宿主押注。 |
| **GEM-ROUTE-005** | **P0** | **Pi Roam 无回滚能力（`ERNDL-1712` 未建）且 Backup UI 锁死 `"Coming soon"`**：升级无 down-migration，旧版拒开新版 store；而 AegisPi `H8-3` 产品级防误开同样未通过。 | `[事实]` + `[已有实验记录]` | [`data.md#L149-L163`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/data.md#L149-L163)、[`backup/README.md#L27-L30`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/backup/README.md#L27-L30)、`V5-VALIDATION.md` §12 | A / B' | 彻底落实“长期个人资产存宿主 Markdown + 独立轻库、执行轨迹可归档丢弃”，升级前由宿主脚本整目录冷备。 |
| **GEM-ROUTE-006** | **P1** | **`ADR-0027` 拒引 `pi-env` 却承诺无依赖自研 Win32 Job 监督进程**：裸 Node 在 Windows P6 失守 12/12，探针靠 Python/C#，而最新核验 `packages/env@1.12.0` 仍兼容 Node `>=22.19.0`。 | `[事实]` + `[已有实验记录]` | `docs/adr/0027-pi-sdk-and-execution-environment.md#L22-L28`、`V5-VALIDATION.md` §9/§13、[`packages/env/package.json`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/env/package.json) | A / A' | 修订 `ADR-0027`，优先在 Node 22 下直接引入模块化 `pi-env@1.12.0`（注意仍需应对 `P7s` 静默后代）。 |
| **GEM-ROUTE-007** | **P1** | **上游 `pi-durable` 原生文件工具缺陷（双路线共有）**：`edit-diff.ts` 模糊拉直同行弯引号、漏重叠起点、毁坏混合换行与无效 UTF-8；`read` 静默回退候选文件名无诊断。 | `[已有实验记录]` | `V5-VALIDATION.md` §10（H2：`F04b`/`E05–E14`/`EX2`） | A / A' / B / B' | 无论选哪条路线，均须在精确编辑入口加严格校验守卫（或推动上游支持 `fuzzy: false`），绝不可裸用原生 `edit` 处理关键文件。 |
| **GEM-ROUTE-008** | **P1** | **Roam `CompactionTask` 绕过 `beforeRequest` 直接调 `completeSimple`**：且 `streamSimple` 入参不含 `conversationId`，仅靠 `beforeRequest` 传递披露上下文会漏掉压缩摘要发模。 | `[事实]` | [`compaction.ts#L162-L189`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/packages/durable/src/harness/compaction.ts#L162-L189)、[`held-provider.ts#L280-L288`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/providers/held-provider.ts#L280-L288) | B' | 自定义 `ModelProvider` 必须在 `streamSimple` 与 `completeSimple` 两个入口均自检 `context.messages` 污点/禁发标记。 |
| **GEM-ROUTE-009** | **P1** | **Roam 内置工具在途撤权不中止运行中调用、且内置 `pi.search`/`pi.tools` 无隐私与 `raw/` 围栏**：`a call already running finishes`；`pi.search` 自动索引对话正文；`pi.tools` 可写任意路径。 | `[事实]` | [`tools/worker.ts#L6`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/tools/worker.ts#L6)、[`environments/worker.ts#L154`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/environments/worker.ts#L154)、[`sessions.md#L276-L285`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/sessions.md#L276-L285) | B / B' | 情景一据此否决 Roam；情景二须由插件 `beforeTool` 拦截对 `<Vault>/AegisWiki/raw/` 与 `wiki/` 的直接裸写，强制走受控 Wiki Diff 工具。 |
| **GEM-ROUTE-010** | **P1** | **870 行低耦合安全原语复用前存在 4 处已知体验/性能缺陷**：`scanner.ts` 误杀正常代码/CSV、`web/http.ts` 禁 gzip/br、`operator-credentials.ts` 热路径反复拉起 `powershell.exe`、`path-jail.ts` 拒全部 symlink/reparse point 伤及 pnpm/OneDrive。 | `[事实]` | `src/governance/scanner.ts`、`src/capabilities/web/http.ts#L127,L196`、`src/governance/operator-credentials.ts#L7-L28`、`src/capabilities/workspace/path-jail.ts` | A' / B' | 抽离皇冠纯 TS 包时第一时间修复这 4 处缺陷，禁止原样照搬。 |
| **GEM-ROUTE-011** | **P1** | **`ADR-0030` 六维正交授权叠加 `ADR-0026` 引发状态组合爆炸与日常授权疲劳**：拆开“本机命令执行”与“脱敏输出送模”，且将 20 文件撤权状态机延展至 `v26` 新表。 | `[事实]` + `[源码推断]` | `docs/adr/0030-project-continuity-and-grants.md#L13-L52`、`docs/v4/V4.1.1-IMPLEMENTATION.md` | A / A' | 即使选路线 A 也建议合并第 5/6 维授权并裁剪过度防御；情景二按 S3/S4 彻底简化。 |
| **GEM-ROUTE-012** | **P1** | **Roam Alpha 期高频重构带来的插件 API 震荡税**：4 天 600 commits、1 天 293 文件，刚全量重构 `AgentTools`，`rc-approvals` 刚修高危放行漏洞，`/v1/search` 仍 proposed、`pluginFile` 未批。 | `[事实]` | `v1.11.0..v1.12.0..main` 提交记录、[`plugins.md#L144-L151`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/docs/plugins.md#L144-L151) | B' | 个人业务逻辑绝不直接散落在 Roam 插件胶水中；必须隔离为**宿主无关纯 TS 包**，让 Roam 插件层保持极薄（<15% 胶水）以抗 API 震荡。 |
| **GEM-ROUTE-013** | **P1** | **AegisPi 内部存在 3 处 `pi-durable.sqlite` 私有穿透与审计表污染**：直读文件头字节 24–27、直查私有 `entries` 表、依赖 `pi.signal.*` memo 键、把 `audit_events` 当隐藏状态机表。 | `[事实]` | `src/runtime/pi-sdk/trace-boundary.ts#L70-L100`、`signal-delivery.ts#L23-L25`、`src/governance/request-authority.ts#L11-L28` | A / A' | 情景二（S3/S6/S7）下直接连根拔除；路线 A 中须纳入每次 SDK 升级的重点脆弱点核查。 |
| **GEM-ROUTE-014** | **P2** | **Windows `HKLM\SOFTWARE\Policies\Pi` 强依赖 UAC 提权，且用户 `configDir` 权限校验为 `UNCHECKED`**：个人本机配置一次提权可接受，但自动化安装与多机同步有摩擦。 | `[事实]` | [`places.ts#L59,L85-L90`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/config/places.ts#L59)、[`os-policy.ts#L118-L148`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/src/config/os-policy.ts#L118-L148) | B' | 提供一次性管理员安装脚本（仅写单个 `Policy` JSON 键），并在 E1 验证加载耗时与生效行为。 |
| **GEM-ROUTE-015** | **P2** | **Roam `sleepUntil` 长期保活独立 Node Worker 进程**：若把大量定时关注/Radar 任务放进 Durable `sleepUntil`，会导致多会话常驻内存膨胀。 | `[事实]` | [`harness/wakeups.ts#L1-L69`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/harness/wakeups.ts#L1-L69)、[`harness/runtime.ts#L4-L5,L286`](https://github.com/earendil-works/pi/blob/145f6b3a1f9239e82e587ad60a17290227ae1b55/apps/roam/plugins/harness/runtime.ts#L4-L5) | B' | 定时关注/Radar 必须放在常驻 `server.ts` 插件统一调度，仅触发执行时经 `SessionControl.send` 投递。 |
| **GEM-ROUTE-016** | **P2** | **封闭正则 NLP 过拟合评测集（`Quartz 1.0/2.0`）**：1,263 行规则面对真实技术文档易大面积返回 `unclear`/`unknown`，却持续消耗维护精力。 | `[事实]` | `src/capabilities/cognitive/wiki-facts.ts#L23-L28,L82-L88,L199`、`watch-condition.ts` | A' / B' | 删除封闭正则推理文法，仅保留 `wiki-anchors.ts`（79 行）确定性原句字节偏移核验 + LLM 结构化提取。 |

---

## 11. 最强反对意见和可能推翻本结论的证据

### 11.1 针对“继续 / 瘦身 AegisPi（路线 A / A'）”的最强反对意见（Steelman Against A/A'）

1. **沉没成本伪装成架构壁垒，单人永久陷入“底座追赶税”**：仅从 Pi `1.10.0 → 1.11.0` 一次小升级就耗费 7 个规划阶段、16 节验证与 4 份 ADR 尚未编码，而上游仅用 4 天就发了 `v1.12.0`（600 commits）。路线 A' 即使砍掉 >70% 旧代码、归档 4.2 万行测试，两年稳态仍要单人扛 **25,000–30,000 行活体代码**（含 ~1.1 万行聊天/工作区前端）——本质是用 1 人之力对抗上游团队的工作台迭代，不断在自研壳子里“低配重造半个 Roam”。
2. **“先做 A' 过渡、等 `ERNDL-1059` 完结再迁 Roam”是典型的二次报废陷阱**：如果 6–12 个月后终局仍是迁 Roam，今天在 A' 外壳上重写的薄 Runtime、聊天/工作区前端、F2 代理与启动脚本届时**100% 报废**；唯有先把皇冠资产抽成宿主无关纯 TS 包，才能零浪费。
3. **历史惯性显示该仓极难真正动刀瘦身**：连全库仅剩 1 个模型的 `strict` 档和 936 行废旧 v2 `view1.ts` 都背到了 v4.1.1，且 95.3% 测试深度纠缠；一旦动手走 A'，极易在心理惯性下演变成“旧的没敢全删、新的又叠一层”。

### 11.2 针对“门控转向 Pi Roam（路线 B'）”的最强反对意见（Steelman Against B'）

1. **把 Windows 日常主工作台押给发布第 5 天的 Alpha 上游，平台风险高度集中**：用户的日常主环境是 Windows，而 Roam `v1.12.0` 明确标示 `ERNDL-1059` 进行中（`TerminateProcess` 强杀、崩溃后 detached worker 滞留、无 SSH、官方包缺 `npm`）、`ERNDL-1712` 无回滚且 Backup UI 锁死 `Coming soon`、强要求非 LTS `Node >= 26.15.1`。哪怕自定义 `ModelProvider` 绕开了 Windows 明文 `file-vault`，底层进程稳定性与升级损坏恢复仍系于上游未排期的工单。
2. **Alpha 期插件 API 震荡税与“隐形双宿主/断档期”风险**：1 天改动 293 个 `apps/roam` 文件、刚重构 `AgentTools`、`/v1/search` 未定案、`pluginFile` 未获批、Web facet 限制严格——在这样高速变动的地基上重写 2,500–3,500 行领域 UI 与插件适配层，短期可能频繁遭遇破坏性升级；若某些视图在 Roam Web facet 中表达受限而退回“另起本地页面/服务”，就会滑向维护成本最差的“隐藏双宿主”形态。
3. **切 Roam 并不能免费逃掉上游共有缺陷**：`edit-diff.ts` 模糊误改、`read` 静默候选回退、`pi-env` `P7s` 静默后代、以及 `bash.ts` 全量溢写临时文件在 Roam 中原样存在，插件层依然要做一轮防御性拦截。

### 11.3 会直接触发本报告结论翻转的具体反证清单

| 当前结论 | 足以直接翻转结论的硬反证 | 翻转后去向 |
| --- | --- | --- |
| **情景一：路线 A（AegisPi，90%）** | 上游关闭 `ERNDL-1059`（补齐 Win DPAPI/优雅停止）与 `ERNDL-1712`（支持回退还原点），同时在 `packages/durable` 开放 Fail-Closed `beforeRequest`/工具级在途撤权中断 API，且内置 `pi.search`/`pi.tools` 支持按目录隔离。 | 情景一由路线 A 翻转至 **路线 B（Pi Roam）**。 |
| **情景二带资产：门控转向路线 B'（70% 主推 / 30% 回落 A'）** | **触发以下任一硬反证即翻转**：① E1 实测 Roam `v1.12.0` 在 Windows 11 出现频繁崩溃、Node 26 与本机工具链硬冲突、或崩溃/停止后 worker 进程失控锁死文件；② E1/E2 证实 Roam 公开 Web facet 无法合理承载 Wiki Diff 审阅与项目面板，迫使另起独立本地 Web 服务（退化为双宿主）；③ 自定义 `ModelProvider` + `HKLM` Policy 在实机上无法稳定阻断带 `LOCAL_ONLY_CANARY` 的请求或 `CompactionTask` 出现未预料旁路。 | 情景二带资产与从零开始均直接翻转回 **路线 A'（Clean-Break 瘦身版 AegisPi + Node 22 兼容 Pi SDK 1.12）**。 |
| **路线 A'（备选方案的纯 QuickJS/薄适配前提）** | E3 同模型对照实测显示：在补齐原生编辑与命令入口后，瘦身 AegisPi 仍因宿主协议包装导致任务一–二完成率或交互轮次显著劣于原版 Pi/Roam。 | 进一步坐实路线 A' 劣势，若 E1 同步受阻则迫使 A' 放弃自定义工具包装、改用更彻底的上游原语直通。 |

---

## 12. 最多三个真正值得补做的选型验证

> **声明**：本轮评审**严格只设计判定方法，未执行任何实验** **`[证据不足]`**。以下 3 项验证避开 `V5-VALIDATION.md` 已完成的底座兼容实验，直击决定选型翻转的核心未知。

### 验证 E1（最高优先级 · 决定性门控）：原版 Pi Roam `v1.12.0` Windows 实机可运行性与无 Fork 治理探针
- **验证的决定性假设**：原版未 Fork 的 Pi Roam `v1.12.0` 在 Windows 11 主机（Node `>=26.15.1`）上可稳定日用并可靠回收取消后的命令孙进程，且仅靠**公开插件接口 + `HKLM` Device Policy** 即可实现：(a) 自定义 `ModelProvider` 复用 `operator-credentials.ts`（DPAPI）并在 `streamSimple`/`completeSimple` 入口 Fail-Closed 阻断含合成 `LOCAL_ONLY_CANARY` 的载荷；(b) 服务重启后新会话零摘要模型经 `PromptSection` 注入最新项目事实；(c) 最小自定义 `thingPage` / `VcsBackends` 能渲染一份合成 Wiki Diff 审阅视图。
- **最小验证步骤**（全隔离目录、合成数据、零真实账号）：
  1. 在 Windows 11 隔离目录部署原版 Roam `v1.12.0` + `pi-env` + Node `26.15.1`，记录安装依赖、冷启动、登录摩擦及 `pi-roam stop` 后的 OS 进程表残留情况。
  2. 通过单次管理员命令写入 `HKLM\SOFTWARE\Policies\Pi` `Policy`，仅放行最小探针 `ModelProvider` 插件，验证内置 44 Provider 是否被禁用、探针能否在内存用 DPAPI 解密合成测试密文，并验证含 `LOCAL_ONLY_CANARY` 的主对话与压缩请求均被 Fail-Closed 拦截。
  3. 触发 1 个合成 P6（父先退、孙存活）命令并点击取消，5 秒后检查进程表；重启 Roam 后改写本地合成项目 JSON，开新会话验证无摘要模型即读到最新值，并打开 1 个最小 Wiki Diff 插件页面验证 Web facet 可用性。
- **通过与失败如何翻转路线选择**：
  - **全部通过**：正式放行 **路线 B'（Pi Roam）** 为情景二唯一主宿主，进入 2 周迁移与插件落地期。
  - **任一核心项硬失败**（Win 11 基础稳定性差 / worker 失控 / Node 26 阻塞本机开发 / 公开插件无法无 Fork 拦住 `LOCAL_ONLY_CANARY` 或无法承载最小 Diff 页面）：**直接否决路线 B'**，立即翻转至 **路线 A'（Clean-Break 瘦身版 AegisPi）**。

### 验证 E2（架构收敛验证）：皇冠资产最小抽离 + 插件 UI 承载面干跑对照（Dry-Run）
- **验证的决定性假设**：将 AegisPi 最核心的两块资产（`project-store/match/impacts/handoff` + `vault-writer`/Wiki Diff 核心）抽为宿主无关纯 TS 包后，在 Roam 公开插件 Web facet 约束（禁止直导 Chord、仅用白名单宿主包）下可不借助独立本地 Web 服务完成交互闭环；且其接口胶水层确实远薄于路线 A' 保留的 ~11,000 行自维护前端。
- **最小验证步骤**（轻量接口原型，不重写全量业务）：
  1. 将 `project-*` 核心（~613 行）与 `vault-writer.ts`（174 行，含 4 处原语修复）抽离为无 `AegisHostRuntime`/无 `aegis-gov.sqlite` 依赖的独立目录，确认其原有单测直接跑通。
  2. 对照 Roam `v1.12.0` `apps/roam/plugins/*/web.tsx` 与 `api-surface.test.ts` 约束，手写 1 个最小项目事实面板 + 1 个 Wiki Diff 接受/拒绝动作，核查是否撞上未暴露组件或必须外挂独立页面。
- **通过与失败如何翻转路线选择**：
  - **通过（无需外挂独立后端/独立网页即闭环）**：确认路线 B' 具备 3:1 的真实稳态维护优势，锁死 B'。
  - **失败（被迫外挂独立本地服务与独立前端页形成双宿主）**：直接翻转回 **路线 A'**（单宿主瘦身严格优于双宿主拼接）。

### 验证 E3（消除“宿主拖累模型”怀疑）：同模型、同夹具的任务一–三端到端基准对照
- **验证的决定性假设**：v4.1 试用的交付差距源于缺少纯计算、本地复跑与持久项目背景入口，而非 AegisPi 宿主架构拖累模型表现；且在情景二规则下，选定宿主能以零代跑、零误杀通过任务一–三及全部反例（含误导摘要、退款/重复单、`edit-diff.ts` 边界、并发手改、跨周纠错与跨项目不串事实）。
- **最小验证步骤**（需单独授权小额真实模型预算，固定同一模型、思考档与三套合成夹具）：
  1. 在隔离环境中，用完全相同的合成夹具对跑「原版 Pi Roam + E1/E2 最小插件」与「AegisPi 最小能力对照配置（如若走 A'）」。
  2. 客观记录：独立完成率、人工提醒/代跑次数、授权与跳转次数、Token 与耗时、以及全部反例（含 `node,https://...` CSV、弯引号/CRLF 编辑、外部手改冲突、跨重启纠错）的分项通过/失败结果。
- **通过与失败如何翻转路线选择**：
  - **若原版 Roam + 插件在任务一–二显著更顺滑且经插件守住任务三与冲突反例**：最终确认 **路线 B'** 交付力。
  - **若 Roam 在 `edit-diff.ts`/终端/插件拦截上出现难以优雅规避的回归，而瘦身 AegisPi 追平任务一–二并在任务三与反例完胜**：翻转支持 **路线 A'**（或强制为路线 B' 补齐专用工具替换内置 `edit`）。

---

## 13. 需要维护者最终裁决的问题

以下 6 项问题直接触及产品定义、安全承诺与个人风险偏好，只能由维护者本人拍板 **`[个人判断]`**：

| # | 待裁决问题 | 可选方案 | 真实后果与风险 | 首席评审顾问建议 |
| --- | --- | --- | --- | --- |
| **D1** | **总路线定调：选择情景一（守全部零信任合同）还是情景二（对称精简 S1–S7）？** | A. 情景一（路线 A 留 AegisPi）<br>B. 情景二（抽皇冠包 → E1 门控 → 优先切 B'，败则 Clean-Break A'） | 选 A 保留企业级防线但永久背 ~14 万行泥潭与高升级税；选 B 卸掉 70%–85% 负担但须书面接受 S1–S7 风险边界。 | **强烈建议选 B（情景二）**：单人本机工作站（且任务二已授 OS 账户委托）下，企业级零信任底座的维护税远超其边际安全收益。 |
| **D2** | **S4 强确认：可信本机命令的脱敏输出是否默认允许送往当前前台模型？** | A. 允许合并（选可信本机即允许脱敏/截断诊断送模）<br>B. 坚持物理拆为两维独立授权（允许跑命令但禁止输出送模） | 选 A 释放原生终端调试闭环且消除 B1/`ADR-0030` 最高维护点，用户承担未命中脱敏规则的机密送模风险；选 B 迫使自研拦截且大幅降低开发调试体验。 | **建议选 A**（辅以 `leak-scanner.ts` 真实密钥脱敏与目录级隐私规范），并在使用可信终端时保持基本环境卫生。 |
| **D3** | **Clean-Break 授权：是否同意正式退役 `strict` 档、Stage 1/2、`view1.ts` 与 ~4.2 万行旧治理测试？** | A. 同意发 Clean-Break ADR 归档旧测试并建干净新库<br>B. 坚持兼容 v1–v4 历史测试与 `strict` 单模型合同 | 选 B 将使路线 A' 与 B' 同时窒息（95.3% 旧测试反噬）；选 A 一次性解除历史死锁，退役 `deepseek-flash` 单模型历史合同。 | **必须选 A**：无 Clean-Break 授权，v5 在任何路线下都无法健康演进。 |
| **D4** | **Windows 环境接受度（仅路线 B'）：是否接受在主工作机上安装非 LTS `Node >= 26.15.1` 及一次性 UAC 写入 `HKLM\SOFTWARE\Policies\Pi`？** | A. 接受（以版本管理器隔离 Node 26 给 Roam，用一次脚本锁 `HKLM` 策略）<br>B. 拒绝（坚持全机锁定 Node 22 LTS 且不碰 `HKLM` 注册表） | 选 B 等于直接否决路线 B'，立即锁死走 **路线 A'（Clean-Break 瘦身 AegisPi + Node 22 兼容 Pi SDK 1.12）**。 | **建议选 A 进入 E1 实测**；用隔离便携版 Node 26 跑 Roam 不污染日常项目 Node 22 环境。 |
| **D5** | **低频功能去向（S7）：Docker 写入、自研 IMAP/SMTP 发信、GitHub 自动写入、影子回放、NL 定时如何处置？** | A. 全部移出 v5 核心（发信/推送改草稿交接或标准 MCP，Docker 延期为可选插件，其余删除）<br>B. 保留部分连接器在核心内随行迁移 | 选 B 将把 ~9,000+ 行重代码带进 v5，大幅抵消减负收益；选 A 让首版聚焦“对账 + 修项目 + 项目接续 + Wiki/记忆”。 | **建议选 A**：保留 `<Vault>/AegisWiki/`、项目、记忆、研究、关注 5 大高复利资产，砍掉或外置全部低频重连接器。 |
| **D6** | **过渡期纪律：是否严格执行“先抽皇冠包 → E1 门控 → 2 周迁移归档 v4.1”，拒绝长期双宿主并行？** | A. 严格执行唯一主宿主纪律（超过 2 周验证期即归档 v4.1，绝不同时迭代两套外壳）<br>B. 允许 AegisPi 与 Roam 长期并存各用一半 | 选 B 会迅速演变为最糟糕的双份维护与数据割裂。 | **必须选 A**：唯一主宿主纪律是单人维护者防精力枯竭的硬约束。 |

---

## 14. 附录：证据边界与独立复核清单

### 14.1 实际核查过的本地仓库基线与文件清单

- **本地分支与提交** **`[事实]`**：
  - 分支：`codex/v5.0.0`（`.git/HEAD` → `ref: refs/heads/codex/v5.0.0`）
  - HEAD 提交：`35dc5e611565f3f1d895d5b141d32722b1e84152`（发行基线 v4.1.0，v4.1.1 已合并未发行，v5 尚未开发；外部读者可对照 v4 合并树 [`5318c4136f1f5e25889cb20676c161edd94779f3`](https://github.com/NorthAdb/AegisPi/tree/5318c4136f1f5e25889cb20676c161edd94779f3)）。
  - 本轮以工作区实际文件为准，包含未提交与未跟踪的规划与评审文档。
- **已实际核查的本地文档**：
  - 规则与选型框架：`AGENTS.md`、`docs/planning/V5-ROUTE-REVIEW.md`
  - 规划、实验与历史实现：`docs/planning/V5-PROPOSAL.md`、`docs/planning/V5-VALIDATION.md`、`docs/v4/V4.1.1-IMPLEMENTATION.md`、`docs/v4/releases/V4.1.0-IMPLEMENTATION.md`、`docs/v4/FEATURES.md`、`docs/v4/ARCHITECTURE.md`
  - 架构决策记录：`docs/adr/0026-in-flight-revocation.md`、`0027-pi-sdk-and-execution-environment.md`、`0028-work-modes-and-local-trust.md`、`0029-computation-and-tool-results.md`、`0030-project-continuity-and-grants.md`
  - 历史 Gemini 评审（仅用于盲区复盘与结论校正）：`docs/planning/reviews/V5-GEMINI-REVIEW.md`、`V5-GEMINI-REVIEW-2.md`、`V5-GEMINI-REVIEW-3.md`
- **已实际核查的本地源码与测试**：
  - 全仓目录规模、跨层导入与 `@earendil-works/*` 边界扫描（`src/` 204 文件、`web/src/` 77 文件、`docker/` 6 文件、`scripts/` 3 文件、`tests/` 193 文件、`evals/` 34 文件）
  - 核心关键源码精读：`src/index.ts`、`src/governance/{db,policy,approvals,budget,usage,credentials,operator-credentials,operator-settings,request-authority,effects,recovery,scanner,vault-privacy,project-store,project-match,project-impacts}.ts`、`src/capabilities/cognitive/{vault-writer,wiki-anchors,wiki-facts,watch-condition,wiki-store,wiki-index}.ts`、`src/capabilities/workspace/{path-jail,docker-sandbox,importer}.ts`、`src/capabilities/web/http.ts`、`src/capabilities/memory/{store,tokenizer,dreaming}.ts`、`src/runtime/{harness,models,code-mode,project-context,project-handoff,background-workers,shadow-replay}.ts`、`src/runtime/pi-sdk/{request-guard,trace-boundary,signal-delivery}.ts`、`src/web/{auth,view1,projection,server}.ts`、`tests/suites/regression.ts`

### 14.2 实际核查过的上游固定版本 Commit、文档与源码清单

- **上游仓库**：`https://github.com/earendil-works/pi`（公开只读核验，2026-12-26） **`[事实]`**
  - `v1.11.0`：`968e93846beaa5c881d32ed95dd8b7be072e323f`（2026-12-21T21:53:41Z）
  - `v1.12.0`：`145f6b3a1f9239e82e587ad60a17290227ae1b55`（2026-12-25T18:26:38Z，领先 `v1.11.0` 600 commits）
  - `main`：`99807607b652a36197568751315ed14405b5c9d4`（2026-12-26T02:57:13Z）
- **已实际核查的上游文档与源码**：
  - 根仓及全 6 个底层包 + `apps/roam` 的 `package.json`（核实 `engines.node`）与 `apps/roam/src/minimum-node.ts`、`apps/roam/src/bin.ts`、`apps/roam/src/config/{places,os-policy,pi-config}.ts`
  - 文档：`apps/roam/README.md`、`apps/roam/docs/{plugins,sessions,harness,base,data,install,target-api}.md`、`apps/roam/docs/recipes/rc-approvals/worker.ts`、`apps/roam-windows/README.md`、`packages/{env,codemode}/README.md`
  - 插件源码：`apps/roam/plugins/{providers/{server,worker,held-provider,models-in-use,compatible-requests,cache-warming,contract,contract.worker,README},harness/{runtime,agent-parts,settings,wakeups,contract.worker},sessions/{naming,spend},tools/worker,environments/{worker,local-mode},secrets/file-vault,ssh/runtime,vcs/contract.server,coding/project,subagents/worker,model-tools/model-calls,markdown-documents/README,prompt/README,backup/README}.ts/.md`
  - Durable / AI 源码：`packages/durable/src/harness/{types,generation,scheduler,tool,usage,compaction}.ts`、`packages/durable/src/env/node.ts`、`packages/durable/src/codemode/models.ts`、`packages/durable/src/storage/{sqlite/schema,store/tables}.ts`、`packages/ai/src/types.ts`

### 14.3 未访问 / 禁止访问边界

- 严格未读取 `.env`、本地私有基线（如 `owner-baseline.local.md`）、真实账号/邮件/日记/API Key 等任何私有数据。
- 严格未读取任何其他评审者本轮产出的路线评审报告（保持 Gemini 路线评审完全独立）。
- 严格未修改仓库任何既有代码/配置/锁文件，未安装依赖，未运行测试、构建、git 写操作或真实模型实验。

### 14.4 明确的 `[证据不足]` / 未知项清单

以下事项在当前证据边界下明确标记为 **`[证据不足]`**，严禁当成既定事实外推：

1. **Roam `v1.12.0` 在真实 Windows 11 主机上的长期日用稳定性**：包括 Node `26.15.1` 与本机工具链共存、`pi-roam stop` 强杀与 detached worker 实际残留频率、`HKLM` Device Policy + 自定义 `ModelProvider` 实机表现，以及 Web facet 承载 Wiki Diff 审阅的真实交互上限（待 E1/E2 补证）。
2. **五大尚未执行的产品级验收（H1 / H3 / H5 / H6 / H7）**：尤其是原版 Pi/Roam vs AegisPi 的同模型四文件对账对照、无只读桥接的 QuickJS 32 KiB 限额是否够用、以及真实长开发日志下 B1 与扫描器的误报率（待 E3 补证）。
3. **真实 `pi-env` daemon 内部无 Job 降级的发生概率**：`V5-VALIDATION.md` §13 的 80 次嵌套 Job 探针全成功，但从未在真实 `pi-env` daemon 上复现过降级。
4. **上游关键工单的真实交付时间表与 Alpha 插件 API 稳定周期**：`ERNDL-1059`（Windows 加固）、`ERNDL-1712`（迁移还原点/回滚）、`ERNDL-1375`（安装包内置 `npm`）、`ERNDL-1634`（`/v1/search`）及 `target-api.md` §17 均无公开承诺发布日期。
5. **未来 Pi `1.12+ / 2.x` 对底层 SDK 兼容 Node 22 的持续周期**：目前 `v1.11.0`/`v1.12.0`/`main` 全部底层 6 包均保持 `Node >= 22.19.0`，但无法保证未来大版本不会跟进提升 Node 最低版本。
