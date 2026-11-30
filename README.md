# AegisPi

**面向单机自托管的零信任、可崩溃恢复常驻个人智能体（Self-Hosted Zero-Trust Durable Personal Agent）**

![Node](https://img.shields.io/badge/Node-22.23.5%20Native%20TS-339933)
![SQLite](https://img.shields.io/badge/SQLite-3.54.1%20Dual--DB-003B57)
![Pi SDK](https://img.shields.io/badge/Pi%20SDK-1.6.0%20Locked-1f2937)
![Status](https://img.shields.io/badge/v2%20Local%20%26%20Docker%20Gates-Stage%201--3%20PASS-0e7490)

AegisPi v2 以 `@earendil-works/pi-durable@1.6.0` 为持久对话与任务状态机内核，将全部安全边界收口在宿主机可控代码内。模型文本、工具结果、Signal 载荷与会话检查点均不授予权限；凭据只驻留宿主内存按需注入，外发受两次 CAS 不可变审批与唯一提交器约束，任意代码与外部归档在零凭据隔离容器内执行并由宿主 Oracle 独立裁决。

---

## 核心架构

```mermaid
flowchart LR
  Web["Web 四视图 (Vite + React + Tailwind)"] -->|会话命令 / 审批决定| Hono["Hono 网关 (src/web/)"]
  Hono --> Runtime["核心运行时防腐蚀层 (src/runtime/)"]
  Events["30s 例程 / Outbox / 后台 Worker / Dreaming"] --> Runtime
  Runtime -->|建单 / 校验快照 / 预留预算| Gov["宿主治理内核 (src/governance/)"]
  Runtime -->|effectId| Submitter["唯一宿主提交器"]
  Submitter -->|二次 CAS READY -> SUBMITTING| Gov
  Submitter -->|领取成功才外发| External["SMTP (TLS/CONNECT) / GitHub MCP"]
  Runtime -->|streamSimple / completeSimple| Models["宿主 Models 统一出口"]
  Models -->|整数 microUSD 预留 + 内存密钥| Gov
  Models -->|出站与披露均通过才发包| LLM["获准的模型服务"]
  Runtime -->|"commit(tx)"| PiDB[("pi-durable.sqlite (WAL + NORMAL)")]
  Gov -->|治理事务| GovDB[("aegis-gov.sqlite (WAL + FULL)")]
  Runtime --> Caps["能力与隔离层 (src/capabilities/)"]
  Caps --> Workspace["Path Jail 读写 + 逐作业无网容器 + V03 导入"]
  Caps --> Sandbox["受限 acquisition -> 无网 execution + Host Oracle"]
  Caps --> MemSkill["L0-L3 记忆 (FTS5 + Dreaming) / 三级 Skills / Shadow Fork"]
```

### 架构铁律

- **四层单向依赖与单点防腐蚀层**：严格执行 `src/web/ (L4)` -> `src/runtime/ (L3)` -> `src/capabilities/ (L2)` -> `src/governance/ (L1)`。全仓业务代码仅允许 `src/runtime/` 导入 `@earendil-works/pi-*`，由自动化守卫持续校验。
- **双库分权与配对恢复**：Pi 独占 `pi-durable.sqlite`（`WAL + NORMAL`），宿主独占 `aegis-gov.sqlite`（`WAL + FULL + foreign_keys=ON`）。启动期持独占锁执行双向对账，支持双库配对备份与防篡改恢复校验，轨迹回退或替换强制轮换 `runtime_epoch`。
- **零接触凭据与出站披露控制**：密钥仅存于本机 `.env` 或受控凭据存储，运行时在宿主内存按目的端注入，严禁进入双库、WAL、日志、SSE、URL、容器环境或检查点。真实资料送模前须同时通过预算门禁与来源/目的端披露授权。

---

## 核心能力一览

| 模块 | 实现要点 |
| --- | --- |
| **分级审批与唯一提交器** | Tier 0 正向白名单、Tier 1 作用域/期限/可撤销规则、Tier 2 逐次确认。RFC 8785 规范化哈希绑定不可变草稿 `revision + actionHash + nonce`，批准 CAS 与提交器领取 CAS 分离；发送结果不明记 `UNKNOWN`（界面显示“结果待核对”）并禁止自动重发。 |
| **整数微美元预算账本** | `prod`、`shadow`、`summary` 独立预算池；任务级与日级账户同事务原子冻结，覆盖 `router`、`worker`、`compaction`、`summary`。关闭 provider 内部重试（`maxRetries: 0`），断流缺失用量按 `CHARGED_BOUND` 保守收口。 |
| **多步对话与后台 Worker** | 基于 `pi-durable` 原生状态机支持流式增量、前台「停止（`abort`）」、「插话纠偏（`steer`）」、「失败续跑（`continue`）」与延迟工具发现（`tool_search` 只增不删）；后台重活走 `{ background: true }` 锚点任务与 `SubmissionSettled`，不阻塞前台且跨强杀幂等回流。 |
| **容器沙箱与受管工作区** | 权威 `data/workspace/` 由宿主 Path Jail 独占读写，按组件拒绝穿越、symlink、junction、hardlink 与 ADS；脚本在逐作业一次性零凭据 `--network none` 容器内运行并经 V03 冲突保护导回；外部归档经受限 `acquisition` -> 无网 `execution` + Host Oracle 裁决，结束强制零残留回收。 |
| **影子回放与技能演进** | 基于 `conv.fork()` 在创建提交原子写入 `ShadowMetaDoc`，启动期经公开 storage 双向对账，三层失败关闭拦截保证生产副作用为 `0`。支持结构化脱敏失败候选提取（C1）、录制件影子回放（C2）与单事务人工晋升/防复活回滚（C3）。 |
| **记忆、例程与守卫** | L0 冻结快照 + L1/L2 FTS5 多跳召回 + 13 类注入扫描 + 墓碑遗忘 + `MEMORY.md` 导出 + 夜间纯确定性 L3 Dreaming 建议审阅；独立于 Hono 的 30 秒幂等例程轮询器；后台 Worker 确定性 `afterTools` Watchdog 防死循环。 |
| **Web 四视图控制台** | 独立 `web/`（Vite 6 + React 19 + Tailwind 3.4）提供 ① 对话与轨迹、② MCP / Skills / 例程与影子回放、③ 审批 / 规则与待办、④ 记忆 / Dreaming 与预算账本，适配桌面（`1280x800`）与窄屏（`390x844`），支持口令轮换批量撤会话与可选 `__Host-` 手机 HTTPS 档。 |

---

## 验收状态与实测记录

本项目严格分列 v1 历史基线、v2 本地替身与本机 Docker 实测，以及待独立授权的真实外部服务联调，绝不混写。

| 阶段 / 类别 | 状态 | 实测摘要与证据入口 |
| --- | --- | --- |
| **v2 阶段一（第 1–2 周）** | 已签收（本地替身 + Docker + Edge） | 候选 `8b3aad9`：S1–S5、W1-A (9/9)、W1-B (`UNKNOWN`)、25/25 矩阵、S6 (0 泄漏)、V01–V06 全通过。[第 1 周报告](docs/v2/week1-audit/WEEK1-AUDIT-REPORT.md) · [第 2 周验收](docs/v2/week2-audit/WEEK2-ACCEPTANCE-REPORT.md) |
| **v2 阶段二（第 3–4 周）与 UX-Next** | 已签收（本地替身 + Edge 双视口） | 候选 `a10500d` + `dd62e1e` / `9515438`：五类 P0 闭环、C4 MCP Pin、TLS/CONNECT SMTP、四视图桌面与窄屏、业务选择卡、例程草稿、个人待办、人设与操作记录抽屉全通过。[阶段二审计](docs/v2/stage2-audit/STAGE2-AUDIT-REPORT.md) · [UX-Next 交接](docs/v2/ux-next-audit/IMPLEMENTATION-HANDOFF.md) |
| **v2 阶段三（第 5–6 周收官）** | 已签收（本地替身 + 本机 Docker + Edge） | 候选 `72a9142`：静态门 8/8、阶段三套件 8/8、十分钟实机 Edge 演示（`84.9 s`）、历史回归 8/8（week1 / week2 / stage2 / 5 个 ux-next）全部退出码 `0`；两份锁文件零变更、冻结路径零改动、五类红线通过。[阶段三总清单](docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [任务书 3](docs/v2/TASKBOOK-3-STAGE3.md) |
| **真实外部服务联调** | 暂缓（待独立授权） | 真实 DeepSeek 流式与账本核对、真实 Gmail 只读与单封发信、真实 `github-mcp-server.exe` 读写与可选实体手机 HTTPS，均保持默认关闭，留待后续逐项显式授权后按 [任务书第十节](docs/v2/TASKBOOK-3-STAGE3.md#十合并后真实服务联调与总签收独立执行) 实测。 |
| **v1 历史零信任基线** | 已封存（独立历史档案） | Tag [`v1-zero-trust-baseline`](https://github.com/NorthAdb/AegisPi/tree/v1-zero-trust-baseline)（`3a88b68`）：自动化 `327/327 PASS`、selfuse `31/31 PASS`（历史档案，不计入 v2 统计）。[迁移说明](docs/V1-CLOSURE-AND-V2-MIGRATION.md) |

---

## 环境要求与快速复跑

### 锁定工具链

- **操作系统**：Windows x64
- **Node.js / SQLite**：`Node v22.23.5`（内置 SQLite `3.54.1`）与 `npm 10.9.9`
- **容器与浏览器**（完整验收需要）：Docker Desktop（实测 `29.9.2`）与 Microsoft Edge（Headless CDP）
- **Pi 核心包**：`@earendil-works/pi-durable@1.6.0`、`@earendil-works/pi-mcp@1.6.0`、`@earendil-works/pi-ai@1.6.0`（exact 锁定，无 `^`/`~`）

### 安装与一键全量验收（PowerShell）

以下命令全部使用本机替身、合成凭据与独立临时目录，不产生真实模型计费或外部账号写入：

```powershell
$node = 'D:\AegisPi\tools\node-v22.23.5\node.exe'
$npm  = 'D:\AegisPi\tools\node-v22.23.5\npm.cmd'
$env:PATH = 'D:\AegisPi\tools\node-v22.23.5;' + $env:PATH

# 1. 离线/锁定安装依赖并构建独立前端
& $npm ci
& $npm --prefix web ci
& $npm --prefix web run build

# 2. 运行阶段三统一总验收（静态门 + 8 个阶段三套件 + 十分钟演示 + 全部历史回归）
& $node tests/stage3/run-all.ts --evidence-dir (Join-Path $env:TEMP 'aegispi-stage3-verify')
```

### 启动本地控制台与配对备份

```powershell
# 启动阶段三本地控制台（默认绑定 127.0.0.1:4310，真实外发默认关闭）
$env:AEGISPI_CONSOLE_TOKEN = '<your-local-console-token>'
& $node src/index.ts --stage 3 --data-dir C:\AegisPiData

# 停机后执行双库配对备份与恢复前完整性校验
& $node src/index.ts --data-dir C:\AegisPiData --paired-backup C:\AegisPiBackup\snap-01
& $node src/index.ts --verify-paired-backup C:\AegisPiBackup\snap-01
```

### Windows 自用部署运行环境备注

1. **Docker 沙箱数据目录盘符**：实测表明在 Windows Docker Desktop（WSL2）环境下，当运行 `--data-dir` 位于 `D:` 盘仓库根目录时，Docker 挂载与快照跟随偶发不稳；迁至系统盘（`C:`）后连续 20 次稳定通过（见 [阶段三验收总清单第六节](docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md#六复跑记录按规保留) 与 [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)）。日常自用若开启 Docker 沙箱，建议将数据目录放在系统盘（例如 `C:\AegisPiData`）。
2. **两阶段 Docker 沙箱耗时**：Windows Docker Desktop 上单次完整 `acquisition -> execution` 两阶段作业含全量资源清理的暖启动实测中位数约 `49.2 s`，属于本机多容器隔离的固有开销，由后台 Worker 异步执行且不阻塞前台对话（前台首 token p95 保持约 `188 ms`）。
3. **单用户信任边界**：本机自托管部署默认宿主同用户的其他程序受信；若需对抗同机其他进程，应迁移至独立低权限 Windows 服务账户与专用 NTFS ACL（详见 [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)）。

---

## 仓库目录结构

```text
aegis-pi/ (branch: v2)
├── src/
│   ├── index.ts                # 单进程宿主入口（--stage 1|2|3、配对备份校验、优雅关闭）
│   ├── governance/             # L1 零信任内核：双库迁移、两次 CAS、效应、预算池、凭据、策略、恢复
│   ├── capabilities/           # L2 能力层：Path Jail 读写、Docker 沙箱与 Oracle、邮件、记忆/Dreaming、Skills、例程
│   ├── runtime/                # L3 防腐蚀层（全仓唯一 import @earendil-works/pi-*）：Harness、Models、MCP、后台 Worker、影子、Watchdog
│   └── web/                    # L4 网关：Hono 路由、Cookie/Origin/HTTPS 鉴权、SSE 实时投影、静态资源托管
├── web/                        # 独立前端工程（Vite 6 + React 19 + Tailwind 3.4 四视图）
├── docker/                     # acquisition（受限获取）与 execution（无网执行）不可变镜像定义
├── tests/                      # 独立假服务与 week1 / week2 / stage2 / ux-next / stage3 验收套件
├── docs/                       # ADR 决议、任务书 3、各阶段审计报告与脱敏证据 JSON
├── AGENTS.md                   # 工程红线与分层约束
└── package.json / package-lock.json
```

---

## 文档导航

- [文档总索引](docs/README.md)：全部 ADR、任务书与各阶段审计报告入口。
- [工程约束 (AGENTS.md)](AGENTS.md)：锁定工具链、分层纪律、双库分权与阶段边界。
- [ADR-0002](docs/adr/0002-v2-pi-durable-migration.md) · [ADR-0003](docs/adr/0003-week1-budget-attribution-and-paired-recovery.md) · [ADR-0004](docs/adr/0004-stage3-workspace-and-boundaries.md)：v2 核心架构与边界决议。
- [阶段三任务书](docs/v2/TASKBOOK-3-STAGE3.md) · [阶段三统一验收总清单](docs/v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md)：v2 收官交付与完整证据矩阵。
- [v1 封存与迁移说明](docs/V1-CLOSURE-AND-V2-MIGRATION.md)：v1 基线归档（`v1-zero-trust-baseline`）与资产复用台账。
