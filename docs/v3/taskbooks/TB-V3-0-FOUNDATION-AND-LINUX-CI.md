# TB-V3-0 · 防腐蚀加固与 Linux CI 底座任务书

> **阶段定位**：AegisPi v3 第 0 阶段（一切新功能落地前的地基加固）。
> **权威依据**：[ADR-0008](../../adr/0008-v3-runtime-boundary-and-cross-platform-governance.md)、[v3 全局架构总蓝图](../AEGISPI-V3-MASTER-BLUEPRINT.md)、[AGENTS.md](../../../AGENTS.md)。
> **批次划分**：共 **3 个批次（`B0.1`、`B0.2`、`B0.3`）**，每批次独立提交、独立验证。

---

## 批次 B0.1 · 依赖显式锁定、`src/runtime/pi-sdk/` 薄适配层与 SDK 金丝雀探针

### 目标与范围
1. **显式锁定传递依赖并刷新完整性清单（按 ADR-0008）**：
   - 在根目录 `package.json` 的 `dependencies` 中显式锁定 `"@earendil-works/chord": "1.6.0"` 与 `"@earendil-works/pi-telemetry": "1.6.0"`（无 `^`/`~`）。
   - 使用锁定工具链（Node `22.23.5` / npm `10.9.9`）更新 `package-lock.json` 与 `docs/v2/dependency-integrity.json`。
   - 更新 `tests/stage3/run-all.ts` 中的 `EXPECTED_ROOT_LOCK_SHA256`、`EXPECTED_ROOT_MANIFEST_SHA256`，并修复 `tests/stage3/run-all.ts` 第 164 行 `npmCli` 在 Linux 下的路径探测（Windows 为 `<nodeDir>/node_modules/npm/bin/npm-cli.js`，Linux 为 `<nodeDir>/../lib/node_modules/npm/bin/npm-cli.js` 或回退查找 `npm`）。
   - 强化 `tests/stage3/run-all.ts` 的 `checkLayerBoundary()`：将正则从 `@earendil-works/pi-` 扩展为 `@earendil-works/`，拦截 `src/runtime/` 之外对 `chord`、`pi-telemetry` 及所有 Pi 包的导入。
2. **建立 `src/runtime/pi-sdk/` 薄防腐蚀边界**：
   - 新建 `src/runtime/pi-sdk/index.ts`（统一对外导出稳定宿主适配接口，供后续 `cognitive-pipeline.ts` 等 v3 模块调用，包括离线摘要/结构化调用包装、持久作业启动/恢复包装与轨迹只读检查包装）。
   - 新建 `src/runtime/pi-sdk/stream-pipeline.ts`：将 `src/runtime/models.ts`（约 L1173–1222）与 `src/runtime/model-stream-secrets.ts`（约 L55–91）两处对 `stream.push`/`stream.end` 的重复 monkey-patch 收敛为单层、可组合的流拦截管道封装，保持全部流式脱敏、计费与错误语义不变。
   - 新建 `src/runtime/pi-sdk/trace-boundary.ts`：收口对 `pi-durable.sqlite` 私有表与文件头的只读检查；将 `src/cli/trace.ts` 的裸 SQL 读与 `src/governance/recovery.ts` 的文件头字节检查通过注入回调或 `src/runtime/pi-sdk/` 适配函数隔离（注意保持 L1 `src/governance/` 严禁向上 import `src/runtime/` 的单向依赖，沿用 `src/index.ts` 注入 `inspectPairedBackupTraceIdentity` 的回调模式）。
3. **新增 `test:sdk-compat` 一键兼容脚本与 4 项金丝雀探针**：
   - 新建 `tests/v3/run-sdk-compat.ts` 并在 `package.json` 增加 `"test:sdk-compat": "node tests/v3/run-sdk-compat.ts"`。
   - 串联现有 `tests/week1/run-sdk-contracts.ts`（S1–S5），并新增 4 项显式金丝雀断言：
     1. `"pi.durable.phase"` Telemetry Span 名称与 WeakMap 引用身份映射；
     2. `task.memos["pi.signal.${name}/${key}"]` 返回 `{ value }` 结构契约；
     3. `ProviderDoc.sessionId` 与 `conv.fork()` 独立会话隔离；
     4. `@earendil-works/pi-ai` 请求/响应 wire 字段契约（确保预算与流式解析未漂移）。

### 禁止事项
- 严禁修改 `src/governance/approvals.ts` 与 `src/governance/effects.ts`。
- 严禁往 `src/runtime/harness.ts` 或 `src/runtime/extensions/aegis-policy.ts` 追加新业务逻辑。
- 严禁升级 `@earendil-works/pi-*` 版本或引入 `^`/`~`。

### 验收命令与通过标准
```bash
npm run typecheck
npm run test:sdk-compat
node tests/week1/run-all.ts
```
- 全部退出码为 `0`；
- `tests/v3/run-sdk-compat.ts` 输出包含 S1–S5 与 4 项金丝雀探针全部 `PASS` 的 JSON 摘要；
- `checkLayerBoundary()` 检出 `0` 违规。

---

## 批次 B0.2 · 跨平台凭据保管、Linux 进程管理与测试跨平台辅助

### 目标与范围
1. **跨平台凭据保管后端（`src/governance/operator-credentials.ts`）**：
   - 抽象 `CredentialVaultBackend` 接口（`save(secret): ref`、`resolve(ref): secret`、`discard(ref): void`）。
   - **Windows 后端**：100% 保留既有 DPAPI `CurrentUser` 实现（`*.dpapi`），行为零变更。
   - **Linux / POSIX 后端**：使用 Node 内置 `node:crypto` 的 `AES-256-GCM`（12 字节随机 IV + 16 字节 AuthTag，落盘为 `<ref>.enc`，文件权限 `0o600`，目录权限 `0o700`）。主密钥获取优先级：
     1. 环境变量 `AEGISPI_MASTER_KEY`（32 字节 hex 或 base64，推荐用于 CI / systemd）；
     2. `$XDG_CONFIG_HOME/aegis-pi/master.key`（未设 `XDG_CONFIG_HOME` 时为 `~/.config/aegis-pi/master.key`，不存在则原子创建 `0o600` 随机 32 字节密钥；若检测到权限过宽非 `0o600` 则 fail-closed 拒读）。
   - 保持明文 `Buffer.fill(0)` 擦除与原子写（`atomicOperatorWrite`），且支持旧的 `.env` 内存注入模式无感运行。
   - 移除 `src/capabilities/web/search.ts`（约 L69）与 `src/runtime/operator-connections.ts`（约 L47、L59）中针对 `process.platform !== "win32"` 的硬编码禁用分支，改为检测跨平台凭据后端可用性。
2. **Linux 守护启停与脚本（`src/index.ts` + `scripts/`）**：
   - Windows 继续保留 `--windows-management-id` 命名管道与 `scripts/manage-local.ps1`。
   - `src/index.ts` 在非 Windows 平台新增：
     - 跨平台端口占用前置检测（避免依赖 `netstat.exe`）；
     - 可选 `--unix-management-socket <path>`（权限严格 `0o600`，校验 consoleToken 后优雅关闭）以及 `SIGTERM`/`SIGINT` 优雅停机处理器（关闭 HTTP、停调度、执行双 SQLite WAL checkpoint 后退出）。
   - 新增 `scripts/manage-local.sh`（POSIX/bash，支持 `start`/`stop`/`status`/`restart`，对齐 `manage-local.ps1` 核心体验）与可选文档化示例 `scripts/aegis-pi.service.example`（`systemd --user` 模板）。
3. **测试套件跨平台化（`tests/fakes/platform-helpers.ts`）**：
   - 新建 `tests/fakes/platform-helpers.ts`，统一导出：
     - `killProcessForce(pid: number)`：Windows 用 `Stop-Process -Id <pid> -Force`（或 `taskkill /PID /F`），Linux/POSIX 用 `process.kill(pid, "SIGKILL")`；
     - `findHeadlessBrowser()`：Windows 探测 Edge/Chrome，Linux 探测 `chromium`/`chromium-browser`/`google-chrome` 及 `AEGISPI_BROWSER_EXE` 环境变量；
     - `resolveNpmCli(nodeExe: string)`：兼容 Windows 与 Linux Node 安装目录布局。
   - 扫描 `tests/` 下全部直接调用 `powershell`/`Stop-Process`/`msedge` 的测试文件（含 `tests/stage2/`、`tests/stage3/` 与按 ADR-0008 最小授权修改的 `tests/week1/`、`tests/week2/`），统一替换为 `platform-helpers.ts`，**严禁改动任何业务或安全断言**。
   - 同步更新 `tests/stage3/run-all.ts` 中的 `FROZEN_PATHS`（仅从冻结列表中移除因跨平台适配获 ADR-0008 授权调整的 `tests/week1`、`tests/week2`，继续保留 `src/governance/approvals.ts` 与 `src/governance/effects.ts` 冻结）。

### 新增测试
- `tests/v3/run-cross-platform-credentials.ts`：验证凭据保存/读取/销毁闭环、密文落盘不含明文、篡改密文或换错 `AEGISPI_MASTER_KEY` 必 fail-closed、Linux 下校验文件 `0o600` 权限与拒绝 `0o644` 宽松密钥文件。

### 验收命令与通过标准
```bash
npm run typecheck
node tests/v3/run-cross-platform-credentials.ts
node tests/week1/run-all.ts
node tests/week2/run-all.ts
```
- 全部退出码为 `0`；
- 全仓 `tests/` 中不再存在裸硬编码 `Stop-Process` 或写死 `C:\Program Files (x86)\Microsoft\Edge` 且无 Linux 分支的阻断点。

---

## 批次 B0.3 · GitHub Actions Linux CI 流水线上线与阶段 0 签收

### 目标与范围
1. **新增 `.github/workflows/ci.yml`**（运行于 `ubuntu-latest`，触发条件：`push` 到 `v3`/`main` 与 `pull_request`）：
   - **Job 1：`typecheck-build-sdk`**
     - 精确安装 Node `22.23.5`（核验 `node -v` === `v22.23.5` 与内置 SQLite 版本）；
     - `npm ci` + `npm ci --prefix web`；
     - `npm run typecheck` + `npx --prefix web tsc -p web/tsconfig.json --noEmit` + `npm run build --prefix web`；
     - 静态层边界检查 + `npm run test:sdk-compat` + `node tests/v3/run-cross-platform-credentials.ts`。
   - **Job 2：`linux-core-and-v3-gates`**（依赖 Job 1）
     - 在 Ubuntu 原生执行 `node tests/week1/run-all.ts`、`node tests/week2/run-all.ts`（或拆分非浏览器部分，避免无浏览器失败）、`node tests/stage2/run-p0-core.ts` 及后续接入的 `tests/v3/*` 套件；
     - 明确注入测试用 `AEGISPI_MASTER_KEY`（合成 64 位 hex，绝非真实密钥）。
   - **Job 3：`linux-docker-and-browser-e2e`**（依赖 Job 1）
     - 利用 `ubuntu-latest` 原生 Docker 构建本地测试镜像并运行两阶段沙箱测试；
     - 使用 `ubuntu-latest` 预装/安装的 Headless Chromium 运行浏览器 E2E 回归（支持按需 `continue-on-error: false`，确保真绿）。
2. **完善 `package.json` 常用脚本**：
   - 增加 `test:v3:foundation` 脚本串联 `B0.1` + `B0.2` 全部测试。
3. **阶段 0 签收文档**：
   - 输出脱敏验收记录 `docs/v3/audit/TB-V3-0-ACCEPTANCE.md`（实际命令、退出码、Node/SQLite 版本、Windows 本机结果与 Linux CI 结果分列）。

### 验收标准
- Windows 本机运行 `npm run typecheck`、`npm run build --prefix web`、`npm run test:sdk-compat`、`node tests/v3/run-cross-platform-credentials.ts`、`node tests/week1/run-all.ts` 全绿；
- GitHub Actions `ci.yml` 语法规范无误，推送到 `origin/v3` 后 3 个 Job 在 `ubuntu-latest` 全绿（如遇单条历史用例在 Linux 下暴露细节差异，现场修复根因而非跳过断言）。
