# TB-V3-0 Batch 1 验收记录

2026-12-05（香港时间），在 `v3` 基线 `d08ba0a` 的本地工作树上实施。记录使用合成凭据和测试夹具，省略了本机绝对路径、凭据、运行 ID 和临时文件位置。

## 工作项 1 · 依赖、SDK 和层边界

- `chord` 与 `pi-telemetry` 显式锁定为 `1.6.0`。使用 npm `10.9.9` 执行 `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`，退出码 `0`。锁文件只新增两条根依赖声明，既有包记录的版本、来源和 SRI 保持一致。
- 根清单 SHA-256 为 `f867ec073bb15f9ee3d57612b8461e18f08f98d9b1b92cdaff9a2d75372ecbc8`，根锁文件 SHA-256 为 `ff30c890504dc06c90bfd6e9f84745477b64e75d9c92d37a1756fba39d130f8a`。两者与 [依赖完整性清单](../../v2/dependency-integrity.json) 和 Stage 3 门禁一致。
- `node tests/stage3/run-all.ts --check-foundation` 退出码 `0`，`violations: []`，`lockIntegrity: true`。临时在 L1 加入 `pi-telemetry` 类型导入后，同一命令退出码 `1` 并报告该导入，随后删除夹具。独立的 React 前端保留四个原有 Elanor 样式与组件依赖。
- `git diff --quiet` 对审批与效果模块检查了历史冻结基线到 HEAD，以及 HEAD 到工作树，两次退出码均为 `0`。Week 1 / Week 2 的跨平台适配保留既有安全和恢复断言。

## 工作项 2 · 凭据和本地启停

Linux 可用 `bash scripts/manage-local.sh start` 启动实例，另外支持 `stop`、`status` 和 `restart`。脚本沿用进程环境，并在存在 `.env` 时交给 Node 加载。可设置 `AEGISPI_DATA_DIR`、`AEGISPI_PORT`、`AEGISPI_CONSOLE_TOKEN` 与 `AEGISPI_MASTER_KEY`。未显式指定主密钥时，凭据后端使用 XDG 配置目录下的私有主密钥文件。

### Windows 本机

环境为 Windows 11 Pro x64 `10.0.26300`，Node `v22.23.5`，内置 SQLite `3.54.1`，npm `10.9.9`。使用项目指定的本地 Node，将同目录的 npm 和 npx 放在 PATH 首位。

| 实际命令 | 退出码 | 脱敏证据 |
| --- | --- | --- |
| `npm run typecheck` | 0 | 根目录 `tsc --noEmit` 通过 |
| `npx --prefix web tsc -p web/tsconfig.json --noEmit` | 0 | Web 类型检查通过 |
| `npm run build --prefix web` | 0 | Vite 转换 4,998 个模块并生成生产构建。有 500 kB 分块大小提示 |
| `npm run test:sdk-compat` | 0 | S1–S5、phase span 身份、signal memo、fork 会话隔离、流式 wire 与用量，共 9 项通过 |
| `node tests/v3/run-cross-platform-credentials.ts` | 0 | DPAPI CurrentUser 保存、读取、销毁通过，落盘文件无测试明文 |
| `node tests/week1/run-all.ts`（首次） | 1 | S1–S5、W1-A、W1-B 通过。Matrix 23/25，两次宿主启动超时 |
| `node tests/week1/run-all.ts`（串行复跑） | 0 | S1–S5、W1-A、W1-B 通过，Matrix 25/25 |
| `node tests/week2/run-all.ts`（首次） | 1 | 类型、层边界、V02、S6（泄漏命中 0）、浏览器 E2E 通过。V04/V05 宿主启动超时，V03 屏障等待超时 |
| `node tests/week2/run-all.ts`（串行复跑） | 0 | 类型与层边界、V04/V05、V02 本地合成连接器、V03 Docker 与崩溃恢复、S6（泄漏命中 0）、V01/V05/V06 浏览器 E2E 全部通过 |

### Linux 本机复核（WSL Ubuntu 24.04）

环境为 Linux x64，Node `v22.23.5`，内置 SQLite `3.54.1`，npm `10.9.9`。两个 npm 安装在独立 Linux 工作目录中执行。

| 实际命令 | 退出码 | 脱敏证据 |
| --- | --- | --- |
| `npm ci --no-audit --no-fund` | 0 | 按根锁安装 |
| `npm ci --prefix web --no-audit --no-fund` | 0 | 按 Web 锁安装 |
| `npm run typecheck` | 0 | 根目录 `tsc --noEmit` 通过 |
| `node tests/v3/run-cross-platform-credentials.ts` | 0 | AES-256-GCM 往返、错密钥和篡改拒绝、权限与 `.env` 通过 |
| `node tests/v3/run-posix-management.ts` | 0 | Socket 权限 `0600`、错令牌拒绝、鉴权停机、SIGTERM、SIGINT、双库 WAL 检查点通过 |
| `node tests/stage3/run-all.ts --check-foundation` | 0 | 层边界零违规，哈希校验通过 |
| `bash -n scripts/manage-local.sh` | 0 | 脚本语法通过 |

Windows 与 WSL 的重任务并行时出现内存压力。Windows V03 首轮的实际 Docker 崩溃屏障在提交后约 41 秒写出，超过原有的 25 秒测试等待。Windows 夹具的等候上限调整为 90 秒，Linux 保留 25 秒，屏障必须到达后才能强杀与检查恢复。保留已经完成的 Linux 检查结果，停止隔离的测试 Docker 及尚在运行的 Linux 批量验收，Windows 核心回归改为串行，复跑启用 Node 本地临时编译缓存。WSL 的隔离 Docker 执行 `docker pull node:22.23.5-bookworm-slim` 时连接镜像仓库超时，退出码 `1`。Linux Web 构建、SDK 与完整历史回归以及两阶段 Docker 端到端结果留待 CI。

## 工作项 3 · GitHub Actions

[Linux CI](../../../.github/workflows/ci.yml) 定义了 `typecheck-build-sdk`、`linux-core-and-v3-gates` 和 `linux-docker-and-browser-e2e`，在 `ubuntu-latest` 上分别校验构建与 SDK、完整核心回归、原生 Docker 与 Headless Chromium。三个 Job 均校验锁定 Node、npm 与 SQLite 版本。工作流已作本地 YAML 解析检查，验证触发分支、三个 Ubuntu Job、Node 版本和合成主密钥长度。

GitHub Actions 三个 Job 的运行结果待推送后验收。这次交付保留在本地工作树中，等候签收。原始回归夹具和结果存于仓库目录之外。v1/v2 历史成绩和真实模型 Eval 不计入本次结果。
