# AegisPi v5 方案第二轮独立技术评审报告（Gemini）

> **评审基线**：仓库 `D:\AegisPi\aegis-pi`，分支 `codex/v5.0.0`（HEAD `2132f45`，相对 `v4.1.0 @ 57c41cf` 仅规划文档变动，`src/`、`web/src/`、`scripts/` 业务源码**零改动**）。\
> **评审对象**：[`docs/planning/V5-PROPOSAL.md`](../V5-PROPOSAL.md)（第四版，895 行）及其中 §10 对第一轮评审 [`docs/planning/reviews/V5-GEMINI-REVIEW.md`](V5-GEMINI-REVIEW.md)（`V5-R01`–`V5-R16`）的逐项复核，结合仓库完整源码、已安装 `node_modules/@earendil-works/*@1.10.0` 产物、与实时核验的 Pi 官方上游（npm `latest` `1.11.0`、GitHub tag `v1.11.0 @ 968e93846b`、`main @ 5bf9cb4713`）。\
> **边界声明**：本报告为**只读独立评审意见**，未修改 `V5-PROPOSAL.md`、第一轮报告、`AGENTS.md`、ADR、源码、依赖锁文件或测试，未读取 `.env`/私有数据/凭据，未执行付费模型调用，亦不构成开发、升级或发布授权。

**证据分级约定（全文严格区分）**：
- **`[本地源码]`**：直接核验自当前工作区源码、`node_modules/@earendil-works/*@1.10.0/dist/`、测试、脚本与 ADR。
- **`[上游实证]`**：直接核验自 npm registry（2026-12-23T10:58–11:05Z）与 `github.com/earendil-works/pi` 的 `v1.10.0`（`23b38e60d3`）、`v1.11.0`（`968e93846b`）与未发布 `main`（`5bf9cb4713`），**严禁把 `main` 未发布提交混充为已发布能力**。
- **`[静态推演]`**：基于源码控制流、类型签名与 SQL Schema 的严格推理，尚未经实机运行验证。
- **`[独立判断]`**：基于上述事实给出的架构取舍、范围界定与裁决建议。
- **`[未验证项]`**：受只读边界限制未实测的项目，统一汇总于第 10.2 节。

---

## 1. 总体评价

### 1.1 第四版相对第三版的实质进步

第四版是一次诚实、克制且高质量的迭代。相比第三版，它在以下五个方面取得了实质进步：

1. **安全边界回归诚实**：正式采纳 `V5-R11`，承认 Windows DPAPI `CurrentUser`（无附加熵）与 Linux 同 UID `0600` 主密钥在同账户 Shell 下无法隔离，不再用“13 类扫描 + 清空 env”伪装成隔离边界，并将前台本机权限与后台任务硬隔开。
2. **文件写入契约纠偏**：`V5-R05` 与 `V5-R07` 抓住了第一轮评审的两处技术硬伤——一是 `ExecutionEnv.writeFile` 缺乏预期摘要参数，用 `lastReadDigestByPath` 在环境层伪造 CAS 在设计上不成立；二是 `1.10.0` 的 `path-utils.js` 在进入 `ExecutionEnv` 之前就已无条件剥离 `@` 并改写 `U+3000`，单靠 `ExecutionEnv` 入口无法还原原始路径。
3. **验证与验收方法显著成熟**：采纳 `V5-R02`，将同版本基线（`A` 原版 `pi 1.10.0`、`B` `v4.1.0`、`C0` 候选 on `1.10.0`、`C1` 升级版）拆开对照，加入 2–3 项留出合成题，并把确定性故障注入从真实模型调用中剥离。
4. **个人产品聚焦更清晰**：将「任务三：下周接着上次做」摆回一等公民位置，收窄了宽泛记忆空间重构（D4）与首次配对（D6）的默认承诺，明确区分 Persona、Memory、Project、Wiki、Quote 五类资产语义，并采纳了 `ChatActivity` 失败详情、原位授权、保留草稿与工具能力可见性（D7）。
5. **诚实剥离了路线选项**：在 §7 将“留在 `1.10.0`（路线 A）”“仅升六包（路线 B）”“升六包加 `pi-env`（路线 C）”拆成可对比的三条路线，并承认未发布修复不能计入已有能力。

### 1.2 第四版仍存在的四个核心问题

1. **方案层面“一边减法、一边加码”，首版工程面比第三版更宽而非更窄**：虽然把宽泛记忆和首次配对降为条件候选，但第四版同时把「跨重启项目接续（含 `progress`/`pending`/`next` + 回执提取 + 全链路撤权）」「双轨文件栈」「3 工作方式 × 2 信任档 × 运行中仅分析切换」「优先目标路线 C（含未发布的 `pi-env` 修复）」全部堆进了首版边界，却仍保留了“仅当持续授权和本机执行**均**未成立时才重评大版本”（`V5-PROPOSAL.md:56`）的模糊出口，缺乏清晰的减压阀。
2. **路线选型出现自相矛盾**：§7 一方面强调六包升级与 `pi-env` 分开决定、且承认 `1.11.0` 仍缺 Windows `windowsHide: true` 修复，另一方面却把 **路线 C** 标为“优先目标”（`L735`）。本轮对 6 个包的逐文件哈希比对表明，**路线 B（升现有 6 包至 `1.11.0`/`1.11.1`，不引 `pi-env`）** 才是变更面最小、长期维护成本最低、且立即能落地的 v5.0 目标。
3. **源码深水区仍有 5 个高危盲区（`V5-B01`–`V5-B05`）被两轮之前共同漏掉**：前台 Watchdog 实为纯观察零干预；生产默认 `compactionKeepRecentTokens=2048` 叠加去除 `slotName="*"` 后的 `slotName="compaction"` 授权死锁将直接杀死所有长循环任务；系统提示词实质裸奔且与可信本机矛盾；带活跃项目背景的对话调用摘要交接必返 `403`；`bash.js` 在 `afterTool` 之前就把未脱敏流式输出 `PROGRESS_COMMIT` 写进了 `pi-durable.sqlite`；`slot_name='*'` 通配泄露不只在 Persona，还存在于 Memory 和 Workspace 设置三条路由。
4. **工作方式状态空间过度组合**：`trustProfile (standard | strict)` × `3 工作方式` × `运行中仅分析` × `遗留 3 Stage` 既包含非法组合，又与现有 `vault-history.ts`（暂停即删空历史工具调用和结果）冲突，且在文内存在 7 处跨章自相矛盾与编辑残留（`V5-B08`）。

### 1.3 距离维护者正式裁决还差几步

**只需 3 步即可进入正式 ADR 裁决，无需再写第五版大纲**：
1. **收口 4 项架构裁决**：锁定 SDK 为路线 B（路线 A 仅作前置 Spike 基线、路线 C 延至 Spike 3 后/v5.1）；采用「受管 L2 最小文件栈 + 薄包装原生文件工具 + 极薄 `ExecutionEnv.exec` 流式拦截装饰器」取代“纯裸原生工具”与“25 方法自研 VFS”两个极端；将工作方式精简为「`strict` 单冻结档 + `standard` 两根正交可见轴」；补齐 `V5-B01`–`V5-B07` 设计缺口并修正 `V5-B08` 文内冲突。
2. **完成 4 项隔离短实验（零生产改动）**：① 同模型 `1.10.0` A/B 基线对照（去混杂模型上限）；② QuickJS 放行 `api()` + 禁 `env` 溢写验证；③ `NodeExecutionEnv` Windows 进程树/孤儿泄漏压测（裁决是否真需要等待 `pi-env`）；④ `aegis-gov.sqlite` v26 轻量迁移与长循环 Compaction 验证。
3. **按需签署 4 份增量 ADR**：① 三层信任边界与本机命令同账户风险接受 ADR（修订 `ADR-0004`/`0008`）；② 路线 B 六包升级至 `1.11.0`/`1.11.1`（修订 `ADR-0019` 及 `layer-boundary.ts`）；③ Code Mode 默认开启与 `api()`/溢写约束（修订 `ADR-0006`）；④ 窄范围项目接续持久化与明确槽位撤权（局部替代 `ADR-0024`，保留 `ADR-0025`）。

---

## 2. 第一轮 16 项意见的再次裁决

> **重要前置事实核验**：通过只读检查 `git diff --stat 57c41cf..HEAD` 与 `git status` 确认，当前 `codex/v5.0.0`（`2132f45`）相对 `v4.1.0`（`57c41cf`）在 `src/`、`web/src/`、`scripts/` 下**改动文件数为 0** `[本地源码]`。因此，第四版 §10 中的全部「采纳 / 调整」**目前仅停留在方案文本层，所有已在源码定位的缺陷（`harness.ts`、`ChatActivity.tsx`、`code-mode.ts`、`index.ts:924`、`watchdog.ts` 等）在当前代码中均尚未修复**。

> **第一轮自我纠偏声明**：经本轮交叉复核，本评审坦诚撤回第一轮报告中两处缺乏实测依据的定量估计——“项目接续每日减少 3–8 次打断”与“Persona 覆盖 80% 偏好”；同时修正第一轮在 `V5-R05`（25 方法自研 `AegisExecutionEnv` + `lastReadDigestByPath` CAS）、`V5-R07`（以为可在 `ExecutionEnv` 内修 `1.10.0` 路径改写）、`V5-R08`（高估前台 Watchdog 立即误杀）、`V5-R10`（把升级六包与 `pi-env` 捆绑否决）及 `V5-R12`（误称 `workspace_read` 在 `models.ts` 完全无检查）上的过度推断。

| 原编号 | 第一轮判断 | Codex 复核意见 | 第二轮最终判断 | 依据 | 是否仍需调整 |
|---|---|---|---|---|---|
| **V5-R01** | 首版耦合 6 条高风险轴；若 D5 被阻断应明确发 `v4.2` 而非残缺 `v5.0`。 | **调整**：已分基础与候选；D5 失败记任务二未交付并重评，但不机械预定 `v4.2`。 | **仍坚持第一轮意见** | 接受“不提前锁死命名字符串”，但第四版实际工程面比第三版更宽（任务三升格 + 双文件栈 + 三模式 × 仅分析 + 优先路线 C），且 `L56` 允许“仅 D5 失败仍发 v5.0”与 `L755` 自相矛盾 `[本地源码]`。必须建立明确减压阀。 | **需要**：消除 `L56`/`L755` 矛盾，锁定“任务二未交付不发 v5.0”。 |
| **V5-R02** | 验收缺同版本对照组、留出题与单轮确定性故障注入；两次对账不能证明泛化。 | **采纳**：补入 `A`/`B`/`C0`/`C1` 对照、2–3 留出合成题、故障注入与比率记录。 | **部分同意** | 核心方法论已被第四版充分吸收；但仍漏 4 项关键用例（长循环压缩、前台 Watchdog、运行中仅分析撤权、Prompt Cache 命中率），且验收表 `L775-778` 仍残留已降级的配对/泛偏好项 `[本地源码]`。 | **需要**：补 3 项硬验收项、设效率排查阈值（如 `C/A > 2x` 触发归因）并清理残留行。 |
| **V5-R03** | `harness.ts:741-758` 静态注册 16 工具且 `tool_search` 只滤自定义 MCP，暴露死工具。 | **采纳**：区分注册、延迟发现与当前可执行；设置页保留未配置项可见。 | **部分同意** | 方向完全一致，但源码中缺陷未修，且第四版未明确要求用**单一 L3 能力解析器**替代当前散落于 `harness`/`aegis-policy`/`watchdog`/`ChatActivity` 等处的 8 份漂移工具清单 `[本地源码]`。 | **需要**：明确单一解析器及清理漂移工具清单；同时令 D7 隐藏已坏的 `skill_run_script`。 |
| **V5-R04** | `ChatActivity.tsx:88-90` 丢弃失败输出；缺 Diff/产物保存非 `.md/.txt` 入口。 | **采纳**：补失败回执、退出码、差异与产物；指正 `L88` 仅隐藏前端展示不影响模型。 | **问题已被第四版充分回应** | 接受 Codex 对 `L88` 仅影响 UI 的精确指正；第四版 §5 原型完整回应了失败详情、Diff 与未验证标识。实施时需同步放开 `ChatWorkspaceBridge.tsx:124-126` 仅限 `.md`/`.txt` 的保存限制 `[本地源码]`。 | **微调**：补一句放开 `ChatWorkspaceBridge` 文件后缀限制。 |
| **V5-R05** | 建 L3 `AegisExecutionEnv` 统一包装原生工具，用 `lastReadDigestByPath` 做 CAS。 | **调整**：拒建 25 方法自研 VFS 与假 CAS；拆成“可信本机原生工具”与“受管工作区 L2 工具”。 | **原判断需要修正** | **同意 Codex 两点指正**：`ExecutionEnv` 有 24+1 方法且 `writeFile` 无预期摘要参数，`edit.js:76-94` 内部重读会击穿 `lastReadDigestByPath` `[本地源码]`。**但反驳 Codex 裸分流**：可信本机仍需**极薄 L3 `ExecutionEnv.exec` 装饰器**（截断 `bash.js` 进 `LiveDoc` 前的流式明文与溢写）+ **5 条防误伤薄包装**（见 §3.2）。 | **需要**：改采“受管 L2 工具 + 薄包装原生工具 + 极薄 `exec` 装饰器”，避免纯裸原生漏出凭据与来源账本。 |
| **V5-R06** | `code-mode.ts` 封 `api()`、13 类扫描误抹、`env` 触发 `createTempDir` 溢写。 | **采纳**：逐项处理；先验纯计算，读桥接不自动纳入所有只读工具。 | **问题已被第四版充分回应** | 本轮再次核验全部 4 处源码（含 `aegis-policy.ts:100-105` 对嵌套调用也执行 `boundCodeModeOutput`），并确认 `code-mode.ts:111` 仅需 `Object.defineProperty(filtered, "env", { value: undefined })` 一行即可阻断 `createTempDir` 落盘 `[本地源码]`。 | **无需大改**：实施时落实 `filtered.env = undefined` 与取消嵌套误抹。 |
| **V5-R07** | 留在 `1.10.0` 并在 `AegisExecutionEnv` 内绕过 `path-utils.js` 与 `edit-diff.js` 模糊匹配。 | **调整**：`1.10.0` 在进入环境前已丢失路径信息无法恢复；`1.11.0` 修路径未修模糊匹配。 | **原判断需要修正** | **完全同意 Codex 对 `path-utils.js` 的指正** `[本地源码]`。同时实证上游 `main @ 5bf9cb4713` 的 `edit-diff.ts` 与 `1.10.0`/`1.11.0` 字节完全相同（`70f486d5d5e5`）`[上游实证]`。升 `1.11.0` 根治路径问题，再加 ~35 行 L3 严格匹配前置守卫根治模糊改写。 | **需要**：把 ~35 行 `edit` 严格匹配守卫规则写入定稿（结构化/受管硬拒绝，开发代码仅容忍行尾空白）。 |
| **V5-R08** | Watchdog 未识原生工具会导致长循环被误杀。 | **调整**：旧进展统计未覆新工具，但已有探索/重复/错误判断；避免每次调用重置保护。 | **部分同意** | **接受指正**：前台当前不会误杀——因为 `watchdog.ts:201` 前台根本**只观察不干预**（引出新 P0 问题 **`V5-B01`**）`[本地源码]`！但实证 Watchdog 对原生工具确有 **4 处结构性误判**（`VOLATILE` 抹 `offset/limit` 致翻页第 3 次假停滞、`command` 不在 `TARGET_KEYS` 致 3 条不同命令假停滞、3 次编辑同文件假停滞、`exit_code` 缺失致误判）`[本地源码]`。 | **需要**：按 §3.3/§4 `V5-B01` 明确前台干预策略与原生工具指纹/文件状态防震荡算法。 |
| **V5-R09** | `src/index.ts:924-929` `skillScriptRunner` 漏传快照必抛错；`worker_run_sandbox_job` 主对话必拒。 | **采纳**：补最小输入快照，主对话移除后台 Worker 工具；不扩大为技能重写。 | **部分同意** | 方向完全一致，但两处源码缺陷未修；且第四版 `L759` 将 `skillScriptRunner` 放入“触及再处理”却未要求 D7 在修复前隐藏 `skill_run_script`，导致模型仍会踩中必抛错陷阱 `[本地源码]`。 | **需要**：明确“修前 D7 必须隐藏 `skill_run_script`”。 |
| **V5-R10** | 留在 `1.10.0`（路线 A），拒绝 `1.11.0` 与 `pi-env`。 | **待证**：接受 `pi-env` 弹窗/体积风险，但反对一律锁死 `1.10.0`；§7 将路线 C 列为“优先目标”。 | **原判断需要修正** | **纠偏第一轮**：第一轮把六包升级与 `pi-env` 捆绑否决，低估了 `1.10.0` `path-utils.js` 带来的工具 Fork 成本。**反驳第四版**：截至 2026-12-23，`1.11.1` 仍未发布，`pi-env@1.11.0` 仍弹窗 `[上游实证]`。最终裁决：**v5.0 目标改为路线 B（升 6 包至 `1.11.0`/`1.11.1`，不引 `pi-env`）**，路线 A 仅作 Spike 基线，路线 C 延至 Spike 3 后/v5.1。 | **需要**：撤销路线 C 的“优先目标”标签，确立路线 B 为 v5.0 目标。 |
| **V5-R11** | 同账户命令使 DPAPI `CurrentUser`/Linux `0600` 与历史强隔离承诺在 Shell 进程失效。 | **采纳**：诚实重构安全边界与矩阵，前台本机许可禁传后台。 | **问题已被第四版充分回应** | 方向已被第四版完整吸收；但 §4 仍将“工作方式”与“信任档”交叉出过多冗余状态，建议按 §3.3 收敛为单冻结 `strict` + `standard` 两根正交轴 `[独立判断]`。 | **微调**：简化工作方式与安全矩阵表述，消除自相矛盾。 |
| **V5-R12** | 扩展 D3 排除清单 + 通用机密扫描；`models.ts` 流式中途撤权未覆盖 `workspace_read`。 | **调整**：避免 `*secret*` 误杀；指正 `models.ts` 已有发送前与部分增量检查，仅 `mayPublish` 有 Vault 条件。 | **部分同意** | **接受指正**：`beforeSend()` 确实检查 `workspace_read`，且 `*secret*` 会误杀 `secret-manager.test.ts`。**坚持核心缺口**：源码证实 `models.ts:1343` 仅对 `vault_read` 设 `mayPublish`，`L1369` 只停 UI SSE 预览，**中途撤权 `workspace_read` 仍会把完整回复与 `toolCall` 落盘进 `pi-durable.sqlite`** `[本地源码]`。详见 §3.4。 | **需要**：采用双层零误杀敏感排除，并在撤权时主动 `abort` 在途请求（或窄修 ADR-0020）。 |
| **V5-R13** | 取消 D6 首次自动配对；仅修 `auth.ts` 端口隔离 Cookie。 | **调整**：区分 Cookie 名不是端口安全隔离；首次登录体验未完全解决，配对有条件保留。 | **部分同意** | **接受技术指正**：按 RFC 6265 §8.5，按端口命名 Cookie 只是**防多实例互踢**而非端口安全隔离。**坚持延后 RFC 8628 配对**：30 天 Cookie 下配对收益极低而协议审计面过大；仅修 `manage-local.ps1` 双开/健康门禁 + `aegispi_session_<port>` + 启动自动复制口令即可覆盖 99% 场景（详见 §3.6）。 | **需要**：将 RFC 8628 配对明确延至 v5.2+，仅保留脚本与防互踢修复。 |
| **V5-R14** | 保留窄项目接续，普通偏好靠 `SOUL.md`，合并双翻页；估日省 3–8 次打断 / 80% 覆盖。 | **调整**：同意语义分离与项目接续优先；指正 `projectContext()` 缺进展/下一步，且“3–8 次 / 80%”无实测依据。 | **部分同意** | **撤回无实测数字**，并认同需补 `progress`/`pending`/`next`。**反驳第四版两处残留复杂性**：① 应将条件候选“普通个人记忆持续继承”彻底移出 v5.0（`memory_notes` 缺元数据列）；② 应合并 3 种翻页 + 1 压缩为单一“新对话 ▾”入口，并先修活跃项目下摘要交接必报 `403`（`V5-B04`）与 3 处 `slot_name='*'` 泄露（`V5-B05`）`[本地源码]`。 | **需要**：彻底砍掉 v5.0 泛记忆继承候选，收敛翻页入口，纳入 v26 小迁移。 |
| **V5-R15** | 解决单全局目录、跨页跳转丢草稿、连接器重复展示与逐文件摘要锁。 | **采纳**：可选项目目录、原位授权保草稿、去重连接器展示。 | **部分同意** | 第四版方向完全正确，但未明确每项目 `workspace_root` 的 v26 落表方式，也未指出需替换 `ChatView.tsx:375` 拼接纯文本引用字符串的脆弱机制 `[本地源码]`。 | **需要**：补足 v26 存储定义与结构化引用载体。 |
| **V5-R16** | 债务分级治理：合并提交底层、延后删同步 Docker 与 Stage 清理。 | **调整**：指出 `inspectDockerEnvironment` 有测试调用、裸 CLI 默认 Stage 1、三类业务事务不同、不以测试行数比/表数断言冗余。 | **同意 Codex 的修正** | 核实三项反驳均成立：`inspectDockerEnvironment`（`L177`）被 2 个安全/浏览器测试调用；`host-options.ts:24` 裸 CLI 默认 `stage="1"` 锁死环回出口；仅抽取 L2 `atomic-file-commit.ts` 底层原语（顺手补强 `importer.ts:129-141` 缺失的 `wx`/`BigIntStats` 复核）而不合并三类业务事务 `[本地源码]`。 | **无需大改**：按第 6 节七类存废清单精确执行。 |

---

## 3. 双方关键技术分歧

### 3.1 SDK 升级、`pi-env` 与 Pi 上游 12 组件真实关系（专题 A，`V5-R07`、`V5-R10`）

#### 1. 实时上游状态核验（2026-12-23T10:58–11:05Z `[上游实证]`）

| 渠道 | 确切版本 / 提交 | 发布或提交时间 | 关键事实 |
|---|---|---|---|
| **npm `latest`**（全部 10 个 `@earendil-works/*` 包） | **`1.11.0`**（`1.11.1` **尚未发布**） | 2026-12-21T22:17–22:27Z | 除 `pi-roam`（`node >=26.15.1`）外，其余 9 包均声明 `node >=22.19.0`。 |
| **GitHub Release / Tag**（`earendil-works/pi`） | 最新正式标签 **`v1.11.0`**（`968e93846b`） | 2026-12-21T22:24:09Z | `v1.10.0` 为 `23b38e60d3`（2026-12-11）。不存在 `v1.11.1` 标签。 |
| **GitHub `main`**（未发布） | **`5bf9cb4713`**（较第一轮 `2411087` 继续推进） | 2026-12-23T10:33:03Z | 包含未发布修复：`pi-env` `windowsHide: true`（`connection.ts:571-573`、`ssh.ts:184,267`）与 `#11613` `ExecutionError.exited`。**均不在 npm `1.11.0` 内**。 |
| **AegisPi 锁定基线**（`codex/v5.0.0 @ 2132f45`） | 6 包锁定 **`1.10.0`**，未装 `pi-env` | `package.json:10-16` | Node `22.23.5`、内置 SQLite `3.54.1`、npm `10.9.9`。 |

#### 2. Pi 上游 12 组件的真实依赖与职责边界

```text
[Pi Coding Agent] (应用级 TUI/CLI SDK；依赖 pi-agent-core + pi-ai + pi-codemode + pi-mcp；严禁导入)
   └─ 使用内存临时循环 [pi-agent-core] (仅依赖 pi-ai；AegisPi 与 Durable 均不用)

[Pi Roam] (完整多人 Web/桌面应用，强依赖 Node >=26.15.1，Windows 仍为实验性 ERNDL-1059；仅借鉴设计模式)
   └─ 依赖 chord Store + pi-durable + pi-env + pi-ai + pi-codemode + pi-mcp

AegisPi L3 (src/runtime/) ──▶ [pi-durable] (持久状态机、任务图、确定性重放、Hooks、经 chord/sqlite 访问 SQLite)
   ├── 模型调用 ───────────▶ [pi-ai] (供应商适配、模型目录、流式解析 — 由冻结的 src/runtime/models.ts 接管)
   ├── 脚本编排 ───────────▶ [Code Mode] (pi-codemode + pi-durable/codemode：日志重放、api() 发现)
   │                            └─ 运行于 ──▶ [QuickJS] (quickjs-wasi@3.6.2 WASI VM：无 FS/进程/网络)
   ├── 原生工具协议壳 ─────▶ [native file tools] (pi-durable/tools：read/write/edit + bash/powershell)
   │   (只管 Schema/截断/Diff/队列，全部 I/O 委托给 ExecutionEnv)
   │                            ├─ Node 直连实现 ─▶ [NodeExecutionEnv] (fs/promises + child_process + Win taskkill /T；零 Path Jail/CAS)
   │                            └─ 守护进程实现 ──▶ [DaemonCommandsExecutionEnv] (pi-env：Node 读写文件 + Rust 守护进程跑命令/列文件；非沙箱)
   │                                                   └─ 启动 Rust 二进制 ─▶ [pi-env] (50.78 MiB：RPC、Win Job Object/ConPTY、SSH/Radius)
   └── 操作系统级强隔离 ───▶ [Docker] (AegisPi L2 docker-sandbox.ts & sandbox/：--network none、无凭据、只读快照+受管导入)
```

**需要澄清的 3 处概念误区与一批尚未利用的成熟上游能力 `[上游实证]`**：
- **澄清 `chord@1.11.0` 的“Store schema v4 破坏性变更”**：该破坏性变更作用于 **Chord `Store` 抽象**（`pi-durable/storage/store`，供 Roam 使用）。AegisPi 使用的是 `openNodeSqliteStorage`（`pi-durable/storage/sqlite/node`）；逐文件哈希比对证实 `pi-durable/storage/sqlite/{migrations,schema,storage,node}.ts` 与 `chord/src/sqlite/migrations.ts` 在 `1.10.0 ↔ 1.11.0` 之间**字节完全一致**（`d6fe5cbb3bf6` 等）。尽管如此，因 `1.11.0` 新增了 JSON 负载字段（`subject`、`afterRun.summary`、`pi.codemode.deadline`），`AGENTS.md §3` 的配对备份与“旧版不得打开升级后执行库”红线仍须严格遵守。
- **澄清 `pi-env` 进程回收语义误解**：`pi-env` 的 `DaemonCommandsExecutionEnv` 在 Windows 上并非“保证所有子进程死亡”：第一，`sys/windows.rs:1363-1369` 调用 `own_job(&held).ok()`，一旦 Job Object 创建/绑定失败会**静默降级为 `None` 继续执行**；第二，命令正常退出时 `Group::release()`（`sys/windows.rs:1419-1424`）会主动清除 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`，后台常驻进程（如 `start /b`、`server &`）会**刻意存活**至命令与守护进程退出之后；第三，`localDaemon()`（`ssh.ts:481-496`）无运行时二进制 SHA-256 校验（仅依赖安装期锁文件）。
- **上游已有但 AegisPi 尚未接入的成熟能力**：
  - `1.10.0` 现成：`pi-codemode` `api()` 发现（被 `code-mode.ts:18` 拦住）、`callers: ["model"|"tools"]` 与 `deferred: true`、`createPowerShellTool`、`NodeExecutionEnv` `PI_BASH_COMMAND` >8 KiB 绕行。
  - `1.11.0` 新增：`ShellOutputOptions`（可调 `maxLines`/`maxBytes`）、`POWERSHELL_TELEMETRY_OPTOUT=1`（省 ~25ms/次）、`ToolRegistration.subject`（参数被截断后仍保留 `{ path }`）、`onRunEnd` 只读观察钩子、`recordUsage` 事后补充记账（不可替代请求前微美元预留硬顶）、Code Mode 挂起释放线程（#12026）、`tool_unavailable` 引导、**`pi-mcp` 自定义 OAuth `fetch` 选项**（可直接接入宿主 DNS Pin/SSRF 防护）及延迟加载 `node:http`。

#### 3. 路线 A / B / C 综合成本对比与明确裁决（`V5-R10`）

| 评估维度 | 路线 A：留在 `1.10.0`（6 包） | **路线 B（推荐 v5.0 目标）：仅升现有 6 包至 `1.11.0`（或 `1.11.1`），不引 `pi-env`** | 路线 C：升 6 包 + 引入 `pi-env` |
|---|---|---|---|
| **路径保真（`@types`、`U+3000`）** | `path-utils.js` 在进 `ExecutionEnv` 前就破坏入参，必须写脆弱参数绕行或 Fork 474 行 `read`/`write`/`edit`。 | **上游原生根治**（`resolveWriteToolPath` 精确写，`resolveReadToolPath` 精确优先）。 | 同左。 |
| **AegisPi 业务源码破坏性改动** | 0 行 | **0 行**（唯一破坏点 `Conversation.abort()` 返回值在 `harness.ts:3295` 本就被丢弃；SQLite 4 个存储文件字节一致）。 | 0 行 + 新增守护进程生命周期、连接、溢写隔离适配。 |
| **治理与 CI 仪式成本** | 零（`ADR-0019` 不动） | 一次性 `ADR-0019` 版本更新 + 锁文件/完整性刷新 + 配对备份演练（6 天前 `1.6.0→1.10.0` 已完整走通）。 | 同左 + 50.78 MiB 全平台 Rust 二进制供应链审计 + `layer-boundary.ts` 变更 + 双端守护进程回归。 |
| **Windows 弹窗与二进制风险** | 无 | **无** | **`1.11.0` 存在阻断缺陷**（缺 `windowsHide: true`，`1.11.1` 未发布）；50.78 MiB 无 `optionalDependencies` 全平台打包。 |
| **Windows 进程树清理** | `NodeExecutionEnv` `taskkill /T`（孤儿孙进程需 Spike 3 实测）。 | 同左。 | Job Object（能力更强，但仍会静默降级且正常退出后台进程继续存活）。 |
| **长期维护成本** | **偏高**（需长期维护非标 `1.10.0` 路径绕行/Fork，且错失 `ShellOutputOptions`/`subject`/`onRunEnd`/#12026）。 | **最低**（零工具 Fork、零 Rust 守护进程包袱，后续可平滑小步升 `1.11.1+`）。 | 中偏高（守护进程连接、重连、溢写清理与二进制更新）。 |

**最终裁决（`V5-R10`）**：
1. **v5.0 正式目标确立为路线 B**（升级现有 6 包至 `1.11.0`；若开发锁定前 `1.11.1` 已在 npm 发布，则直接锁 `1.11.1` 以一并获益 `#11613 ExecutionError.exited`，**均不引入 `pi-env`**）。它同时压低了总改动面与长期维护税，且不依赖任何未发布上游提交。
2. **路线 A（`1.10.0`）仅用于正式 ADR 前的隔离 Spike 与同版本 A/B 对照基线**，避免 Go/No-Go 前产生锁文件噪音。
3. **撤销路线 C 的“优先目标”定位，将其严控为 Spike 3 后 / v5.1 门控选项**，须同时满足三条才重评：① 含 `windowsHide: true` 的 `1.11.1+` 已在 npm 正式发布；② Spike 3 实测证实 `NodeExecutionEnv` 的 `taskkill /T` 在真实开发测试中造成不可接受的 Windows 孤儿泄漏；③ 完成二进制校验、libc/签名与溢写目录隔离的独立 ADR 审查。

---

### 3.2 原生文件工具 vs 受管文件工具分流与 `edit-diff.ts` 保护（`V5-R05`、`V5-R07`）

#### 1. 双向纠偏：既不做 25 方法自研 VFS，也不做“裸原生 + 独立受管”硬拆

- **对第一轮的自我纠偏**：`ExecutionEnv`（`pi-durable/dist/env/index.d.ts:219-374`）包含 24 个 `FileSystem` 方法与 `Shell` 接口，强行用自研 VFS 包裹全部方法会把自己绑死在每次 Pi SDK 升级上；且 `writeFile(path, content, context)` 无 `expectedBaseSha256` 参数，`createEditTool`（`edit.js:76-94`）写入前会在 `withFileMutationQueue` 内自读一次，`createReadTool`（`read.js:158-200`）做分段扫描不算全文件哈希，因此 `lastReadDigestByPath` 在 `ExecutionEnv` 层做并发 CAS 确属错误设计 `[本地源码]`。
- **对第四版“裸原生 vs 受管分流”的反驳**：直接把 `NodeExecutionEnv` + 裸 `createReadTool`/`createWriteTool`/`createEditTool` 暴露给“可信本机”存在 **4 处实测隐患** `[本地源码]`：
  1. **未脱敏输出在 `afterTool` 之前即落盘入库**：`dist/tools/bash.js:54-55` 实时调用 `api.output()` 并硬编码开启 `spill`（写入 OS 临时目录 `pi-output-*.log`），而 `dist/harness/tool.js:549-552,780-835` 会立即把原始 `slot.output` 经 `PROGRESS_COMMIT` 写入 **`pi-durable.sqlite`**，此时 `aegis-policy.ts:94` 的 `afterTool` 尚未运行！这证明**无论是否建完整 VFS，可信本机都必须保留一个极薄的 L3 `ExecutionEnv.exec` 装饰器**，在 `onOutput` 进入 `api.output()` 之前做流式机密扫描并截断/接管 `spill`。
  2. **裸 `read` 丢失来源账本、机密扫描与路径护栏**：绕过 `stage-three-tools.ts:92-143` 后，读取 `.env` 或 `--data-dir` 畅通无阻，且不再写入 `conversation_sources`，导致切换模型或撤权时 `models.ts` 的披露门禁形同虚设。
  3. **ADR-0007 图片边界错配**（详见 `V5-B07`）：裸 `read` 不传 `options.images` 会绕过 `tool-images.ts` 像素流校验；传了 `tool-images.ts` 又因后者仅允许 `image/png` 而与 `read.js:55` 宣称的 5 种格式冲突。
  4. **同对话工具面切换击穿 Prompt Cache**：若同一会话在“受管”与“可信本机”间切换工具名（`workspace_read_file` ↔ `read`），会直接改变 `models.ts:1219-1231` 哈希的 `toolsAdded`/`toolsRemoved`，击穿模型前缀缓存。

#### 2. 推荐落地方案：受管 L2 最小工具集 + 原生工具 5 条薄包装 + `exec` 前置流式装饰器

- **受管工作区（未开本机命令）**：保留精简 L2 受管文件工具集（`path-jail.ts` + 共享底层 L2 `atomic-file-commit.ts` + `_conflicts/` + L2 `find`/`grep`），**绝不挂载 `NodeExecutionEnv`**。D7 保证模型在同一工作区视图下只见到一套文件工具。
- **可信本机（显式开启本机命令）**：复用 `pi-durable@1.11.0` 的 `NodeExecutionEnv` + `read`/`write`/`edit`/`bash`/`powershell`，外加两层极薄 L3 适配（非 25 方法自研 VFS，明确文档标注“开启 Shell 后仅防误操作，不构成隔离”）：
  1. **极薄 `ExecutionEnv.exec` 装饰器**：强制 `inheritEnv: false` 最小 env 白名单；在 `onOutput` 送入 `api.output()` 前过流式机密扫描；移除或接管 `spill` 到宿主 `0700` 临时目录并在结束时清理。
  2. **原生 `read`/`write`/`edit` 的 5 条防误操作薄包装**：① 注入 `createToolImageProcessor` 并对齐支持格式与描述（修 `V5-B07`）；② 参数前置拦截 `--data-dir`、重叠 Vault `raw/` 与正式 `wiki/`（引导走 Diff）及第 1 层精确机密路径；③ 首次读取记入轻量项目级 `conversation_sources`，确保换模型/撤权仍触发 `models.ts` 门禁；④ `read` 输出返回 `ToolTask` 前做内存机密扫描；⑤ `edit` 挂入下述 ~35 行严格匹配前置守卫。
  3. **Code Mode 隔离一行修复**：在 `src/runtime/code-mode.ts:111` 显式遮蔽 `Object.defineProperty(filtered, "env", { value: undefined })`，彻底消除 QuickJS 隐式调用 `env.createTempDir`/`writeFile` 落盘的风险。

#### 3. `edit-diff.ts` 模糊匹配保护策略（`V5-R07` 明确方案）

实证 `packages/durable/src/tools/edit-diff.ts` 在 `1.10.0`、`1.11.0` 与 `main @ 5bf9cb4713` 之间**字节完全一致**（SHA 前缀 `70f486d5d5e5`，501 行）`[上游实证]`。其 `applyReplacementsPreservingUnchangedLines`（`edit-diff.js:103-135`）虽保护未触及行，但会把**被触及整行**按 `normalizeForFuzzyMatch()` 重写，导致同行无关的弯引号（`“”‘’`）、破折号（`–—`）或中文全角标点（`，（）`）被静默改成 ASCII/NFKC。

**不重写 `edit`，也不盲目放行模糊改写**——在委派给 `pi-durable@1.11.0` `createEditTool` 之前增加 **~35 行 L3 严格匹配前置守卫**：
1. **精确命中直通**：所有 `edits[].oldText` 在 LF 归一化后精确命中文件时，直接透传上游 `edit`（零模糊风险，完整保留上游 Diff 与 `subject`）。
2. **精确失败分流**：
   - **受管工作区**与所有**结构化数据文件**（`.csv`、`.tsv`、`.json`、`.yaml`、`.yml`、`.toml`、`.xml`、`.sql`）：**硬拒绝模糊匹配**，返回最接近行号与上下文片段要求模型原样重试。
   - **可信本机开发代码/普通文本**：仅当被触及行在 `oldText` 之外不含任何会被 NFKC/引号/破折号/Unicode 空白静默改写的字符（即仅容忍行尾空白差异）时才放行模糊匹配，否则拒绝并返回精确行号上下文。

---

### 3.3 同账户信任、`standard/strict` 精简模型与 16 项安全机制存废矩阵（专题 B）

#### 1. 批判并重构第四版 `trustProfile (2) × 3 工作方式 × 仅分析 × 3 Stage`

当前源码中 `trustProfile` 是全局宿主开关（`operator-settings.ts:13,62-73`、`models.ts:693-701`、`vault-workspace.ts:76,121,169`）`[本地源码]`。第四版在其上叠加 3 种工作方式（可信本机 / 受管工作区 / 隔离执行）+ 临时“本次仅分析”+ 遗留 3 个 Stage，制造出大量非法或冗余状态（例如 `strict` + 可信本机非法；隔离执行是可随时调用的执行后端而非与受管工作区互斥的工作区模式；且第四版 §3 `L265` 与 §4 图 6 对“可信本机是否默认含命令”前后口径不一）。

**推荐更简洁、无死角的状态模型：单冻结高保障档 + 标准档双正交可见轴** `[独立判断]`：
- **`strict`（单冻结高保障档，不与任何工作方式交叉）**：完整锁死 v2 已核验模型合同、逐文件 SHA-256 授权、Docker 隔离写入、零持续目录继承、永久禁本机命令。一个开关对应全部历史高保障回归，零组合歧义。
- **`standard`（个人日常档，仅暴露 2 根正交可见轴）**：
  - **轴 1 · 工作区访问**：`无` ｜ `受管只读` ｜ `受管读写`（与 Vault 重叠时受管路径强制按 `ADR-0011` 优先）。
  - **轴 2 · 执行后端**：`QuickJS（默认开启，纯计算 + 获准只读桥接）` ｜ `离线 Docker 模板（强隔离）` ｜ `本机账户命令（OS 账户全权，默认关闭；仅显式单次或记住本项目；严禁继承至后台/Watch/例程/子任务）`。
- **“仅分析”不再是独立叠层**：它就是 **`受管只读 + 本机命令关闭`**，自然复用统一能力解析，不碰 `vault-history.ts` 的删历史破坏逻辑（详见 `V5-B06`）。
- **历史 `Stage 1/2/3`**：仅保留在 `src/cli/host-options.ts` 内部启动参数映射中（保持裸 CLI 默认环回出口不扩权），所有 v5 新增运行时与 UI 代码**零引用 Stage**。

> **架构收益**：用户和审计员只需盯住**一个可见比特（`本机账户命令 = 关 vs 开`）**，就能 100% 确定当前究竟处于“宿主强守边界”还是“已显式委托 OS 账户全权”，彻底消除 6 格交叉矩阵的心智负担。

#### 2. 16 项既有安全机制在三种工作方式下的完整存废矩阵 `[本地源码]` `[独立判断]`

| # | 安全机制（源码入口） | 受管工作区（本机命令关） | 可信本机（本机命令开） | 隔离执行（Docker / QuickJS） | 最终定性与处置建议 |
|---|---|---|---|---|---|
| 1 | **Path Jail**（`path-jail.ts:68-159`） | **强执行**（100% OS 路径监禁） | 原生文件工具薄包装**仅防误操作**；对 Shell **彻底失效** | **强执行**（Docker `/input:ro`；QuickJS 无 FS） | **保留**于受管与隔离；可信本机降级为防误操作并诚实声明。 |
| 2 | **工作区导入与快照**（`importer.ts`） | 常规标准档写入不需要；仅 Docker 导入时启用 | 被原生写入与 Shell 绕过 | **强执行**（Docker 强制只读输入快照 + `/out:rw` 导出） | **收窄至隔离执行专用**，不再强加于标准档普通写入。 |
| 3 | **文件版本化与并发冲突**（`vault-writer.ts`、`console-files.ts`、`importer.ts`） | **强执行**（原子 CAS + `_conflicts/`；注：极窄重命名 TOCTOU 窗口客观存在） | **尽力而为**（`file-mutation-queue.js` 仅限进程内；外部修改靠 Git / 可选备份） | **强执行**（导入阶段 `CONFLICT_SAVED` 对账） | **合并底层提交原语**（`atomic-file-commit.ts`），保留三类独立业务事务；可信本机如实标注 Git 感知。 |
| 4 | **SSRF 防护**（`web/http.ts:10-95`） | **强执行**（`web_fetch` 与模型请求） | 仅覆盖宿主出站；对 Shell（`curl`/Node/Python）**彻底失效** | **强执行**（Docker `--network none`；QuickJS 无网络） | **保留**于全部宿主 HTTP/模型出口，绝不宣称覆盖 Shell。 |
| 5 | **DNS Pin**（`web/http.ts:105-120`） | **强执行**（自定义模型端点与 `web_fetch`） | 仅覆盖宿主出站；对 Shell **彻底失效** | 容器/VM 内无网络；宿主模型调用仍强执行 | **保留**并与 SSRF 合并表述为“宿主网络出口防护”。 |
| 6 | **13 类提示词注入扫描**（`scanner.ts:1-140`） | **启发式卫生层**（对代码/CSV/URL 误报高；>256KB 整段抹空） | 无法构成隔离，且在开发仓库极易误伤 | 仅作外部不可信文本启发式提示 | **降级并限域**：严格保留于外部不可信输入（网页/邮件/MCP）及持久化写入（`memory`/`wiki`/规则）；**禁止整段抹空**受管开发文件与 QuickJS 计算输出（改用截断+标注原因）。 |
| 7 | **凭据保护**（`operator-credentials.ts:16-92`、`leak-scanner.ts`） | **强执行**（宿主内存驻留 + 标记扫描） | **对 Shell 彻底失效**（Win DPAPI `CurrentUser` `$null` 熵 / Linux 同 UID `0600` `master.key`）；`inheritEnv: false` + 流式脱敏仅防误操作 | **强执行**（Docker 与 QuickJS 零宿主凭据） | **保留并补强**：增补第 2 层内容机密检测器、`exec` 入 `LiveDoc` 前流式扫描；启用 Shell 前须经 ADR 正式接受同账户剩余风险。 |
| 8 | **模型出口与撤权**（`models.ts`、`stream-pipeline.ts`） | 发送前强执行；**存在缺口**：`workspace_read` 流式中途撤权仍会落盘（`models.ts:1343`） | 宿主模型调用强执行；Shell 窃取 API Key 直连厂商可绕过 | **强执行**（沙箱无网络/无模型权限） | **保留并补缺**：工作区撤权时立即 `abort` 活跃请求，或按窄 ADR-0020 将 `models.ts:1254` 扩至 `workspace_read`。 |
| 9 | **微美元三池预算与归因**（`budget.ts`） | **强执行**（`prod`/`shadow`/`summary` 预留+结算硬顶） | 宿主模型调用强执行；若 Shell 窃取 Key 直连则绕过 | **强执行**（全部宿主模型计费） | **必须保留**（不可妥协的成本安全底线）。 |
| 10 | **Watchdog**（`watchdog.ts`） | 后台 Worker 生效；**前台仅观察零干预**（`L201`） | **对原生工具存在 4 处结构性误判**（`V5-B01`） | 后台 Worker/研究步骤生效 | **保留并重构**：补齐前台干预规则与原生工具读/改/命令进展启发式算法。 |
| 11 | **`raw/` 硬只读**（`vault-writer.ts:95-110`） | **强执行**（L2 拒绝覆盖/删除） | 薄包装文件工具**防误操作**；对 Shell **彻底失效** | **强执行**（只读挂载或不挂载） | **保留**于所有受管/薄包装路径；开 Shell 时明确免责提示。 |
| 12 | **Wiki Diff 审阅**（`vault-writer.ts`、`cognitive-pipeline.ts`） | **强执行**（正式 `wiki/` 必走 `wiki_proposals`） | 薄包装文件工具**防误操作**；对 Shell **彻底失效** | **强执行**（绝不直接读写挂载） | **保留**于 Vault 正式 `wiki/`。 |
| 13 | **外部写入审批 / 两次 CAS / `UNKNOWN`**（`approvals.ts`、`effects.ts`） | **强执行**（Gmail/GitHub/自定义 MCP 连接器） | 仅覆盖连接器；Shell（`git push`/`gh`/`curl`）无 CAS 与 `UNKNOWN` 回执 | **强执行**（离线沙箱无外网副作用） | **保留于连接器**，绝不套用于普通文件写；命令结果不明标为“不可自动重发”。 |
| 14 | **Docker 生命周期**（`docker-sandbox.ts`、ADR-0009） | 标准档直接写入不需要 | 不使用 | **强执行**（固定镜像摘要、`--network none`、标签清理） | **收窄至隔离执行**；v5.1 迁完测试后删零调用同步代码。 |
| 15 | **后台任务权限**（`background-workers.ts`、`routines.ts`） | **强执行**（显式授权，不继承前台） | **硬性禁止**（前台本机 Shell 权限绝不可传给后台/例程/Watch/子任务） | **强执行**（Docker 模板 + Worker 预算） | **L1 硬隔离保留**（严禁任何后台路径调用本机 Shell）。 |
| 16 | **审计与配对恢复**（`db.ts`、`effects.ts`、配对备份） | **强执行**（WAL+FULL+配对清单） | 宿主操作可审计；同账户 Shell 理论上可篡改 `--data-dir` | **强执行**（容器无权访问 `--data-dir`） | **保留**；薄包装原生工具硬禁 `--data-dir` 并诚实记录同账户 Shell 风险。 |

---

### 3.4 持续授权、敏感排除与 `models.ts` 在途撤权（`V5-R12`）

1. **`models.ts` 流式中途撤权的精确源码真相 `[本地源码]`**：
   - `models.ts:1254` 将 `hasVaultSources` 严格限定为 `source_type='vault_read'`；`L1343` 将 `mayPublish: hasVaultSources ? authorized : undefined` 传给 `installStreamPipeline`（`stream-pipeline.ts:99-174`）。
   - 当会话仅含 `workspace_read` 来源时，`stream-pipeline.ts:110` 的 `blocked()` 恒为 `false`。`models.ts:1369`（`if (!hasVaultSources && !authorized()) return;`）**仅仅跳过 `config.onStreamTextDelta`（Web UI 预览）**，而 `stream-pipeline.ts:121`（`push(event)`）与 `L171`（`end(safeResult)`）依然会把完整助手回复及模型发出的 `toolCall` 送入 `underlyingStream` 并**持久化写入 `pi-durable.sqlite`**。
   - **是否必须立即解冻 `ADR-0020`（`models.ts`）？** 首版存在低成本绕行方案：工作区撤权事件触发时，由 `harness.ts` 立即中止该会话活跃的 `AbortController`（已接至 `models.ts:1260,1325` `idle.signal`），强制在途请求以 `stopReason: "aborted"` 结束。但异步 `abort` 存在末包已在途的极窄竞态窗口；若追求与 `vault_read` 等价的零竞态阻断，签一份极窄的 `ADR-0020` 修正案将 `models.ts:1254` 放宽为 `source_type IN ('vault_read', 'workspace_read')` 成本极低（SQLite 查询而非 Vault 磁盘重检）且最干净。
2. **零误杀双层敏感排除方案（绝不用 `*secret*` 宽泛通配）**：
   - **第 1 层 · 精确路径 / 目录 / 扩展名硬拒绝**：屏蔽目录 `.ssh/`、`.gnupg/`、`.aws/`、`.kube/`、`.git/config`、`.git/credentials`、`--data-dir` 与 AegisPi 配置目录；屏蔽精确文件名 `.env`、`.env.*`（仅 `.env.example` 允许显式放行）、`id_rsa*`、`id_ed25519*`、`id_ecdsa*`、`.netrc`、`_netrc`、`.npmrc`、`.pypirc`、`.git-credentials`、`credentials.json`、`application_default_credentials.json`、`master.key`、`console-token.dpapi`；屏蔽扩展名 `*.pem`、`*.key`、`*.p12`、`*.pfx`、`*.jks`、`*.kdbx`、`*.dpapi`、`*.enc`、`*.sqlite*`、`*.db`。`secret-manager.test.ts` 等正常代码文件 100% 无误杀。
   - **第 2 层 · 发送前高置信度内容机密检测器**（补足 `leak-scanner.ts:1-200` 仅扫宿主已注册连接器槽位的盲区）：按内容特征拦截私钥头（`-----BEGIN (?:RSA |EC |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----`）与高置信度结构化前缀（`ghp_[A-Za-z0-9]{36}`、`github_pat_[A-Za-z0-9_]{82}`、`AKIA[0-9A-Z]{16}`、`sk-ant-`、`sk-proj-`、`xox[baprs]-`），**跳过通用 JWT 与长十六进制字符串**以免误伤测试夹具；命中时返回精确文件路径、模式类别与行号并阻断发送，绝不静默抹空。

---

### 3.5 记忆、知识库与项目连续性（专题 C，`V5-R14`）

#### 1. “一周后重启继续做同一个项目”明确契约

- **允许自动载入**（前提：存在绑定 `(principalId, scopeId, projectId, provider, modelId, baseUrl, explicitSlot)` 的有效持续授权，且 `projects.status='active'`）：
  1. `projects.name` + `goal`（`project-schema.ts:36-44`），每次载入动态复核 `classifyVaultPrivacy === "normal"` + 扫描 + 字符预算（`project-context.ts:45-56`）。
  2. 非外链、非 `external_claim`、已确认（`status='confirmed'`）且 `origin !== 'plan'` 的最新版本 `constraint` 与 `decision`（`project-context.ts:15-23`、`project-store.ts:201-202`）。
  3. 限量的近期 `progress`、`pending`、`next` 条目，且**强制带 `origin` 标签**（区分 `implemented`/`project_verified` 与 `plan`，防止计划冒充已验证进展）。
  4. 目标与显式槽位匹配的 `agent_personas`（`SOUL.md`，修完通配符漏洞后）。
- **必须显式重新授权**：
  1. `provider` / `modelId` / `baseUrl` / `slotName` 任一变更（含同服务商换模型）。
  2. 项目绑定目录换绑或目录身份（`dev/ino/birthtime`）改变。
  3. 项目 `archive` → `restore`（归档时必须显式吊销旧持续授权，不可复活）。
  4. `private`/`unknown` 条目、外链摘录（`entry.linked`）、`external_claim` 及 `summary` 槽位摘要交接。
  5. 首次或撤权后开启本机账户命令（D5）。
- **绝对禁止自动继承**：一次性外部副作用审批 / `UNKNOWN` 回执、`git push`/发布/付费外调、`local-only`/`unknown` Vault 文件、`raw/` 写与跳过 Diff 的 `wiki/` 改写、`ADR-0025` 原句核对（2 分钟 nonce）或外链原文、前台本机命令权限进入后台/例程/Watch/子任务、以及缺 `sensitivity`/`origin`/`project_id` 元数据的历史 `default` 域 `memory_notes`。

#### 2. 现有表承载力与 4 处源码暗礁（回答“第四版是否掩盖了数据库迁移冰山”）

**结论：部分掩盖。** `project_entries`（`project-schema.ts:62-79`）与 `agent_personas`（`db.ts:985-994`）确已原生支持 `progress`/`pending`/`next` 版本化与跨重启持久存储，**但以下 4 处源码暗礁决定了任务三无法靠 v25 “凑合”，必须走一次小而独立的 `schema v26` 迁移（与 SDK 升级解耦）** `[本地源码]`：
1. **内存冻结导致改一条决定就锁死整段对话**：`policy.ts:1070` 跳过 `project_context`，`policy.ts:577-583` 全权委托内存 `WeakMap`（`project-disclosure.ts:12,38-62`）；`project-models.ts:71` 在发送出口拼接冻结的 `c.payload`。只要编辑任一 `constraint`/`decision` 或执行 `archive`/`restore`，`c.current()`（`project-context.ts:78-82`）立刻失效并**永久锁死当前对话**（`ChatProject.tsx:108`），逼迫用户重开会话。
2. **活跃项目背景下的摘要交接结构性必败**：详见 **`V5-B04`**。
3. **通配槽位 `slot_name='*'` 泄露波及三处路由而非仅 Persona**：详见 **`V5-B05`**。
4. **表结构与吊销触发器缺口**：① `projects` 表无 `workspace_root` 与工作区模式字段（只有不可变 `vault_binding`），需新增 `project_workspace_bindings` 或 `ALTER TABLE`；② `project-store.ts:105-106` 禁止手工写入 `origin='project_verified'`，尽管 SQL `CHECK`（`project-schema.ts:68`）允许；③ `project-schema.ts:147-159` 的触发器只清 `project_sources`/`project_impacts`/`project_pending`，**既不吊销 `model_disclosure_grants`，也没有 `projects.status='archived'` 吊销触发器**；④ `projectContext()`（`project-context.ts:15-23`）当前丢弃 `progress`/`pending`/`next`。

#### 3. 对 `V5-R14` 的最终重判

- 认同 Codex 的核心骨架（保持五类资产语义独立、优先项目接续、补齐进展与下一步）并撤回第一轮无实测数字；
- **但必须再砍两刀**：① 将“普通个人记忆持续继承”彻底移出 v5.0（不留作条件候选，避免在缺分类列的 `memory_notes` 上搞半吊子迁移）；② 将第四版 §4 `L429` 的 3 种翻页（按项目继续 / 摘要交接 / 仅关联不带背景）+ 1 压缩收口为**单一“新对话 ▾”入口**（默认 0-Token 按项目接续；下拉可选“附带摘要交接”或“空白对话”；“仅关联”只需在顶部项目胶囊关闭背景开关）。

---

### 3.6 本机启动、Web 工作台与首次配对（专题 D，`V5-R13`、`V5-R15`）

#### 1. 启动与认证真实缺陷及 `V5-R13` 最终裁决 `[本地源码]`

当前启动链路存在 **4 处具体源码缺陷**：
1. `scripts/manage-local.ps1:244-247`：热启动 `-Action open` 调用 `$health = Get-ManagedHealth $record` 后**无论 `$health` 是否为 `$null` 都无条件打开浏览器**（PID 不匹配或实例异常也照开）。
2. **浏览器打开归属分裂**：热启动由 `manage-local.ps1:247` 打开，冷启动由 `src/index.ts:1739-1745`（`explorer.exe`）在脚本完成健康+PID 核验之前抢先打开，易引发双开或错开。应将打开浏览器统一收归启动脚本，并在 PID + `/api/health` 双确认后执行。
3. `scripts/manage-local.sh:12` 缺少 `open` 与 `copy-token` 动作（仅 `start|stop|status|restart`）。
4. `web/src/App.tsx:380-385` 将最近视图与项目写入 **`sessionStorage`** 而非 `localStorage`，关闭标签页或经快捷方式重新打开即丢失现场并回落至最近未归档会话（`App.tsx:299-301`）。

**关于 `V5-R13` 与 RFC 8628 配对的明确取舍**：
- 接受 Codex 按 RFC 6265 §8.5 的指正：`aegispi_session_<port>` 不是端口安全隔离，而应准确称为**“多实例 Cookie 防互踢命名”**（~10 行代码即可根治正式 `4310` 与试用 `4411` 互踢）。
- **坚决将 RFC 8628 短码配对延至 v5.2+**：在已验证的 30 天 HttpOnly Cookie（`src/web/auth.ts:8`）下，本地登录频率约每月 1 次；短码配对仍需双窗口比对与确认，交互省力极其有限，却引入一整套防抢兑/错实例/注销联动的未验证协议与审计面。v5.0 只需 ~60 行零新协议改动：修 `manage-local.ps1` 健康门禁与单一开窗 + 补 `manage-local.sh` `open`/`copy-token` + `aegispi_session_<port>` 与顶部实例端口徽章 + 首次启动自动经既有 DPAPI/`0600` 链路复制口令至剪贴板（`Ctrl+V` + `Enter` 即完成）+ `localStorage` 仅存非敏感 `{ instanceId, principalId, view, projectId, conversationId }`（绝不存草稿/凭据，启动时经 `/api/auth/me` 重验）。

#### 2. Web 四视图评估与更简洁的对话页文本原型

- **四视图是否足够**：**完全足够**。`对话`、`等你处理`、`工作台`、`记忆与成本` 足以承载 v5.0 全部流程，延迟三栏 IDE 工作台完全正确。
- **对第四版 §5 五张原型的挑刺**：① 回到旧项目原型（`L473-488`）纵向堆叠 3 条横幅 + 3 个按钮，在笔记本/窄屏吃掉 35–45% 屏高，且与现有 `ChatView.tsx:1153` 翻页按钮重复；② 同页模式选择（`L490-504`）用勾选框 `[ ] 可信本机` 配合三按钮，未勾选时语义模糊，应改为**明确单选组**（默认选中 `受管工作区`，绝不预选本机命令）且仅选中本机命令时展开“仅本次 / 记住本项目”；③ 窄屏原位授权应显示精确阻断原因（未授权模型 / 敏感排除 / 仅本地），并替换 `ChatView.tsx:375` 拼接纯文本 `"请先读取工作区文件 \`path\`\n"` 的脆弱做法为结构化引用字段。

**推荐的极简 v5.0 对话页头部与底部布局（单行 D7 能力胶囊 + 按需弹层 + 统一“新对话 ▾”）**：

```text
AegisPi · 4310                                            [设置]
────────────────────────────────────────────────────────────────
[项目: AegisPi ▾] [工作区: 受管只读 ▾] [执行: QuickJS ▾] [deepseek ▾] [背景: 9 项 ▾]
  (点击任意胶囊展开轻量弹层：切换项目 / 工作区访问与授权 / 执行后端含本机命令显式单选 /
   切换模型目标 / 查看或暂停带入的决定与进展。桌面与窄屏均无多行横幅堆叠。)
────────────────────────────────────────────────────────────────
你      修好退款用例，再重新生成报表。
Agent   ▾ 本机 PowerShell · 失败 (退出码 1) · 0.8s    [展开输出]
        ▸ 编辑 src/refund.ts (+4 -2)                 [查看差异]
        ▸ 本机 PowerShell · 通过 (退出码 0) · 0.9s    [展开输出]
        产物: [report.csv  打开 | 定位]   未验证: 未跑全量回归
────────────────────────────────────────────────────────────────
[引用文件] [附件]  输入消息…                      [新对话 ▾] [发送]
  (统一“新对话 ▾”：默认 0-Token 按项目继续；下拉选“附带摘要交接”或“空白对话”)
```

---

### 3.7 首版范围与版本分界（专题 E，`V5-R01`）

1. **第四版真的收口了吗？** **没有——它把高风险基础设施与状态机重构并进了同一个无退路发布包**。相较第三版，第四版把任务三（含进展/下一步提取 + 全链路撤权）、双文件栈、3 工作方式 × 仅分析、路线 C（`1.11.x` + `pi-env`）与双端脚本同步塞入首版，而 `L56` 却允许任务二落空时仍发大版本 `v5.0`。
2. **三条代表任务是否选对？哪项暗藏最大冰山？**
   - **选对了**：四文件对账、可信项目修复、下周接着上次做，精准覆盖个人助理最高频的三类闭环。
   - **最大安全与平台冰山**：**任务二（可信项目修复）**——横跨同账户安全 ADR、Windows 进程树清理、入 `LiveDoc` 前流式脱敏、长循环压缩失忆（`V5-B02`）、前台 Watchdog 零干预（`V5-B01`）与运行中降级中止（`V5-B06`）。
   - **最被低估的状态机冰山**：**任务三（下周接着上次做）**——第四版将其描述为“顺手复用的低成本增量”，但实际横跨 `project_entries`、v26 工作区绑定表、`model_disclosure_grants`、3 处通配槽位清理、`aegis-context`、`compaction`、`handoff`（`V5-B04`）与前端路由状态恢复。若不做“最小任务三”收口（先只做确定性持久化 `goal`/`constraint`/`decision` + 手工/明确确认的 `next`，延期自动回执提取），极易成为隐形延期黑洞。
3. **硬性版本分界原则**：接受不提前绑定小版本字符串，但必须锁定契约红线——**只有当任务一、任务二（含本机命令 ADR 与 Spike 3）与最小任务三同步过关时，才称为 `v5.0`**；一旦本机命令（D5）被安全裁决或 Windows 进程问题阻断，立即将“路线 B 六包 + 受管文件工具 + QuickJS + D3 + D7 + 提示词/压缩/Watchdog 修复 + 最小任务三”解耦为一个独立完整的较小版本提前交付，绝不让任务一与任务三被 D5 无限期绑架。

---

## 4. 新发现的问题（`V5-B01` – `V5-B09`）

> 本节所列 9 项问题均由本轮对仓库源码、`node_modules/@earendil-works/*@1.10.0` 及第四版方案文本的交叉核验**全新发现**，无一重复包装第一轮 `V5-R01`–`V5-R16`。其中 `V5-B01`–`V5-B05` 为 `[P0]`，不补齐设计将直接击穿 v5.0 三项核心任务。

### `V5-B01` · 前台 Watchdog 为纯观察模式（零干预），且对原生工具存在 4 处结构性盲区

- **问题**：主对话前台运行中 Watchdog 完全不干预失控循环；而一旦对原生工具启用 Watchdog（或后台 Worker 使用原生工具），现有进展与重复判定算法将对正常的翻页读、多命令排查和连续编辑产生 4 处结构性误判。
- **严重程度**：**P0**
- **证据** `[本地源码]`：
  - `src/runtime/watchdog.ts:201`：`const eligible = (stalled || budgetGate) && target.workerTaskId;`；`L211` 在 `!eligible` 时仅写 `audit("watchdog_observed")`，且 `L326-327` 注释直言 `// A foreground observer cannot intervene, and a stall needs three rounds.`。
  - 4 处原生工具盲区：① `VOLATILE`（`L30`）抹去 `offset`/`limit` 且 `read` 不在 `READ_TOOLS`（`L25-26`），致分页读大文件第 3 页哈希完全相同 → 假停滞；② `command` 不在 `TARGET_KEYS`（`L29`），6 轮内跑 3 条完全不同的 `bash`/`powershell` 命令（如 `git status` → `npm test` → `tsc`）全部折算成同一 `struct` → 假停滞；③ `edits` 不在 `TARGET_KEYS`，同文件 3 次不同编辑 → 假停滞；④ `bash.js:91-92` 返回 `diagnostics: [{ code: "exit_code" }]` 缺失于 `ERROR_CODES`（`L346-347`），`SUMMARY_TOOLS`（`L27-28`）与 SQL `progress`（`L108-123`）均不识别原生工具，导致 `effective` 恒为 `false`，60% 轮次/预算即误触 `budgetGate`。
- **实际影响**：任务一与任务二都在前台执行。模型一旦陷入 20 轮重复报错盲试，前台 Watchdog 零作为直至烧干预算；而开启干预又会立即误杀正常的“分页读代码 → 多次改文件 → 跑多条诊断命令”闭环。
- **建议**：① 明确前台自主循环的两段式干预策略（连续 3 轮同指纹无新进展先注入 steer 要求最小反例/换思路，steer 后再停滞才中止）；② 升级原生工具识别算法：`read` 入 `READ_TOOLS` 且签名保留 `[path, offset, limit, outputHash]`；`edit`/`write` 维护上限 64 条的 `seenFileStates(path, postWriteSha256)` 集合，仅新状态算进展（允许连续修改且拦截 `A→B→A` 震荡）；`bash`/`powershell` 纳入归一化 `command` 哈希与 `[exitCode, outputHash]`，将 `exit_code` 纳入 `ERROR_CODES`。
- **是否阻碍首版**：**是（阻碍任务一与任务二长循环可靠性）**。

---

### `V5-B02` · 长循环上下文压缩双杀：`compactionKeepRecentTokens=2048` 致 1 轮失忆，去除通配符后触发 `slotName="compaction"` 授权死锁

- **问题**：AegisPi 当前生产配置把上下文压缩保留窗口压到极低的 2048 tokens；更致命的是，第四版要求新持续授权取消 `slotName="*"` 通配符后，将导致几乎所有长循环工作区/项目对话在触发压缩时被 `beforeCompact` 拒绝并直接爆上下文失败。
- **严重程度**：**P0**
- **证据** `[本地源码]`：
  - `src/index.ts:881-882` 硬编码 `compactionReserveTokens: 4096`、`compactionKeepRecentTokens: 2048`（`harness.ts:1673-1675` 还将 `backgroundTokens` 设为 `0`，强制同步阻塞压缩）。
  - `pi-durable/dist/harness/compaction.js:11,97,230-255,346` 汇总时将每条工具输出截断为 `TOOL_RESULT_MAX_CHARS = 2000` 字符，且摘要上限仅 `0.8 * 4096 = 3276` tokens。原生 `read`/`bash` 单次输出可达 `50 KiB`（~12k+ tokens），远超 `2048`，`selectCut()` 只能保留 ≤1 轮并抹掉最近的文件 Diff、失败堆栈与验证状态。
  - `src/runtime/extensions/aegis-context.ts:315,334`（`beforeCompact`）与 `src/runtime/models.ts:1028,1251` 均以 `slotName: "compaction"` 校验披露授权。既有 Web 路由靠写入 `slotName: "*"` 歪打正着通过；而 `vault_read` 私密授权（`settings-routes.ts:248-249` 写 `selection.slotName` 即 `"router"`，`policy.ts:104-109` 禁 `"*"`）在 `vault-workspace.ts:78,155` 查 `"compaction"` 直接返回 `null`，导致 `beforeCompact` 返回 `{ kind: "decline" }`，`generation.js:52-55` 在上下文溢出时永久失败。
- **实际影响**：只要任务二（读代码 → 改测试 → 看失败堆栈 → 再修再测）超过若干轮触发上下文压缩，要么 1 轮之后彻底遗忘刚读过的代码和失败证据，要么在取消 `slotName="*"` 后因缺少 `"compaction"` 授权而直接崩溃无法继续。
- **建议**：① 调高生产默认 `compactionKeepRecentTokens`（建议 12k–24k，待 Spike 实测标定）与 `compactionReserveTokens`；② 在 D3/D4 持续授权的明确槽位集合中显式绑定同目标 `"compaction"` 权限（同步修 `vault_read` 压缩盲区），禁止用 `"*"`；③ 在 `beforeCompact` 注入 AegisPi 专属压缩指令，强制保留未验证断言、已改文件清单、失败退出码与项目约束。
- **是否阻碍首版**：**是（阻碍任务二长循环与 D3/D4 去通配符改造）**。

---

### `V5-B03` · 系统提示词实质裸奔、与可信本机主动冲突，且动态拼装易击穿 Prompt Cache

- **问题**：AegisPi 当前没有基础 Agent 系统提示词；仅有的 6 个系统区块中，工作区策略文本与可信本机绝对路径直接矛盾，Code Mode 提示词仍教模型调旧接口，且未考虑 `models.ts` 的前缀缓存哈希机制。
- **严重程度**：**P0**
- **证据** `[本地源码]`：
  - 全仓库扫描 `section(` 仅 6 处：`aegis-l0`（`aegis-context.ts:92`）、`aegis-skills`（`L126`）、`aegis-persona`（`L140`）、`aegis-workspace-policy`（`L183`）、`aegis-reply-language`（`L190` → `persona.ts:7`）、`codemode`（`code-mode.ts:97`）。`harness.ts:2431` 未传入任何基础系统提示词。
  - `aegis-workspace-policy` 硬写 *“Workspace paths must be relative... Absolute paths... forbidden”*，与可信本机直接冲突；`code-mode.ts:97` 仍指示模型使用 `searchTools` 而非 `api()`；完全缺失 OS/Shell 环境（`pwsh` vs `bash`）、当前工作区根与模式、本机日期时间（`local-time.ts` 未注入）、错误恢复/核验纪律以及项目 `AGENTS.md` 加载。
  - `src/runtime/models.ts:1219-1231` 通过对所有系统消息的 `content`、`sections`、`toolsAdded`、`toolsRemoved` 求哈希计算 `prefix` 并写入 `affinities`（经 `L636`/`L1464` `getCacheAffinity` 暴露）。若每轮动态改写系统提示或增删工具清单，会静默击穿模型商 Prompt Cache。
- **实际影响**：模型无基本工程纪律（导致“口头宣称已核对”“看错 Shell 语法”“拒绝使用绝对路径”），且如果 v5 随意每轮拼装动态系统区块，长循环 Token 费用与延迟将成倍恶化。
- **建议**：在 L3 新增单一的、对 Prompt Cache 友好的系统提示组装器：前缀固定为静态工程与验证纪律 + 稳定的工作区/OS/Shell/`AGENTS.md` 声明（仅配置变更时变动），将易变的会话状态严格隔离在尾部；同时修正 `aegis-workspace-policy` 与 `code-mode.ts:97`。
- **是否阻碍首版**：**是（直接影响任务一自查完成率、任务二可用性与成本效率）**。

---

### `V5-B04` · 活跃 `project_context` 对话调用摘要交接必返 `403`，且编辑任意项目决定即永久锁死当前对话

- **问题**：第四版把项目接续与摘要交接作为任务三核心链路，但当前源码中两处设计硬伤导致带项目背景的对话完全无法摘要交接，且项目条目一旦修订就会把正在进行的对话永久锁死。
- **严重程度**：**P0**
- **证据** `[本地源码]`：
  - `src/runtime/harness.ts:2826-2831` 执行 `handoffConversation` 时，以 `slotName: "summary"` 调用 `checkConversationModelDisclosure`；而 `src/governance/project-disclosure.ts:59-60` 仅允许 `target.slotName === c.destination.slotName`（`"router"`）或 `"compaction"`，**必然返回 `403 handoff_disclosure_denied`**。
  - `src/runtime/project-context.ts:78-82` 与 `project-models.ts:71` 将背景快照 `c.payload` 冻结在内存 `WeakMap` 中，只要用户在对话中途编辑任意一条 `constraint`/`decision` 或触发 `archive`/`restore`，`c.current()` 校验失败，`ChatProject.tsx:108` 即永久锁定该会话，强迫重开新对话。另 `project-store.ts:105-106` 禁止手工录入 `origin='project_verified'`，与 SQL `CHECK`（`project-schema.ts:68`）不一致。
- **实际影响**：用户在推进真实项目时，只要中途更新了一条决策、或长对话想做一次摘要交接，立刻遭遇死锁或 `403` 报错，直接摧毁任务三的连续性承诺。
- **建议**：在重构项目持续授权（v26）时：① 为活跃对话支持“未撤权时的新轮次动态装配最新 `normal` 条目”，仅在真正撤权/归档/换模型时锁定；② 摘要交接允许显式授权同目标 `"summary"` 槽位（或仅在确认后解锁），并与单一“新对话 ▾”入口打通；③ 放开/对齐 `origin` 枚举校验。
- **是否阻碍首版**：**是（直接阻碍任务三核心闭环）**。

---

### `V5-B05` · 通配槽位 `slot_name='*'` 泄露波及三处 Web 路由，且 `bash.js` 在 `afterTool` 之前即向 `pi-durable.sqlite` 写入未脱敏流式输出

- **问题**：存在两处隐蔽的高危数据治理泄露面：① 第四版仅注意到 Persona 写入了通配槽位 `slotName: "*"`，实则 Memory 和 Workspace 路由同样在写 `"*"`；② 原生 Shell 工具的流式输出与溢写日志在宿主 `afterTool` 脱敏钩子执行前就已持久化落库落盘。
- **严重程度**：**P0**
- **证据** `[本地源码]`：
  - 三处通配写入：`src/web/persona-routes.ts:99`（外加 `policy.ts:993-999` 根本不校验 `slot_name`）、`src/web/memory-routes.ts:92` 与 `src/web/settings-routes.ts:248-249` 均写入 `slotName: "*"`，且 `policy.ts:978-981` 用 `slot_name = ? OR slot_name = '*'` 放行。用户在对话/设置中做一次授权，即静默授予同一模型下的 `summary`、`compaction`、`worker` 与 `watch` 全部后台槽位。
  - 前置落库落盘：`node_modules/@earendil-works/pi-durable/dist/tools/bash.js:54-55` 将原始 stdout/stderr 实时喂给 `api.output()` 并开启 `spill`（`dist/env/node.js:762-766` 写原始 `pi-output-*.log` 至 OS 临时目录）；`dist/harness/tool.js:549-552,780-835`（`publishProgress`）在命令运行期间就把原始 `slot.output` 经 `PROGRESS_COMMIT` 写入 **`pi-durable.sqlite`**（`aegis-policy.ts:94` 的 `afterTool` 在 `tool.js:857` 才触发）。直接触碰 `AGENTS.md §4`“凭据明文严禁进入双库、WAL、日志”红线。
- **实际影响**：一方面违背第四版“前台授权绝不静默扩权到后台/Watch”的承诺；另一方面开启本机命令时，哪怕命令误打印一个环境变量或密钥，在 `afterTool` 拦截前它就已经进了 `pi-durable.sqlite`、WAL 和 OS 临时文件。
- **建议**：① 统一审计并收紧全部三处 Web 路由与 `policy.ts:978-999`，新授权改写显式槽位数组（如 `["router", "compaction"]`），对旧 `"*"` 记录标明不自动升格并提示重签；② 必须在极薄 L3 `ExecutionEnv.exec` 装饰器的 `onOutput` 回调进入 `api.output()` 之前运行流式机密脱敏，并禁用/接管原生 `spill` 至受控 `0700` 目录且执行完毕立即销毁。
- **是否阻碍首版**：**是（触发 `AGENTS.md §4` 安全红线，阻碍 D3/D4/D5 上线）**。

---

### `V5-B06` · 运行中切换“本次仅分析”与现有 `workspacePaused` / `vault-history.ts` 删历史机制不兼容

- **问题**：第四版允许用户在可信本机运行中一键切为“本次仅分析，写入与命令已暂停”，但现有工作区暂停接口既不中止在途命令，还会触发冻结模块 `models.ts` 调用 `vault-history.ts` 把对话中所有历史工具调用和结果彻底抹掉。
- **严重程度**：**P1**
- **证据** `[本地源码]`：
  - `src/web/conversation-writes-routes.ts:241-249`（`POST /api/conversations/:id/workspace-access`）仅调用 `setWorkspacePaused`（`conversation-workspace.ts:15`），不触发在途 `ToolTask`/命令中止。
  - `src/runtime/extensions/aegis-policy.ts:124` 一旦见 paused 便拒绝**全部工具**（包含只读工具），强制降级为 `"text-only"`；且冻结的 `models.ts:1030` 调用 `src/runtime/pi-sdk/vault-history.ts:12-26`，将 `context.messages` 中所有历史 `toolResult` 和 `assistant` 工具调用整条删除，并把 `workspace_`/`vault_`/`tool_search` 文本正则替换成 `[disabled]`。
- **实际影响**：用户刚让 Agent 跑完测试看到报错，点“仅分析”准备讨论根因，结果所有刚才读过的代码和报错输出瞬间从模型上下文中蒸发，模型被迫“失忆盲猜”，且在途写命令未被立刻打断。
- **建议**：将“仅分析”直接建模为标准档两根正交轴的组合（`受管只读 + 本机命令关闭`），不再复用破坏性的 `workspacePaused` 语义；切换时：① 立即中止在途的写/命令 `ToolTask`；② 经 D7 + `planSystemEntry` 仅移除写与命令工具，保留只读工具与既有历史 `toolResult` 完整可见（仅真正撤销目录读披露时才启用 `vault-history` 清理）。
- **是否阻碍首版**：**是（若保留运行中降级交互，则必须隔离此冲突）**。

---

### `V5-B07` · ADR-0007 图片校验仅允许 `image/png`，与上游 `createReadTool` 宣称的 5 种格式错配

- **问题**：将上游 `createReadTool` 接入 AegisPi 的 ADR-0007 图片边界处理器 `createToolImageProcessor` 后，工具描述向模型宣称支持 5 种图片格式，实际运行时遇到除 PNG 外的任意图片都会直接报错失败。
- **严重程度**：**P1**
- **证据** `[本地源码]`：
  - `node_modules/@earendil-works/pi-durable/dist/tools/read.js:55,103-124`：只要传入 `options.images`，`read` 工具说明自动宣称支持 `"jpg, png, gif, webp, bmp"`；若不传 `options.images`，则绕过像素流校验直接 Base64 编码原图（违反 ADR-0007）。
  - `src/runtime/extensions/tool-images.ts:16-27`：`L19` 硬性拒绝所有非 `image/png` 的 MIME 类型。
- **实际影响**：用户在项目目录读取常见 `.jpg`/`.webp` 截图或前端素材时，模型看到工具说明宣称支持而发起 `read`，却在宿主处理层静默/意外报错。
- **建议**：在薄包装 `read` 时将两者对齐——要么按 ADR-0007 复核后将 `tool-images.ts` 扩展支持经 `pi-durable/images/fit` 重新解码重编码的 JPEG/WebP，要么同步覆写 `read` 工具描述明确声明“仅支持 PNG（其他格式须先转换）”，消除描述与实现错配。
- **是否阻碍首版**：**否（但为低成本 P1，应在原生 `read` 接入时顺手对齐）**。

---

### `V5-B08` · 第四版方案存在 7 处跨章自相矛盾与编辑残留

- **问题**：第四版历经多轮修订，章节之间存在 7 处实质性自相矛盾或编辑残留，若直接按该文本进入 ADR 评审与实现，将在口径上造成反复拉扯。
- **严重程度**：**P1**
- **证据** `[本地源码]`（`docs/planning/V5-PROPOSAL.md`）：
  1. **§6 重复表格行（编辑残留）**：`L661` 与 `L662` 重复定义 `| 普通文件与网页操作 | [读取器](../../../src/capabilities/workspace/reader.ts)...` 且文案半合并。
  2. **拒绝 `ExecutionEnv` 包装 vs 实际必须包装**：`L158`/`L198`/`L882` 否决 `AegisExecutionEnv` 并拆双文件栈，同时 `L198` 警告“模型不应同时面对两套同义的读写工具”；但 `L217`（图片）、`L271`（`bash` 流式输出/溢写）、`L295`（Code Mode `createTempDir`）、`L379`（来源与机密检查）客观上仍强制需要 `ExecutionEnv.exec` 与工具薄包装。
  3. **SDK 分步决策 vs 优先路线 C**：`L13`/`L729` 强调六包升级与 `pi-env` 分开决定且 `L737` 承认 `1.11.0` 缺未发布的 `windowsHide` 修复，`L735` 却仍将路线 C 标为“优先目标”。
  4. **大版本门槛前后打架**：`L5` 与 `L755` 明确三项任务为升级门槛、D5 失败记任务二未交付并重评是否较小发行，而 `L56` 写成“持续授权和本机执行**均**未成立时才重评大版本”。
  5. **范围降级与验收表漂移**：`L758`/`L759` 将首次配对、泛记忆继承、多实例冲突移入条件候选或触及再处理，但 §7 验收表 `L775-778` 仍保留 `错实例`、`重复兑换`（纯配对场景）与 `普通讲解偏好`。
  6. **工作方式状态空间自相冲突**：`L265` 称打开可信目录只给受管文件操作、命令独立开启，而 §4 图 6 与表格又把原生文件工具与命令捆绑进“可信本机”，并叠加 `仅分析` / `trustProfile` / `Stage`。
  7. **目录层级错位**：顶部目录 `L7` 把 `[首版范围](#scope)` 与 `[怎样验收](#acceptance)` 列为平级，正文 `L763` 的 `<a id="acceptance">` 实为 `## 7` 下的 `###` 子节。
- **实际影响**：研发与维护者在裁决“到底发不发 v5.0”“到底引不引 `pi-env`”“可信本机到底含不含命令”时会读出两套相反的授权依据。
- **建议**：在定稿裁决备忘录或合并进 ADR 前，按本评审第 3 节统一上述 7 处口径并清理重复行与验收表残留。
- **是否阻碍首版**：**是（阻碍正式 ADR 裁决口径一致性）**。

---

### `V5-B09` · 存量低 ROI 重型模块（~2.2 万行 + 多主体/阶段横切债务）缺乏架构隔离带

- **问题**：仓库 138,400 行代码（`*.ts/*.tsx`）中，存在约 2.2 万行在单人日常试用中尚未闭环或极低频的重型子系统，叠加遍布源码的多租户与阶段分支，若不在 v5 设立清晰的架构隔离带，每一次新能力（如 D3 持续授权、D7 能力解析）都会被迫为其编写无收益的兼容胶水。
- **严重程度**：**P2**
- **证据** `[本地源码]`：
  - 仓库实测总代码量（`*.ts/*.tsx`，不含末尾空行）：`src/` 57,771 行（202 文件）+ `web/src/` 15,979 行（73 文件）+ `tests/` 58,943 行（187 文件）+ `evals/` 5,707 行（28 文件）= **138,400 行**。
  - 低 ROI / 未实测闭环的重型存量：`follow+radar+watch` **8,186 行**（第四版 `L446` 承认公网去重/变化路径仍未实测）、`mail+imap+smtp+github+mcp` **5,185 行**（试用未配置却向对话泄露死工具）、`todos+inbox` **3,943 行**、`routines` **2,049 行**（`capabilities/timers/routines.ts` 单文件 1,665 行）、`shadow-replay` **1,066 行**（0 UI、独占 `shadow` 预算池）、`dreaming` **972 行**、`evals/` **5,707 行**。
  - 横切单人产品认知包袱：`src/` 内含 **`1,880` 处** `principalId`/`principal_id`/`allowedPrincipals` 引用、跨 `29` 个文件 **`124` 处** Stage 1/2/3 分支、`42` 处 `mobileHttps` 引用及 `572` 行专属测试。
- **实际影响**：单人/小团队维护时，一旦把新 v5 权限模型、项目接续或 D7 同步扩散到上述全部模块，研发成本和回归测试脆弱度将呈倍增。
- **建议**：**v5.0 绝不做高风险批量删除**，而是设立**硬架构隔离带**：所有 v5 新代码（D3/D4/D5/D7/新提示词）默认面向单人单机心智，零新增 `Stage` 分支、零接入 `shadow-replay`/`routines`/`follow/radar`/`mobileHttps` 新逻辑，并把本机 Shell 权限在 L1 彻底锁死在这些后台/遗留模块之外；待 v5.1 按实际使用遥测决定保留或下线。
- **是否阻碍首版**：**否（架构治理纪律，预防范围蔓延）**。

---

## 5. 最终推荐的整体架构

### 5.1 推荐架构图（v5.0 路线 B + 单冻结 `strict` / `standard` 双正交轴）

```mermaid
flowchart TB
    subgraph L4["L4 Web 工作台与本机入口 (四视图 + 单行 D7 能力胶囊)"]
        Launcher["本机启动器 (manage-local.ps1/.sh: PID+健康门禁后单一开窗 + 自动复制口令)"]
        Auth["Cookie 防互踢 (aegispi_session_port + 30天会话 + 实例端口徽章)"]
        ChatUI["对话页 (单行能力胶囊 + 统一新对话 + 原位授权保草稿 + 失败/Diff/产物展示)"]
        OtherViews["等你处理 / 工作台 / 记忆与成本 + 设置页 (能力状态总览)"]
    end

    subgraph L3["L3 宿主运行期编排 (src/runtime/ — 唯一允许导入 Pi 6 包)"]
        ProfileGate{"trustProfile 档位判定"}
        StrictMode["strict 单冻结高保障档 (v2 合同 + 逐文件 SHA256 + 仅 Docker + 禁本机命令)"]
        StdAxes["standard 个人日常档两正交轴: 工作区访问(无/受管只读/受管读写) x 执行后端(QuickJS/Docker/本机命令)"]

        D7["D7 单一能力解析器 (替代 8 份漂移工具清单 + 隐藏未配置/缺陷工具)"]
        Prompt["Cache 稳定系统提示组装器 (静态工程纪律 + 稳定工作区/OS/AGENTS.md + 尾部易变态)"]
        Watchdog["Watchdog 重构 (前台两段式干预 + 原生读/文件状态/命令指纹)"]
        Compaction["上下文压缩治理 (高保留窗口 + 显式 compaction 槽位 + 验证态保真)"]

        PiCore["Pi 1.11.0/1.11.1 六包 (pi-durable / pi-ai / pi-codemode / pi-mcp / chord / pi-telemetry, 不引 pi-env)"]
        Models["冻结模型出口 models.ts (DNS Pin/SSRF + 微美元三池硬顶 + 在途撤权 abort/narrow-ADR)"]

        ManagedWrap["受管工作区工具适配 (无 NodeExecutionEnv, 调 L2 受管文件栈)"]
        NativeWrap["可信本机薄包装 (原生 read/write/edit 5条防误伤 + 35行 edit 严格守卫 + 极薄 exec 流式脱敏/禁溢写装饰器)"]
        CodeModeWrap["QuickJS Code Mode 适配 (放行 api(), filtered.env=undefined 禁落盘, 仅桥接获准只读)"]
    end

    subgraph L2["L2 宿主能力层 (src/capabilities/)"]
        ManagedFS["受管文件与搜索 (path-jail + 共享 atomic-file-commit.ts + _conflicts/ + L2 find/grep)"]
        DockerIso["离线 Docker 隔离执行 (--network none, 只读快照 + 受管导入)"]
        NetGuard["宿主网络防护 (DNS Pin + SSRF + 连接器两次 CAS / UNKNOWN)"]
        VaultCap["Obsidian Vault 资产读写 (raw/ 硬只读 + 正式 wiki/ Diff 提案)"]
    end

    subgraph L1["L1 治理层与双库持久化 (src/governance/ + 本地资产)"]
        GovDB["aegis-gov.sqlite (WAL+FULL, schema v26: 项目工作区绑定 + 显式槽位持续授权 + 预算/审计/归档吊销触发器)"]
        PiDB["pi-durable.sqlite (Pi 独占执行轨迹库, 配对备份恢复, 严禁旧版降级直开)"]
        SecretGuard["双层零误杀机密防护 (Layer-1 精确路径拒表 + Layer-2 发送前高置信度内容检测 + 凭据仅驻内存)"]
        HostAssets["长期业务资产 (Obsidian raw/ wiki/ briefings/ _conflicts/ + 项目决定与进展)"]
    end

    Launcher --> Auth --> ChatUI
    ChatUI --> ProfileGate
    OtherViews --> ProfileGate

    ProfileGate -->|"高保障/历史回归"| StrictMode
    ProfileGate -->|"日常个人工作"| StdAxes

    StrictMode --> D7
    StdAxes --> D7
    D7 --> Prompt --> PiCore
    D7 --> Watchdog --> PiCore
    Compaction --> PiCore
    PiCore --> Models --> NetGuard

    D7 -->|"本机命令关"| ManagedWrap --> ManagedFS
    D7 -->|"本机命令开 (显式单选/禁传后台)"| NativeWrap
    D7 -->|"默认纯计算/只读桥接"| CodeModeWrap --> ManagedFS
    D7 -->|"陌生代码/模板/strict"| DockerIso

    ManagedFS --> VaultCap --> HostAssets
    ManagedWrap --> SecretGuard
    NativeWrap --> SecretGuard
    Models --> GovDB
    PiCore --> PiDB
    D7 --> GovDB
```

### 5.2 本架构图对第四版架构图（图 1–9）的 5 项关键修正

1. **取消路线 C 优先并移除 `pi-env` 节点**：明确锁定 **Pi `1.11.0`（或 `1.11.1`）现有 6 包**，不引入 50.78 MiB Rust 守护进程。
2. **修补“可信本机裸连原生工具”的泄露漏洞**：在 `NodeExecutionEnv` 外围保留**极薄 `exec` 前置流式脱敏/禁溢写装饰器**（堵住 `bash.js` 在 `afterTool` 前写进 `pi-durable.sqlite` 的红线漏洞），并对原生 `read`/`write`/`edit` 保留 5 条防误操作薄包装与 ~35 行 `edit` 严格匹配守卫。
3. **打平 3 工作方式 × 2 信任档 × 仅分析的状态爆炸**：改用 **`strict` 单冻结档 + `standard` 两根正交可见轴**，“仅分析”即为 `受管只读 + 本机命令关`，不再触发 `vault-history.ts` 抹历史陷阱。
4. **把隐形长循环支柱提到一等位置**：在 L3 显式补全 **Cache 稳定系统提示组装器**、**前台+原生 Watchdog** 与 **高保留窗口 + 显式 `"compaction"` 槽位压缩治理**（直接化解 `V5-B01`–`V5-B03`）。
5. **诚实标出 `schema v26` 与三处通配槽位清理**：明确 `aegis-gov.sqlite` 需做小而独立的 v26 迁移承接项目目录绑定、归档吊销触发器与显式槽位持续授权（化解 `V5-B04`、`V5-B05`）。

---

## 6. 架构减法与自研能力存废清单

> 严格按 7 类分列，每一项精确落到仓库实际文件或模块 `[本地源码]` `[独立判断]`。

| 处置类别 | 具体模块 / 源码位置 | 理由与边界说明 |
|---|---|---|
| **1. 可以直接舍弃** | ① 第四版新增的 **3 工作方式 × 2 信任档 × 独立“仅分析”叠层**概念模型；<br>② 第一轮提出的 **25 方法全自研 `AegisExecutionEnv` VFS** 与基于 `lastReadDigestByPath` 的假 CAS；<br>③ 散落于 8 处文件的**手工维护漂移工具白名单**（`harness.ts:741`、`aegis-policy.ts`、`watchdog.ts:25-28`、`ChatActivity.tsx` 等）；<br>④ `src/web/{persona,memory,settings}-routes.ts` 中的通配写入 `slotName: "*"`；<br>⑤ `ChatView.tsx:375` 拼接纯文本引用字符串的脆弱机制；<br>⑥ 第四版 v5.0 中的“**普通个人记忆持续继承**”条件候选。 | 这些设计要么已在源码证实存在结构性缺陷（假 CAS、通配泄露、状态爆炸），要么直接增加维护负担而无真实用户收益。 |
| **2. 可以交给上游（经极薄 L3 适配）** | ① 文件路径精确解析（`@types`、`U+3000`）：交由 **`pi-durable@1.11.0` `path-utils.ts`**；<br>② 原生 `read`/`write`/`edit` 工具协议、分页截断与多块 Diff：交由 **`pi-durable@1.11.0/tools`**（仅在 L3 保留 5 条防误伤与 ~35 行 `edit` 严格守卫）；<br>③ 轻量计算沙箱与脚本发现/重放：交由 **`pi-codemode@1.11.0` + `quickjs-wasi`**（放行 `api()`、遮蔽 `env`）；<br>④ 单次命令协议、PowerShell 遥测关闭与输出限额：交由 **`pi-durable@1.11.0` `createBashTool`/`createPowerShellTool` + `NodeExecutionEnv`**（配极薄 `exec` 前置流式脱敏装饰器）；<br>⑤ MCP OAuth 自定义 `fetch`：交由 **`pi-mcp@1.11.0`** 接入宿主 SSRF/DNS Pin。 | 不再自研编辑 Diff 算法、Shell 协议解析或自写脚本沙箱；同时坚持不引入 `pi-coding-agent` 与未成熟的 `pi-env`。 |
| **3. 可以合并** | ① **三份原子落盘底层代码**：抽取 `src/capabilities/cognitive/vault-writer.ts:43-74`、`src/capabilities/workspace/console-files.ts:69-125`、`src/capabilities/workspace/importer.ts:129-141` 的公共底层为 L2 `atomic-file-commit.ts`（保留三类业务事务各自独立，同时顺手补强 `importer.ts` 缺失的 `wx` 与 `BigIntStats` 复核）；<br>② **前端 3 种翻页 + 1 压缩按钮**（`ChatView.tsx:1153`、`ChatProject.tsx:96`）：合并为单一底部 `新对话 ▾` 入口；<br>③ **重复的连接器配置卡片**（`WorkspaceView.tsx:222-307` vs `SettingsPanel.tsx:724-846`）：合并为“设置页管连接与配置，工作台只展示只读摘要”；<br>④ **浏览器打开归属**：合并 `src/index.ts:1739-1745` 与 `scripts/manage-local.ps1:247` 的分裂开窗逻辑至启动脚本单一路径；<br>⑤ **SSRF 与 DNS Pin**（`src/capabilities/web/http.ts`）：文档与心智合并为统一的“宿主网络出口防护”。 | 消除重复实现与用户心智分裂，但不强行合并异质业务事务。 |
| **4. 应仅保留在特定工作方式** | ① **Docker 容器生命周期与快照导入**（`docker-sandbox.ts`、`importer.ts`）：仅用于 `隔离执行` 后端与 `strict` 档，不再强加于标准档普通写；<br>② **13 类提示词注入全量拦截**（`src/governance/scanner.ts`）：仅严格拦截外部不可信输入（网页/邮件/MCP）及持久化写入（`memory`/`wiki`/规则），不对受管代码与 QuickJS 计算输出整段抹空；<br>③ **硬性 Path Jail 与 `_conflicts/` CAS**：完整执行于 `受管工作区` 与 `隔离执行`（可信本机仅作防误操作薄层）；<br>④ **L2 `find`/`grep`**：由受管工作区按 Path Jail 与第 1 层拒表执行；<br>⑤ **`strict` 逐文件 SHA-256 与 v2 模型合同**：仅锁死于 `strict` 单冻结档。 | 让强安全机制精准匹配威胁模型，停止用“处处一刀切”制造日常阻力。 |
| **5. 必须继续自研（不可替代护城河）** | ① **L1 治理核心**：微美元三池预算（`budget.ts`）、外部写入两次 CAS 与 `UNKNOWN` 防重发（`approvals.ts`、`effects.ts`）、按目标+显式槽位持续授权与吊销（`policy.ts`）、宿主内存凭据存储（`operator-credentials.ts`）；<br>② **双层零误杀机密防护**：第 1 层精确路径拒表 + 第 2 层发送前内容机密检测器 + `exec` 前置流式脱敏；<br>③ **冻结模型出口与宿主网络防护**（`models.ts`、`stream-pipeline.ts`、`web/http.ts`）；<br>④ **Obsidian 长期资产治理**：`raw/` 硬只读、正式 `wiki/` Diff 提案（`vault-writer.ts`）、`ADR-0011` 披露边界、`ADR-0025` 原句核对；<br>⑤ **个人项目状态与知识体系**：`project_entries` 区分 `implemented`/`project_verified`/`plan`、项目目录绑定、跨重启项目接续与双库配对备份恢复；<br>⑥ **L3 统一能力解析器（D7）**、Cache 稳定提示组装器与原生 Watchdog。 | Pi 上游（含 `pi-durable`、`pi-env`、Roam）均不提供这些能力，它们是 AegisPi 存在的根本价值。 |
| **6. 暂时保留，待替代条件满足后删除** | ① `src/capabilities/workspace/docker-sandbox.ts` 约 430 行零生产调用的**同步 Docker 函数**（`L144, L252, L445, L1114, L1118`；`inspectDockerEnvironment L177` 保留）：待 v5.1 迁移 `tests/sandbox/workspace-import.ts` 至异步接口后删除；<br>② `src/cli/host-options.ts:24` 等 29 文件 **124 处 `Stage 1/2/3` 分支**：先收敛为显式 CLI 环回出口开关，核实无回归后在 v5.1 退役；<br>③ `src/governance/rules.ts:171` 硬编码 `"NorthAdb/"`：参数化为显式配置（未配默认 fail-closed Tier 2）；<br>④ `ADR-0012`–`0015` 针对单个站点的策略指纹补丁：待 v5.1 合并为统一不可信文档隔离策略后经 ADR 退役；<br>⑤ `src/runtime/console-facade.ts` 中无 UI 的 `shadow-replay` 与旧测试 5-SHA 锁哈希：v5.0 原样保留回归门禁，v5.1 另行评估。 | 先隔离开、零风险不动回归基线；替代条件经证据确认后再清理，避免一次大扫除引发连锁爆破。 |
| **7. 不值得首版处理（设硬隔离带或远期重评）** | ① `@earendil-works/pi-env`（Rust 守护进程与 50.78 MiB 全平台二进制）；<br>② RFC 8628 本机首次短码配对（D6）；<br>③ 历史 `memory_notes` 加字段改表与跨项目记忆空间重构；<br>④ 三栏工作台 UI、交互式常驻终端（ConPTY/`pi-env hold`）、容器内 `pi-env`；<br>⑤ 专用 Office/PDF/媒体工具、自动记忆提炼、子 Agent 并行；<br>⑥ 存量重型模块改造（`follow/radar/watch` 8,186 行、`routines` 2,049 行、`dreaming` 972 行、`mobileHttps` 42 处及 `1,880` 处 `principalId` 去多租户重构）；<br>⑦ `harness.ts`（3,695 行）与 `src/index.ts`（1,825 行）整体拆解、`aegis-gov.sqlite` 98 张表大合并。 | 要么与 v5.0 三项核心任务无关，要么改动半径极大而边际收益极低；保持隔离带冻结，严禁挤占首版精力。 |

---

## 7. 最合理的 v5.0 首版范围

### 7.1 四栏范围清单（严格收口，不混杂长期愿景）

| 归属类别 | 具体范围项 | 定位与硬门禁说明 |
|---|---|---|
| **必须完成（v5.0 不可分割底座）** | 1. **路线 B 六包升级**（经 `ADR-0019` 将现有 6 包升至 `1.11.0`，若开发锁定前 `1.11.1` 发布则直接锁 `1.11.1`，**不引 `pi-env`**；前置 Spike 阶段先用 `1.10.0` 做零扰动基线）<br>2. **文件与计算闭环**：受管 L2 文件工具 + 共享底层 `atomic-file-commit.ts` + L2 `find`/`grep`；QuickJS Code Mode 标准档默认开启（放行 `api()`、`filtered.env = undefined` 禁落盘、取消嵌套 `scanMemoryText` 整段误抹、仅桥接获准只读工具）<br>3. **持续授权与机密防护（D3）**：工作区目录 + 指定模型目标显式槽位持续授权（清理全部 3 处 `slotName: "*"`）、双层零误杀敏感排除（精确路径拒表 + 发送前高置信度内容机密检测器）、工作区撤权立即 `abort` 在途请求（或窄 ADR-0020 更新 `models.ts:1254`）<br>4. **运行时长循环四大补丁（化解 `V5-B01`–`V5-B03`、`V5-B06`）**：D7 单一能力解析器（含隐藏未修复的 `skill_run_script` 与主对话移除 `worker_run_sandbox_job`）；Cache 稳定系统提示组装器（含 OS/Shell/验证纪律/`AGENTS.md`）；前台两段式 + 原生工具 Watchdog；调高 `compactionKeepRecentTokens` + 显式 `"compaction"` 槽位授权<br>5. **最小任务三（确定性项目接续）**：独立 `schema v26` 迁移（可选每项目 `workspace_root` + 显式槽位持久化 + `archive` 吊销触发器）、动态载入 `normal` 项目目标/决定/限制 + 明确确认的近期进展/下一步（带 `origin` 标签）、修复活跃项目摘要交接 `403`（`V5-B04`）、统一底部 `新对话 ▾` 入口<br>6. **对话页与本机启动最小收口**：单冻结 `strict` + `standard` 两正交轴单行能力胶囊头部；`ChatActivity` 失败退出码/输出/Diff/产物展示 + 放开 `ChatWorkspaceBridge` 后缀限制 + 原位授权保草稿（替换纯文本拼接引用）；修 `manage-local.ps1` 健康门禁与单一开窗 + `aegispi_session_<port>` 防互踢 + 首次启动自动复制口令 + `localStorage` 非敏感导航恢复 | 项 1–6 全部位于受管/宿主边界内，无需突破同账户 OS 隔离假设，即可独立交付任务一、最小任务三以及全部稳定性与交互短板。 |
| **条件纳入（凭 ADR + Spike 3 证据放行）** | 1. **D5 显式本机账户命令（支撑任务二与 `v5.0` 命名门槛）**：基于 `pi-durable@1.11.0` `NodeExecutionEnv` + `createReadTool`/`createWriteTool`/`createEditTool`（5 条防误操作薄包装 + ~35 行 `edit` 严格匹配前置守卫 + `tool-images.ts` 格式对齐 `V5-B07`）+ `createPowerShellTool`/`createBashTool`（极薄 `exec` 前置流式脱敏与禁溢写装饰器 + `inheritEnv: false`）<br>2. **窄 ADR-0020 修正**（仅在 Spike 证实异步 `abort` 竞态不可接受时将 `models.ts:1254` 扩至 `workspace_read`）<br>3. **`manage-local.sh` 补齐 `open` / `copy-token`**（若 Linux 桌面试用确需对称入口） | **硬门槛**：必须先通过三层信任边界 ADR 签批 + Spike 3 Windows 进程树与流式脱敏实测。**若阻断，不得卡死“必须完成”项，立即解耦为较小版本先发**。 |
| **可以延期（明确留待 v5.1 / v5.2+）** | 1. **`@earendil-works/pi-env`（路线 C）**：待 `1.11.1+` 正式发布 + Spike 3 证实 `taskkill /T` 不可接受 + 二进制供应链 ADR 后在 v5.1 重评<br>2. **自动回执提炼为项目进展**：先由用户确认/记录，待稳定使用后再做候选提炼<br>3. **历史 `memory_notes` 补元数据与泛记忆持续继承**（v5.1）<br>4. **历史债务清理**：删同步 Docker ~430 行、退役 Stage 1/2、合并 ADR-0012–0015、评估 `shadow-replay`（v5.1）<br>5. **高阶工作台与远期能力**：RFC 8628 短码配对（v5.2+）、三栏工作台、交互常驻终端、容器内 `pi-env`、专用 Office/PDF 工具、子 Agent 并行 | 每项均与首版核心闭环解耦，且绑定清晰的重评触发证据（见第 8 节）。 |
| **建议取消（直接否定）** | 1. **自研 25 方法完整 `AegisExecutionEnv` VFS 及 `lastReadDigestByPath` 假 CAS**<br>2. **把路线 C（未发布修复 + `pi-env`）作为 v5.0 “优先目标”**<br>3. **在 `strict` 与 `standard` 之上交叉 3 工作方式 × 独立“仅分析”叠层 × 3 Stage 的复杂状态矩阵**<br>4. **用宽泛 `*secret*` 文件名通配符做敏感排除**<br>5. **继续用 `slotName: "*"` 兼容压缩/交接/记忆授权**<br>6. **带着“任务二未交付”发 `v5.0` 大版本** | 已被本轮源码与上游证据证伪或证明长期负收益，直接取消以减少反复讨论。 |

### 7.2 正面回答：“如果只能保留一半改动，应该留什么、砍什么？”

- **坚决保留的一半（高 ROI、零外部阻塞、可独立发布）**：
  1. 路线 B 六包升级（或先在 `1.10.0` 验证完即刻切 `1.11.0`）+ 受管 L2 文件栈（含 `atomic-file-commit.ts` 与 L2 `find`/`grep`）；
  2. QuickJS Code Mode 默认开（`api()` + `filtered.env=undefined` + 停止整段抹空）；
  3. D3 工作区持续授权（双层零误杀机密防护 + 清理 3 处 `slotName="*"`）+ 原位授权保草稿；
  4. 运行时四大底座修复（D7 单一解析器 + Cache 稳定系统提示 + 前台/原生 Watchdog + Compaction 保留窗口与 `"compaction"` 槽位）；
  5. 最小任务三（v26 存项目目录与 `normal` 目标/决定/限制/手工 `next`、修摘要交接 `403`、合并 `新对话 ▾`）+ `ChatActivity` 失败详情 + `manage-local.ps1` 与防互踢 Cookie 修复。
- **坚决砍掉的一半（低 ROI 或外部风险不可控）**：
  1. 全部 `pi-env`（路线 C）接入；
  2. D5 本机账户命令（移出首批或单独作为解锁 `v5.0` 的第二阶段门控，先将上面保留的一半以独立较小版本干净交付）；
  3. 自动从工具回执提炼项目进展、普通个人记忆持续继承、RFC 8628 本机配对；
  4. 同步 Docker 删除、Stage 1/2 清理、ADR-0012–0015 合并与存量低 ROI 模块改造。

### 7.3 整体改动规模定性与最大交付风险

- **改动规模定性**（不做无实测依据的精确人日或百分比拍脑袋估算）：
  - **仅交付“必须完成”底座**：属**中等规模、高可控度**的运行期与治理层重构，主要集中在 L3 运行期编排（提示词/D7/Watchdog/压缩/Code Mode）、一次独立的 L1 `schema v26` 小迁移与局部 Web 对话页收口，无外部未发布依赖，跨平台风险低。
  - **叠加“条件纳入”的 D5 本机命令**：复杂度**跃升一个量级**，核心增量不在工具代码行数，而在跨平台进程回收（Windows/Linux）、流式脱敏零泄露审计、同账户安全 ADR 裁决与双端端到端实测验证。
- **首版唯一最大的交付风险**：**把“未发布上游依赖（`pi-env`）+ 高审慎同账户安全裁决（D5）+ 跨表状态机重构（任务三全量）+ 运行期底层补丁（`V5-B01`–`V5-B05`）”绑成单一不可拆分的 monolith 发布包，且缺乏清晰的减压阀**——一旦 D5 或上游发布卡住，原本最稳、最立刻提升日常体验的任务一、D3、D7 与长循环稳定性会被无限期拖死。按上表设立“必须完成底座 vs 条件纳入 D5”的硬分界，即可彻底化解该风险。

---

## 8. 后续版本值得保留的方向（附触发重评条件）

> 所有后续方向严禁在首版预埋复杂抽象或提前引入重依赖，**仅当客观使用证据满足触发条件时重新打开评估** `[独立判断]`。

| 目标窗口 | 值得保留的方向 | 触发重评的客观条件（未满足不立项） |
|---|---|---|
| **v5.1（稳定化、专项还债与按需进程增强）** | 1. **按证据决定是否升级 `pi-env`（路线 C）**：引入 Windows Job Object 与 `DaemonCommandsExecutionEnv`。<br>2. **存量技术债专项清理**：迁移 `tests/sandbox/workspace-import.ts` 并删除 `docker-sandbox.ts` ~430 行同步重复代码；将 `Stage 1/2` 转为显式 CLI 参数并下线 29 文件 124 处分支；合并 `ADR-0012`–`0015`；评估无 UI 的 `shadow-replay` 去留。<br>3. **`memory_notes` 补齐 `sensitivity`/`origin`/`project_id` 元数据**：为经过分类与来源核验的长期个人事实提供受控跨会话检索。<br>4. **自动提炼项目进展候选**：从已验证的工具回执生成 `pending` 候选条目，始终保留人工确认与撤销。 | ① v5.0（或前置较小版本）完成一轮真实多日个人自用；<br>② 若评估 `pi-env`，须同时满足 `1.11.1+`（含 `windowsHide: true`）已在 npm 发布 + Spike 3 实测证实 `NodeExecutionEnv` `taskkill /T` 孤儿泄漏为真实高频痛点 + 二进制供应链审查通过；<br>③ 确有自用证据表明纯手工维护 `next`/使用 `SOUL.md` 仍造成频繁中断。 |
| **v5.2+（工作台扩展与复杂长任务）** | 1. **按需展开右栏审阅面板**（多文件 Diff 与产物预览，仍守 Elanor 风格与四视图为主）。<br>2. **交互式常驻终端与开发服务托管**（借鉴 Roam `taskId` 幂等键，显式归属、重连与停止入口）。<br>3. **任务级离线容器工作副本**（先基准对比 `docker exec` 复用卷，证实瓶颈后再评估容器内 `pi-env`）。<br>4. **无 URL 凭据的本机配对协议**（RFC 8628 风格）。<br>5. **真实 Office（Excel/Word/PDF）与媒体专用工具链**。<br>6. **多步骤计划编排与受限子 Agent 并行**（子任务收窄权限并计入统一三池预算）。 | 分别要求：① 真实试用中多文件审阅切外部编辑器成为周度高频摩擦；② 边启 dev server 边调试成为周度刚需；③ 多步陌生代码强隔离任务高频出现且一次性容器冷启动经实测成为主要耗时；④ 30 天 Cookie + 防互踢 + 自动复制口令后仍存在显著登录阻力；⑤ 附件与本机脚本无法可靠完成高频办公格式任务；⑥ 单 Agent 稳定闭环后确有可拆分并行的耗时瓶颈。 |

---

## 9. 仍需维护者裁决的问题

> 严格按四类分列。**维护者在第四版及此前沟通中已经明确确认的原则（如继续留 AegisPi + Pi SDK、宿主持有长期业务资产、Elanor 四视图优先、不做 URL 传凭据、不向 `harness.ts`/`aegis-policy.ts` 堆业务逻辑、Docker 缺失绝不自动回落本机等）不再重复索要裁决**，仅列出尚存新证据、边界未定或须正式签批的事项。

### 9.1 技术事实（需要定口径以锁定架构）

1. **SDK 正式目标确认为路线 B（`1.11.0`/`1.11.1` 六包，不引 `pi-env`）**：维护者是否确认撤销第四版将路线 C 标为“优先目标”的提法，改为“Spike 用路线 A `1.10.0` → 正式开发锁路线 B `1.11.0`/`1.11.1` → 路线 C 留待 Spike 3 证据与 `1.11.1+` 发布后再评”？
2. **明确批准 `aegis-gov.sqlite` 独立 `schema v26` 迁移**：第四版尚未显式拍板 v25 复用还是 v26 迁移。基于本轮发现（每项目可选 `workspace_root`、`archive` 吊销触发器、显式槽位持久化授权、修复 `V5-B04` 摘要交接 `403`），是否确认单列一次轻量 `v26` 迁移并与 SDK 升级解耦验收？
3. **ADR-0007 图片格式与 `models.ts` 在途撤权的最小修法选择**：
   - `tool-images.ts:19`（`V5-B07`）：选择扩展像素重编码支持 JPEG/WebP，还是保持仅 PNG 并同步改写 `read` 工具说明？
   - `models.ts:1343`（`V5-R12`）：首版接受 `harness.ts` 主动 `abort`（不动冻结的 `models.ts`），还是直接签一份极窄 `ADR-0020` 修正案将 `L1254` 扩至 `workspace_read`？

### 9.2 产品偏好（仅列有新证据或边界尚未定死项）

1. **大版本门槛一致性（修 `V5-B08` #4）**：第四版 `L56` 与 `L755` 存在口径冲突。请最终确认：**若 D5 本机命令因 ADR 或 Windows 进程管理受阻，是否坚决不发 `v5.0`**，而是先将“任务一 + 最小任务三 + 底座修复”作为独立较小版本发布？
2. **彻底移出“普通个人记忆持续继承”候选与精简翻页入口**：鉴于 `memory_notes` 缺分类元数据且 `Persona (SOUL.md)` 已持久化，是否同意将泛记忆继承直接移至 v5.1（不再挂在 v5.0 条件候选栏），并把 3 种翻页 + 1 压缩收口为单一底部 `新对话 ▾`？
3. **前台 Watchdog 默认干预尺度（`V5-B01`）**：前台自主循环连续 3 轮同指纹无新进展时，维护者偏好“自动注入 steer 提示并在再次停滞后暂停等待用户”，还是“仅在 UI 醒目告警由用户手动点停止”？

### 9.3 安全风险接受（须以正式 ADR 签批后方可实施）

1. **同账户 OS 级本机命令剩余风险接受（修订 `ADR-0004` / `ADR-0008` / `AGENTS.md §4`）**：是否正式接受在 `standard` 档用户显式单选开启“本机账户命令”时，对 Shell 子进程而言 Windows DPAPI `CurrentUser`（`$null` 熵）、Linux 同 UID `0600` 主密钥、Path Jail、`raw/` 硬只读、Wiki Diff、SSRF/DNS Pin 与 `--data-dir` SQLite 完整性在操作系统层面均不再受宿主隔离保护，仅靠用户对目标项目的显式信任与防误操作薄层约束？
2. **历史通配槽位 `slot_name='*'` 处置口径（`V5-B05`）**：清理 `persona-routes.ts`、`memory-routes.ts`、`settings-routes.ts` 全部三处通配写入后，对存量库中已存在的 `slot_name='*'` 记录是立即失效要求用户重签一次，还是仅降级收缩为 `["router", "compaction"]`？
3. **受管代码与 QuickJS 输出降级 13 类扫描策略（修订 `ADR-0006`）**：是否批准取消对受管工作区代码与 QuickJS 计算输出执行 13 类注入正则整段抹空（改由截断 + 标注原因），仅对外部不可信输入（网页/邮件/MCP）及持久化写入保持严格拦截？

### 9.4 待验证假设（给出最小补充证据要求，不展开为实施任务书）

| 编号 | 待验证核心假设 | 所需的最小补充证据（仅用于支持或否决决策） |
|---|---|---|
| **H-R2-1** | **模型上限 vs 工具缺口归因** | 在 `1.10.0` 下用同一模型、同一思考档与 2–3 项留出合成题，取得 `A（原版 pi 1.10.0）` 与 `B（AegisPi v4.1.0）` 的单次完成率、错误类型与 Token 对比样本，确认工具与自查究竟贡献多大比例。 |
| **H-R2-2** | **Windows `NodeExecutionEnv` 进程树可接受度** | 在 Windows Node `22.23.5` 下对 `createPowerShellTool` / `createBashTool` 构造 3 类真实开发子进程场景（正常单测、超时孙进程 `node` 服务、后台 `sleep &` 取消），取得残留进程数与流式前置脱敏核验结果——**直接裁决是否需要立项等待 `pi-env@1.11.1+`**。 |
| **H-R2-3** | **长循环 Compaction 与 Prompt Cache 稳定性** | 在 15–30 轮连续“读代码 → 改文件 → 跑测试”合成轨迹上，验证调高 `compactionKeepRecentTokens` + 显式 `"compaction"` 槽位后不发生 1 轮失忆或 `decline` 死锁，并核查 `models.ts:1219-1231` 计算的 `prefix` / `getCacheAffinity` 在普通多轮对话中保持稳定。 |
| **H-R2-4** | **路线 B `1.10.0 → 1.11.0` 配对恢复与双端兼容** | 在隔离目录以 Node `22.23.5` 完成一次 `1.10.0 → 1.11.0`（六包无 `pi-env`）的构建、`tsc --noEmit`、现有核心安全回归与配对备份/拒绝旧版降级打开验证。 |
| **H-R2-5** | **双层机密防护零误杀率** | 用包含合成 PEM/GitHub/AWS/LLM 密钥与正常代码（如 `secret-manager.test.ts`、CSV、lockfile）的混合夹具，验证第 1 层精确拒表 + 第 2 层内容检测的拦截率与误报率。 |

---

## 10. 最终结论

### 10.1 对维护者七个终局问题的直接回答

1. **如果由你负责长期维护这个项目，你会采用第四版方案吗？**\
   **有条件采用，不会原样照搬。** 第四版的方向（留在 AegisPi、双库资产解耦、三任务价值锚点、诚实面对同账户本机信任、拆开 A/B/C 三条 SDK 路线与对照验收）是对的，距离正式裁决只差最后一次收口；但如果让我长期维护，我会先做四项硬性修正才批准动工：① 把 SDK 首版目标从路线 C 改成 **路线 B（升现有 6 包至 `1.11.0`/`1.11.1`，不引 `pi-env`）**；② 取消 `trustProfile × 3 工作方式 × 仅分析 × 3 Stage` 组合矩阵，改为 **`strict` 单冻结档 + `standard` 两根正交可见轴**；③ 在方案层直接补齐本轮新挖出的 5 个 P0 源码盲区（`V5-B01`–`V5-B05`）；④ 锁死大版本减压阀（D5 受阻就先发完整较小版本，绝不发残缺 `v5.0`）。

2. **你最希望删除哪几项设计？**
   - **删除「把路线 C（`+ pi-env`）作为 v5.0 优先目标」**：当前 `1.11.1` 尚未发布，`pi-env@1.11.0` 仍有 Windows 弹窗 Bug 与 50.78 MiB 全平台二进制维护税，且 `NodeExecutionEnv` 尚未经实测证伪。
   - **删除「`trustProfile × 3 工作方式 × 运行中仅分析`」多层状态叠加**：用 `strict` 单冻结档 + `standard`（工作区访问 × 执行后端）两根正交轴替代，直接消灭非法组合与 `vault-history.ts` 删历史冲突。
   - **删除（或移出 v5.0 候选）「RFC 8628 本机首次配对」「宽泛 `memory_notes` 持续继承」「自动回执提炼进展」**：三者均在首版引入独立状态机或高危认证面，远不如修好单次开窗、端口区分 Cookie、`Persona` 复用与最小项目接续划算。
   - **删除「裸原生工具直通」幻想**：即便不造 25 方法自研 `AegisExecutionEnv`，也必须删除“可信本机可以完全不包 `exec` 装饰器与薄工具守卫”的简化假设（否则会立刻踩爆 `bash.js` 流式写明文进 `pi-durable.sqlite`、ADR-0007 图片错配与 `edit-diff` 模糊改写）。

3. **你最希望补充哪几项设计？**
   - **补上长循环运行时底座四大 P0 补丁**：前台 Watchdog 最小防空转干预与 4 处原生工具进展盲区修复（`V5-B01`）；调高 `compactionKeepRecentTokens` 并在 D3/D4 显式包含同目标 `"compaction"` 槽位以防长循环压缩死锁（`V5-B02`）；面向缓存稳定性的 L3 基础系统提示词组装器与 `AGENTS.md` 加载（`V5-B03`）；以及 `bash.js` `onOutput` 前置流式脱敏与禁 raw spill 的极薄 `ExecutionEnv.exec` 装饰器 + `code-mode.ts:111` 遮蔽 `filtered.env`（`V5-B05`）。
   - **补上项目接续的底层阻塞修复**：独立 `aegis-gov.sqlite` `v26` 轻量迁移（每项目可选 `workspace_root`、归档自动吊销、显式槽位持久化），顺带根治活跃 `project_context` 调摘要交接必报 `403` 与修改决定即锁死当前对话（`V5-B04`），并清掉 `persona`/`memory`/`settings` 全部三处 `slot_name='*'` 通配泄露（`V5-B05`）。
   - **补上 ~35 行 L3 `edit` 严格匹配前置守卫与 ADR-0007 图片格式对齐**：保住 `.csv`/`.json`/中文标点不被 `edit-diff.ts` 模糊改写（`V5-R07`），并消除 `tool-images.ts:19` 与 `read.js:55` 的格式宣称错配（`V5-B07`）。
   - **补上 2.2 万行存量低 ROI 重型模块的架构隔离带**：明确 `v5.0` 不为 `follow/radar`、`routines`、`shadow-replay`、`mobileHttps` 与多主体机制叠加新适配（`V5-B09`）。

4. **你认为 Codex 哪些判断是正确的？**
   - **完全正确并纠正了第一轮**：① 拒绝为受管工作区预建 25 方法完整 `AegisExecutionEnv` 及在 `ExecutionEnv.writeFile` 内伪造 `lastReadDigestByPath` CAS（`V5-R05`）；② 通过纯函数复现证实 `1.10.0` 的 `path-utils.js` 在进入 `ExecutionEnv` 前就不可逆地破坏 `@`/`U+3000`，且 `edit-diff.ts` 模糊匹配在 `1.10.0`/`1.11.0` 同样会改写同行无关引号（`V5-R07`）；③ 指出 `models.ts:1254/1369` 已有发送前与部分增量检查，不能草率宣称无检查或盲目解冻 `models.ts`，也不能用宽泛 `*secret*` 误杀 `secret-manager.test.ts`（`V5-R12`）；④ 指出第一轮高估前台 Watchdog 立即误杀，且每日打断次数/偏好覆盖率缺乏实测（`V5-R08`、`V5-R14`）；⑤ 核实 `inspectDockerEnvironment` 仍有浏览器/安全测试调用者、裸 CLI 默认 Stage 1 影响出站语义，以及三套原子写只能共享底层提交原语而不能强并业务事务（`V5-R16`）；⑥ 将 SDK 升级与 `pi-env` 引入拆开决策，并用同版本 `A/B/C0/C1` + 留出题重构验收设计（`V5-R02`、`V5-R10`）。

5. **哪些判断你仍然不同意？**
   - **仍将路线 C（`+ pi-env`）标为首版优先目标（`V5-R10`）**：`1.11.1+` 尚未发布、`pi-env@1.11.0` 确认带 Windows 弹窗 Bug 且重达 50.78 MiB，在尚未用 Spike 3 证伪 `NodeExecutionEnv` 之前，应明确锁定 **路线 B** 为首版目标。
   - **以“不预建完整 `AegisExecutionEnv`”推导出“可信本机裸用上游原生工具 + 与受管拆成两套平行文件栈”的乐观简化（`V5-R05`、`V5-B05`、`V5-B07`）**：源码证明 `bash.js` 流式写 `LiveDoc`/spill、Code Mode 隐式写 `createTempDir`、ADR-0007 图片错配与缺失 `conversation_sources` 登记都要求一层极薄的 L3 `exec` 装饰器与工具防误操作薄层。
   - **保留 `trustProfile × 3 工作方式 × 仅分析` 多维状态与仅在“两项均未成立”时才重评大版本的模糊门槛（`V5-R01`、`V5-B06`、`V5-B08`）**：既增加前端/运行时状态空间，又留下交付“任务二缺失的残缺 v5.0”的风险口子。
   - **低估任务三的底层状态机改动面，且仍在 v5.0 候选与验收表中保留 RFC 8628 配对与泛记忆继承（`V5-R13`、`V5-R14`、`V5-B04`）**：必须明确立项 `v26` 轻量迁移并先解决摘要交接 `403` 与通配槽位，同时把配对和泛记忆干净移出 v5.0。

6. **你认为 v5 首版最大的风险是什么？**\
   **两个叠加风险，首要的是「把未验证基础设施赌注与核心体验收益强捆绑且不设发布减压阀」**：如果把等待上游 `1.11.1+`/`pi-env`、签署同账户 OS 级安全 ADR、双文件栈、任务三全链路撤权与 5 个 P0 底座缺陷全部塞进同一艘船，一旦 D5 或 Windows 进程回收受阻，就会把原本低风险、高收益的“文件对账 + QuickJS + D3/D7 + 提示词/Compaction/Watchdog 修复 + 最小项目接续”一并拖死。**第二大技术风险是「长循环自主执行中的隐蔽静默失效」**——即 `V5-B01`（前台 Watchdog 零干预烧光预算）、`V5-B02`（2048 tokens 压缩失忆与 `"compaction"` 授权死锁）和 `V5-B05`（`bash.js` 流式明文绕过 `afterTool` 落盘 `pi-durable.sqlite`）。

7. **距离形成正式方案，还缺少什么？**\
   只差三件可在短期内闭环、且不需重开大纲讨论的确定动作：
   - **文档小修（非重写）**：在第四版原稿上修正 `V5-B08` 列出的 7 处文内矛盾（含删 §6 重复行、改优先目标为路线 B、对齐 `L56`/`L755` 大版本门槛与验收表裁剪），把工作方式收敛为 `strict + standard 两正交轴`，并纳入 `V5-B01`–`V5-B07` 与 `v26` 迁移口径。
   - **5 项最小实证补充（§9.4 `H-R2-1`–`H-R2-5`）**：同模型 `1.10.0` A/B 留出题基线、Windows `NodeExecutionEnv` 子进程/孤儿实测、15–30 轮长循环 Compaction 与 Prompt Cache 核验、隔离目录 `1.10.0 → 1.11.0` 六包升级配对恢复演练、双层机密检测误报夹具测试。
   - **维护者对 §9.1–§9.3 的拍板与 4 份增量 ADR 签批**：同账户 D5 剩余风险接受（修订 `ADR-0004`/`0008`）、路线 B 锁版本（修订 `ADR-0019`）、Code Mode 开放与扫描降级（修订 `ADR-0006`）、窄范围项目接续与显式槽位持久化（局部替代 `ADR-0024`）。

---

### 10.2 未验证事项与审计边界

本报告严格遵守只读、不改源码、不访问隐私与不调付费模型的审计约束，以下 7 项**未经实机运行检验**，均属明确标注的未验证边界：

1. **未执行任何代码构建、测试套件或付费模型调用**：未运行 `tsc --noEmit`、单元测试、浏览器回归或实时模型对照；所有源码缺陷（含 `V5-B01`–`V5-B07`）均由静态源码与已安装 `node_modules/@earendil-works/*@1.10.0/dist/` 精确追踪得出。
2. **未在 Node `22.23.5` 实机安装运行 Pi `1.11.0` 或执行 `1.10.0 → 1.11.0` 配对备份恢复演练**：`1.11.0` 零破坏性改动与 SQLite 4 文件字节一致来自 GitHub `v1.10.0` / `v1.11.0` 源码逐文件比对与哈希核验，尚需在隔离目录完成实机验证。
3. **未实机压测 `NodeExecutionEnv` 与 `DaemonCommandsExecutionEnv` 在 Windows/Linux 上的孤儿进程清理行为**（`taskkill /F /T` vs Windows Job Object 降级路径）。
4. **未解包检验 `@earendil-works/pi-env@1.11.0` 预编译二进制的 Linux glibc/musl 动态链接、Windows Authenticode 签名及溢写日志（`pi-output-*.log`）实际 OS ACL 权限**。
5. **未实机测量目标模型在当前 `models.ts:1219-1231` 下的 Prompt Cache 命中率变化及最优 `compactionKeepRecentTokens` 经验阈值**。
6. **未检视 `docs/v4/assets/trial-41/*.jpg` 实机截图，未深入排查 `project-links.ts`、`project-sources.ts`、`project-quote.ts` 调用点之外的内部实现**。
7. **未读取 `.env`、`selfuse.local.json`、`owner-baseline.local.md` 或任何本地真实凭据与个人数据**。
