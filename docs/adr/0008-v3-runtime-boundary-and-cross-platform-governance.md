# ADR-0008 · v3 运行时防腐蚀边界、宿主数据自持与跨平台治理

适用范围为 `v3` 分支全部阶段（`TB-V3-0` 至 `TB-V3-4`）。本决策继续锁定 Node `22.23.5`（内置 SQLite `3.54.1`）、npm `10.9.9` 与 `@earendil-works/pi-*@1.6.0` 家族包；治理库将在 `TB-V3-2` 从 `user_version = 18` 向前迁移至 `19`，并保留 `v2-zero-trust-runtime-baseline`（`6e5315c`）作为只读历史基线。

## 一、背景与裁决动因

1. **底座耦合与升级风险**：`@earendil-works/pi-durable@1.6.0` 仍处上游实验阶段，但已满足 v3 所需全部持久化原语，且既有 S1–S5 与 Stage 3 门禁全通。源码审计发现 6 处 P0 隐式耦合：未显式声明的传递依赖（`@earendil-works/chord/context`、`@earendil-works/pi-telemetry`）、`src/runtime/` 外直接读写 `pi-durable.sqlite`（`src/cli/trace.ts`、`src/governance/recovery.ts`）、未文档化的 `"pi.durable.phase"` WeakMap 计费绑定与 `pi.signal.*` memo 约定、双重 `stream.push`/`stream.end` monkey-patch，以及 `harness.ts`（4,122 行）与 `aegis-policy.ts`（1,870 行）单体膨胀。
2. **日常自用摩擦与非对称安全**：v2 全盘逐文件 SHA-256 披露校验、改工作区强制重启与强绑 Docker 写入导致个人知识整理场景出现严重审批疲劳，却并未减弱外部网页注入的真实风险。
3. **跨平台与自动化 CI 缺口**：`src/` 约 95% 已原生兼容 Linux，但凭据保管（`operator-credentials.ts` 仅支持 Windows DPAPI）、本地进程管理（`src/index.ts` 命名管道与 `manage-local.ps1`）及测试辅助（`Stop-Process -Force`、`msedge` 路径、`tests/stage3/run-all.ts` 的 `npmCli` 路径拼接）仍强依赖 Windows，且仓库尚无 GitHub Actions Linux CI。

## 二、核心架构裁决

### 1. 显式锁定依赖与静态门禁授权更新
- 保持 `@earendil-works/pi-{ai,codemode,durable,mcp}` 精确锁定 `1.6.0`，严禁使用 `^` / `~`，严禁盲追实验性小版本或引入 `@earendil-works/chord` 应用层。
- **授权在 `TB-V3-0` 显式声明** `@earendil-works/chord: "1.6.0"` 与 `@earendil-works/pi-telemetry: "1.6.0"` 至根 `package.json`，同步刷新 `package-lock.json`、`docs/v2/dependency-integrity.json` 以及 `tests/stage3/run-all.ts` 中的 `EXPECTED_ROOT_LOCK_SHA256` 与 `EXPECTED_ROOT_MANIFEST_SHA256`。
- **授权对 `tests/week1` 与 `tests/week2` 做最小跨平台测试辅助适配**（仅替换 Windows 专属进程强杀与浏览器探测为共享辅助 `tests/fakes/platform-helpers.ts`，**禁止修改任何安全/恢复语义断言**），同步在 `tests/stage3/run-all.ts` 中记录解冻范围并保留 `src/governance/approvals.ts` 与 `src/governance/effects.ts` 的冻结保护不变。

### 2. 单点 Pi SDK 防腐蚀边界（`src/runtime/pi-sdk/`）与金丝雀探针
- 新增 `src/runtime/pi-sdk/` 薄适配边界。v3 新增的运行时编排模块（如 `src/runtime/cognitive-pipeline.ts`）**严禁直接修改 `harness.ts` 或直接拼接 `"pi.durable.phase"`、`pi.signal.*`、`obs.value.docs["pi.live"]`**，统一通过 `src/runtime/pi-sdk/` 暴露的稳定宿主接口调用。
- 收敛 `src/runtime/models.ts` 与 `src/runtime/model-stream-secrets.ts` 的双重 `stream.push`/`stream.end` 覆写为 `src/runtime/pi-sdk/stream-pipeline.ts` 单层封装。
- 将 `src/cli/trace.ts` 与 `src/governance/recovery.ts` 对 `pi-durable.sqlite` 私有表或文件头的直接访问收口至 `src/runtime/pi-sdk/` 适配出口，强化静态层边界门禁（同时拦截 `src/runtime/` 外导入 `@earendil-works/chord` 与 `@earendil-works/pi-telemetry`）。
- 新增 `npm run test:sdk-compat`（`tests/v3/run-sdk-compat.ts`），集成 S1–S5 契约与 4 项内部假设金丝雀探针（`"pi.durable.phase"` WeakMap 身份、`pi.signal.*` memo 结构、`ProviderDoc.sessionId` fork、`pi-ai` wire 字段）。

### 3. 100% 宿主自持业务数据防火墙
- v3 全部长期业务资产——Obsidian 独立子目录 `<Vault>/AegisWiki/`（`raw/`、`wiki/`、`briefings/`、`_conflicts/`）与宿主治理库 `aegis-gov.sqlite` 新增业务表（`cognitive_items`、`wiki_proposals`、`radar_sources`、`cognitive_briefings`）——**100% 由宿主持有**，严禁写入 `pi-durable.sqlite` 私有文档。
- `pi-durable.sqlite` 定位为可随时清空重建的执行与轨迹状态机；业务状态以 `aegis-gov.sqlite` 与磁盘 Markdown 为唯一真源（SSOT）。

### 4. 非对称零信任双档治理（`trustProfile: "standard" | "strict"`）
- 在 `OperatorPreferences` 引入 `trustProfile: "standard" | "strict"`（现有未显式配置的旧配置在回归与 `strict` 场景保持兼容，`standard` 为 v3 个人认知工作台默认档）。
- **`strict` 档**：100% 保留 v2 逐文件 SHA-256 披露、Docker 托管写与全部既有安全不变式，保证历史 66 套回归套件持续绿灯。
- **`standard` 档**：
  - 允许配置 `<Vault>/AegisWiki/` 作为 `vaultRoot` 根级信任目录并支持**免重启热加载**，取消该目录内逐文件 SHA-256 重复送模弹窗；
  - 提供免 Docker 的快速原子 Markdown 写器（`wx` 临时文件 + `renameSync`），落盘 `wiki/` 前必检磁盘 `sha256 === baseContentSha256`，冲突时不静默覆写而是安全写入 `_conflicts/` 并标 `CONFLICT_SAVED`；
  - **永不退让的 L1 暗处护航**：Path Jail（禁 `..`/symlink/junction/hardlink/NTFS ADS）、`raw/` 硬只读（仅追加新归档、禁改历史原典）、防 SSRF、13 类提示词注入扫描（外部网页强制打 `untrusted_external_web_data` 标签）、三池微美元预算硬顶、Watchdog 熔断、零接触凭据与流式脱敏 7×24 常开；
  - 改写正式 `wiki/` 概念页仍走非破坏性 `wiki_proposals` Diff 审阅卡；不可逆外部写入（Gmail SMTP、GitHub Write、写类 MCP）默认折叠并在启用时继续执行 RFC 8785 不可变快照 + 两次 CAS + `UNKNOWN` 防重发。

### 5. 跨平台（Windows + Linux）与 GitHub Actions CI
- `src/governance/operator-credentials.ts` 抽象 `CredentialVaultBackend`：Windows 沿用 DPAPI `CurrentUser`（`*.dpapi`）；Linux/POSIX 采用 Node 原生 `crypto` `AES-256-GCM` 加密落盘（`*.enc`，文件与目录严格 `0600`/`0700`），主密钥优先读取环境变量 `AEGISPI_MASTER_KEY`，否则自动持久化至 `$XDG_CONFIG_HOME/aegis-pi/master.key`（`0600`），同时支持 CI/无头环境 `.env` 内存注入。移除非 Windows 下的 `windows_protection_unavailable` 硬阻断。
- `src/index.ts` 在 Linux/POSIX 下提供 `0600` Unix Domain Socket 优雅停机通道与 `SIGTERM`/`SIGINT` 安全落盘退出，并配套 `scripts/manage-local.sh`。
- 新增 `.github/workflows/ci.yml`（`ubuntu-latest`，锁定 Node `22.23.5`），分 3 个 Job 持续验证类型/构建/SDK 金丝雀、Linux 核心与 v3 安全/崩溃门禁，以及 Linux 原生 Docker 与 Headless Chromium 端到端回归。

## 三、验收约束

每项变更须同时满足：
1. `tsc --noEmit`（根目录与 `web/`）及 `web` 生产构建退出码为 `0`；
2. 静态层边界检查与 `npm run test:sdk-compat` 通过；
3. 历史 `strict` 安全/恢复回归套件在 Windows 与 Linux CI 均不退化；
4. 所有新增公开文档与测试夹具零真实密钥、零本机绝对路径、零个人隐私数据。

## 四、TB-V3-4 脚本登记

根清单仅新增 `eval:cognitive-bench:ci` 与 `eval:cognitive-bench:live`。根清单 SHA-256 同步至依赖完整性清单和 Stage 2、Stage 3 门禁。根锁文件 SHA-256 维持 `ff30c890504dc06c90bfd6e9f84745477b64e75d9c92d37a1756fba39d130f8a`，Web 清单与锁文件继续按原摘要校验。
