# AegisPi 工程约束

先核对用户当前指令、分支、工作区和暂存区。v5.1 接续先核对[交付审查](docs/v5.1/RESULTS.md#delivery)，按[原任务书首节](docs/v5.1/archive/V5.1-IMPLEMENTATION.md#s0)查对应的验收编号、ADR 和专项。无需顺读所有历史文档。范围讨论、原型和旧验收不能代替开发授权、实现或本轮证据。

**适用版本。** v5 使用单一装配、新目录初始化和同构建配对恢复，见[安装指南](docs/v5/INSTALLATION.md)、[0032](docs/adr/0032-v5-product-retirement.md)与[0033](docs/adr/0033-v5-fresh-install.md)。快照还原仅供离线核对。旧输入明确拒绝，不自动增权、迁入或改写旧数据。接替旧能力时先保留仍有效的保护与独立断言，未经对应批次验证不得放宽。v4 的升级、双档和旧合同仅适用于其历史基线，维护查[v4 入口](docs/v4/README.md)。

**可信前台。** 按 [0035](docs/adr/0035-trusted-local-execution.md) 和[适用的 v5.1 增量](docs/adr/README.md#v51)核对范围。复用 Pi 与 M2 监督。账户委托默认关闭，项目资料和一般命令诊断分别授权。工作目录与进程回收不构成账户隔离。冻结路径仅依已采纳 ADR 的明示范围与当次授权变更。审批、外部效果和其他冻结约束继续有效。

## 1. 开发环境

- Windows 与 Linux（含 GitHub Actions `ubuntu-latest`）双端运行与验收。锁定 Node `22.23.5`、内置 SQLite `3.54.1`、npm `10.9.9`。Windows 本机有 `D:\AegisPi\tools\node-v22.23.5\node.exe` 时优先显式调用，Linux 与 CI 使用同版本 `node`。
- 直接依赖用精确版本，禁止 `^` 与 `~`。按 [ADR-0027](docs/adr/0027-pi-sdk-and-execution-environment.md) 将 `@earendil-works/pi-*` 和 `@earendil-works/chord` 同步锁定 `1.12.0`，不跟随实验性小版本自动升级，不引入应用 SDK。提交真实 `package-lock.json` 和依赖完整性记录。
- 后端使用 Node 22 原生可擦除 TypeScript。相对导入带 `.ts` 扩展名，开启 `allowImportingTsExtensions`、`verbatimModuleSyntax`、`erasableSyntaxOnly`，以 `tsc --noEmit` 校验。

## 2. 代码与模型边界

- 单向依赖为 `src/web/`（L4）→ `src/runtime/`（L3）→ `src/capabilities/`（L2）→ `src/governance/`（L1）。`src/cli/` 作为外层入口，不能直连能力层，内层不能反向导入 CLI。
- 业务源码仅 `src/runtime/` 可导入 `@earendil-works/*`。运行期编排经 `src/runtime/pi-sdk/` 薄适配器与独立模块接入，不向 `harness.ts` 或 `aegis-policy.ts` 继续堆业务逻辑。模型请求遵循 [ADR-0020](docs/adr/0020-model-egress.md)，新增 SDK 方法不自动开放。

## 3. 数据归属与恢复

- Pi 独占执行轨迹库 `pi-durable.sqlite`（WAL + NORMAL）。禁止在 `src/runtime/` 之外直接读写其私有表或文件头。宿主独占 `aegis-gov.sqlite`（WAL + FULL + foreign_keys=ON）。
- 长期业务资产全部由宿主 Markdown 和治理库保存，包括 Obsidian 的 `raw/`、`wiki/`、`briefings/`、`_conflicts/` 和 `cognitive_items`、`wiki_proposals`、`radar_sources`、`cognitive_briefings`。禁止写进 Pi 私有文档，保证执行引擎可替换。
- v5 依照[同构建配对备份与恢复](docs/v5/INSTALLATION.md#普通重启和恢复)，v4 维护查[原恢复手册](docs/v4/OPERATIONS.md#backup)。隔离演练不得使用正式目录。旧版禁止直接打开升级后的执行库，未核实的外部副作用不得自动重发。

## 4. 权限、凭据与外部写入

- v4 历史合同支持 `trustProfile: "standard" | "strict"`。标准档在 `<Vault>/AegisWiki/` 内允许免弹窗热加载、免 Docker 原子写。并发冲突按 V03 保留 `_conflicts/` 副本。改写正式 `wiki/` 概念页须经非破坏性 Diff 审阅。
- v4 标准档支持 Pi SDK 官方 API Key 模型目录和受宿主 DNS Pin、SSRF 防护的自定义 OpenAI 兼容端点。保存后即时热切换，环回需显式勾选。严格档完整兼容 v2 已核验模型合同和全部历史安全回归。
- 各版本始终保持 Path Jail、防 SSRF、13 类提示词注入扫描、微美元三池预算硬顶、Watchdog 熔断与 `raw/` 硬只读。分开核验本地读取、索引和模型披露，执行 [ADR-0011](docs/adr/0011-v4-vault-disclosure.md)。不可逆外部写入走两次 CAS，以 `UNKNOWN` 防重发。
- 密钥明文仅驻留宿主内存，通过 Windows DPAPI、Linux `AES-256-GCM 0600` 或 `.env` 注入。严禁进入双库、WAL、日志、prompt、SSE、URL 或检查点配置。

## 5. 测试与证据

- v5.1 按[当前阶段的执行索引](docs/v5.1/archive/V5.1-ACCEPTANCE.md#execution)选用例，按[测试指南](tests/README.md)执行。提交前核对[通用门禁](docs/v4/DEVELOPMENT.md#gates)。重负载串行，检查可用内存，只回收本轮能确认归属的 Docker 资源。
- 仓库公开。人工标注、Bad Case 私有样本、真实账号数据与 `.env` 只留本地，入库仅用合成或脱敏夹具。真实模型及外部调用按授权范围执行。
- 每项验收附提交、实际命令、退出码、环境版本和脱敏证据，列明未验证项。分开记录首次失败与重试、本机与 CI、合成与真实模型。v1（327/327）、v2（Stage 1–3 + R-14）、v3 与 v3.1 的历史成绩分列，不计入当前验收。

## 6. 变更前的决策

架构、依赖和安全边界变化先讨论并形成[架构决策记录](docs/README.md#架构决策)。修改锁文件、解冻旧路径或调整安全边界须先经 ADR 裁决，并刷新 `tests/suites/regression.ts` 与完整性清单。持续验证安全边界、[Docker 生命周期](docs/adr/0009-week2-docker-test-lifecycle.md)和崩溃恢复。历史决议中的单次授权不自动延续。推送、合并、发布与部署按当次授权执行。
