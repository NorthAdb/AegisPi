# AegisPi v2 · R-01 真实 DeepSeek 阶段三全链联调与 R-02 前置核对报告

> **记录口径**：本报告严格遵守 [AGENTS.md](../../../AGENTS.md) 第 5 条与 [TASKBOOK-3-STAGE3.md 第十节](https://github.com/NorthAdb/AegisPi/blob/v2-zero-trust-runtime-baseline/docs/v2/TASKBOOK-3-STAGE3.md) 要求。本轮仅针对 **真实 DeepSeek（`deepseek-flash`）** 取得显式授权并独立执行，**未启用**真实 Gmail 与真实 GitHub MCP；所有真实 API Key 仅由所有者在本机通过 Windows DPAPI 录入，零凭据、零真实隐私正文进入本仓库或日志。本报告所列均为 **v2 本次实测结果**，与历史 v1 基线（`327/327`、`selfuse 31/31`）及阶段三本地替身门禁成绩严格分列。

---

## 一、联调环境与契约基线

- **日期与窗口**：2026-11-30 `21:16 – 21:39 UTC+8`（DeepSeek 峰时计费窗口）
- **代码基线**：分支 `v2`，commit `186bdb5`（联调全程工作树干净）
- **锁定工具链与容器环境**：
  - OS：Windows x64
  - Node：`v22.23.5`（`D:\AegisPi\tools\node-v22.23.5\node.exe`，内置 SQLite `3.54.1`）
  - npm：`10.9.9`
  - Docker Desktop：`ServerVersion=29.9.2`
  - 前端构建：`web/dist`（构建时间 `2026-11-30 16:08`，晚于最新前端源码修改）
- **独立运行配置**：
  - 数据目录：独立 C 盘 NVMe SSD 干净目录（`C:\AegisPiLiveTest\data`，`--stage 3`、`--port 4315`、`--task-limit-mu 800000`、`--day-limit-mu 1500000`）
  - 模型契约（[credentials.ts](../../../src/governance/credentials.ts)）：`deepseek / deepseek-flash`、`https://api.deepseek.com`、契约与价格版本 `deepseek-flash-v4.1-2026-11`、`publishedContextWindowTokens = 1_000_000`、`maxTokensHardCeiling = 384_000`、`requiredWireThinkingMode = "disabled"`、`maxTokensIncludesReasoning = true`、峰时费率下限 `in = $0.30/1M` / `cacheRead = $0.006/1M` / `out = $1.20/1M`
  - 凭据与环境擦除：经网页「设置 → 模型 API」以 Windows DPAPI 落盘；`aegis-gov.sqlite` 审计事件 `host_startup_env_scrubbed` 记录 `allScrubbed: true`、`remainingSecretVars: []`

---

## 二、阶段三全链实测结果（真实 DeepSeek + 本机 Docker）

| 验收项 | 实测过程与脱敏后端证据 | 结论 |
| --- | --- | --- |
| 1. 启动与双库健康 | `GET /api/health` 返回 `READY`、`pairedCheckOk: true`、`selfCheckErrors: []`、`runtimeEpoch: ep_0ec931dfb45e4dfbb595fe4c1b5614e7`；`operator-connections.json` 仅含模型 DPAPI 引用，Gmail/GitHub 为 `false` | **PASS** |
| 2. 真实逐 token 流式问答 | 会话 `conv 8` 真实逐 token 流式输出，请求 `mreq_737bb5d4...` 预留 `301,229 mu` -> 实结 `655 mu`（`in=2107, out=19, cacheRead=0`），`held_mu = 0` | **PASS** |
| 3. 安全工具调用与双门出站拦截 | ① 会话 `conv 8` 调用 `memory_save` 弹出 Tier 1 确认卡，人工批准后落库合成 `L1` 笔记（同会话后续调用降为 `186 mu`、`241 mu`）；② 会话 `conv 29` 经 Pi `tool_search` 延迟发现并调用 `workspace_list_files` 读出合成 `sample.txt` 记入 `conversation_sources`，回传 DeepSeek 前被宿主触发 `model_disclosure_denied` / `budget_denied`（`code: "disclosure_denied"`，`blockedSource: workspace_read:workspace:sample.txt`），零未授权字节外发 | **PASS** |
| 4. 运行中「停止」与「插话纠偏」 | 会话 `conv 51` 长输出中途点击「停止」，流立即中止，请求 `mreq_6e06d303...` 因未收末帧 `usage` 保持 `HELD` 并经重启/超时按零信任规则转 `CHARGED_BOUND`；随后运行中发送「插话纠偏」，模型流畅转向并实结 `76 mu`，状态无错乱 | **PASS** |
| 5. 后台 Worker + 两阶段 Docker 沙箱 | 会话 `conv 77` 通过 `run_worker` 委派后台 Worker（`background_worker_bindings`: `task_id = 89`, `conv 77 -> conv 91`, `status = COMPLETED`, `reported = true`, `watchdogTerminated = false`）；Worker 通过 `tool_search` 调用 `worker_run_sandbox_job`（`sandbox_jobs`: `job_6425d6f7...`）：`acquisition` 阶段 `COMPLETED / CLEANED` 验签拉取公开提交 `package.json`（`771 B`，SHA-256 精确匹配），`execution` 阶段（`--network none`）`COMPLETED / CLEANED` 通过 **Host Oracle**（`ok: true`, `failedIds: []`, `exitCode: 0`, `stdoutBytes: 51`, `stdoutSha256` 精确一致），全流程约 `51.7 s` | **PASS** |
| 6. 并发不阻塞前台与 Docker 零残留 | 后台沙箱于 `21:30:08` 发起，仅 `2.8 s` 后（`21:30:11`）前台 `conv 77` 并发短问答流畅秒回并实结 `62 mu`；`21:31:00 -> 21:31:01` 沙箱完成并在 1 秒内回流前台汇报；结束后检查 `docker ps -a` / `network ls` / `volume ls`（`name=aegispi`）全部为 **`0` 残留** | **PASS** |

---

## 三、微美元账本 vs DeepSeek 官方账单对账

- **统计区间**：2026-11-30 `21:16:35 – 21:31:01 UTC+8`（峰时）
- **主联调调用总笔数**：**17 笔**（16 笔 `SETTLED` + 1 笔中途「停止」保守 `CHARGED_BOUND`）
- **16 笔正常实结汇总**：
  - 未命中输入（`input`）：`5,356` tokens
  - 前缀缓存命中（`cacheRead`）：`33,536` tokens（跨会话与后台 Worker 稳定命中 `1,920 – 3,584` tokens，整体缓存命中率 **86.2%**）
  - 输出（`output`）：`2,212` tokens
  - 宿主微美元实结合计：**`4,469 mu`（`$0.004469 USD`）**
- **对账结论**：所有者已对照 DeepSeek 官方控制台用量与扣费明细完成核验，**一致通过**。

---

## 四、`R-02` 前置硬核对（线上 `thinking` Wire 与 `usage` 口径）

使用 `@earendil-works/pi-ai@1.6.0` 原生 `deepseek-flash` 定义，先做全档位本地 dry-run 序列化检查，再对 `https://api.deepseek.com/chat/completions` 发起 2 笔最小真实探测（合计仅耗 `$0.000097`）：

1. **Wire 请求参数实测**：
   - `thinkingLevel = "off"`：`{"model":"deepseek-flash","max_tokens":32,"thinking":{"type":"disabled"},"stream":true,"stream_options":{"include_usage":true}}`（无 `reasoning_effort`）
   - `thinkingLevel = "low" | "high" | "max"`：`{"model":"deepseek-flash","max_tokens":64,"thinking":{"type":"enabled"},"reasoning_effort":"low"|"high"|"max","stream":true,"stream_options":{"include_usage":true}}`
   - 线上 `off` 与 `low` 均返回 `HTTP 200`。
2. **流式增量与原始 `usage` 实测**：
   - **探针 A（`off`，`max_tokens = 32`）**：`sawReasoningDelta = 0`、`sawContentDelta = 1`；原始 `usage`：`prompt_tokens = 15`、`completion_tokens = 1`、`total_tokens = 16`。
   - **探针 B（`low`，`max_tokens = 64`）**：`sawReasoningDelta = 64`（`pi-ai` 原生发出 64 个 `thinking_delta` 事件并组装 `{ type: "thinking" }` 块）、`finish_reason = "length"`；原始 `usage`：`prompt_tokens = 47`、`completion_tokens = 64`、`total_tokens = 111`、`completion_tokens_details.reasoning_tokens = 64`。
3. **预算上界守恒判定**：
   - 探针 B 在思考内容触顶截断时严格满足 `completion_tokens (64) <= max_tokens (64)`，线上确证 **`maxTokensIncludesReasoning === true`**；
   - `pi-ai@1.6.0` 归一化为 `usage.output = 64`、`usage.reasoning = 64`，[models.ts](../../../src/runtime/models.ts) 的 `computeActualMu` 仅按 `u.output` 结算，不重计也不漏计，与 [credentials.ts](../../../src/governance/credentials.ts) 契约一致。
4. **解锁结论**：**满足解锁 `R-02` 的全部前置条件。**

---

## 五、本轮发现的非阻塞优化点（已回填 Roadmap）

1. **日常启动与工作区易用性（记入 `R-01B`）**：当前仍需手传 CLI 参数与配置文件；应补默认 SSD 用户数据目录（如 `%LOCALAPPDATA%\AegisPi`）、一键本地启动脚本（内置端口冲突检测与首启自动管理固定本地口令），以及控制台界面直接「选择与显式授权工作区」的常用 Agent 形态交互。
2. **视图④送模授权按钮覆盖面（记入 `R-01B`）**：[MemoryView.tsx](../../../web/src/views/MemoryView.tsx) 当前仅对 `L0` 冻结快照渲染「授权发送给模型」按钮，需补齐 `L1/L2` 笔记及受管工作区文件的网页端一键送模授权入口。
3. **`R-02` 线缆校验补正（已同步至 `POST-STAGE3-ROADMAP.md`）**：实测确认 `pi-ai@1.6.0` 在非 `off` 档位会同时发送 `thinking: { type: "enabled" }` 与 `reasoning_effort`，`validateOutgoingWireRequestForContract` 需放行并精确校验 `reasoning_effort === expectedLevel`，并核验 `requiresReasoningContentOnAssistantMessages: true` 下的多轮工具调用历史保留。
