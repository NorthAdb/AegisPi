# AegisPi v3 · TB-V3-4 收官验收

工作树起点为 `v3` / `4c2844e`，验收日期为 2026-12-06（香港时间）。本表供独立监理复测与签收。评测样本与计量方法见 [三轴报告](../eval-reports/COGNITIVE-BENCH-REPORT.md)。

## 双端环境

| 环境 | Node | SQLite | npm | 集成验证 |
| --- | --- | --- | --- | --- |
| Windows 11 Pro x64（10.0.26300） | 22.23.5 | 3.54.1 | 10.9.9 | Docker Desktop 29.9.2、Microsoft Edge |
| Ubuntu 24.04 x64（WSL 2） | 22.23.5 | 3.54.1 | 10.9.9 | Docker Desktop WSL 集成、Chrome 158.0.8127.107 |
| GitHub Actions `ubuntu-latest` | 22.23.5 | 3.54.1 | 10.9.9 | 以工作流工具链门禁为准 |

## 逐条命令与退出码

`PENDING` 表示待完成或待审阅的门禁，`NOT_RUN` 表示该环境没有启动相应运行。Stage 3 总套件的 `--evidence-dir` 指向各自本机工作树外的私有证据目录。

| 命令 | Windows | WSL |
| --- | ---: | ---: |
| `npm run typecheck` | 0 | 0 |
| `npx --prefix web tsc -p web/tsconfig.json --noEmit` | 0 | 0 |
| `npm run build --prefix web` | 0 | 0 |
| `node tests/stage3/run-all.ts --check-foundation` | 0 | 0 |
| `npm run test:sdk-compat` | 0 | 0 |
| `npm run eval:cognitive-bench:ci` | 0 | 0 |
| `node tests/v3/run-cross-platform-credentials.ts` | 0 | 0 |
| `node tests/v3/run-posix-management.ts` | 0（平台跳过） | 0 |
| `node tests/v3/run-trust-profile-and-vault-writer.ts` | 0 | 0 |
| `node tests/v3/run-db-v19-migration.ts` | 0 | 0 |
| `node tests/v3/run-capture-batch.ts` | 0 | 0 |
| `node tests/v3/run-cognitive-pipeline.ts` | 0 | 0 |
| `node tests/v3/run-rss-and-briefing.ts` | 0 | 0 |
| `node tests/v3/run-radar-grok-sentinel.ts` | 0 | 0 |
| `node tests/v3/run-wiki-lint.ts` | 0 | 0 |
| `node tests/v3/run-inbox-e2e.ts` | 0 | 0 |
| `node tests/stage2/run-p0-core.ts` | 0（复跑） | 0 |
| `node tests/stage2/run-all.ts` | 0 | 0 |
| `node tests/stage3/run-stage3-foundation.ts` | 0（复跑） | 0（复跑） |
| `node tests/stage3/run-pwa-https.ts` | 0（复跑） | 0（复跑） |
| `node tests/stage3/run-r08d-workspace.ts` | 0（复跑） | 0（复跑） |
| `node tests/stage3/run-shadow-replay.ts` | 0（复跑） | 0（复跑） |
| `node tests/stage3/run-watchdog.ts` | 0（复跑） | 1（复跑，性能阈值） |
| `node tests/stage3/run-all.ts --evidence-dir <私有证据目录>` | 1（Week 2 V03） | 1（全量复跑） |
| `node tests/week2/run-all.ts --data-dir <私有数据目录> --evidence-dir <私有证据目录>` | 0（独立复跑） | 见 Stage 3 总入口 |
| `npm run eval:cognitive-bench:live` | 0（复跑） | 0，真模型 NOT_RUN（缺凭据） |

首次 Windows Stage 2 P0 在启动时因 Docker 沙箱清点保护退出 1。保持保护原样后复跑退出 0，Stage 2 总套件静态校验、P0 和浏览器端到端均通过。WSL 锁定安装使用 `npm ci --no-audit --no-fund` 和 `npm ci --prefix web --no-audit --no-fund`。

WSL 最初的 Stage 3 总入口因 Windows 镜像复制保留 CRLF，在静态空白检查退出 1。镜像换行为 LF 后，静态门禁通过。单独的 Stage 3 基础套件首轮在尚未主动过期前即触发 TTL 断言并退出 1。夹具现从写入时刻起算 60 秒 TTL，验证主动过期、隔离、墓碑和撤权后的既有拒绝路径。

Windows Stage 3 总入口通过 44/44 个阶段三子套件、十分钟演示及 7/8 个历史套件。Week 2 V03 在 25 秒内未观测到用于冻结任务快照的工作区写入，导致总入口退出 1。独立 Week 2 复跑保留原断言和时限，V03 与其余门禁全部通过并退出 0。

WSL 总入口记录的 PWA HTTPS 首次失败来自旧夹具的 Windows 平台限制。加入 Linux 平台后，原有 TLS、CSP、Cookie、离线缓存和浏览器断言在双端复跑均退出 0。R08D 工作区选择器首次使用了 Windows 盘符断言，改为验证实际根目录后双端复跑退出 0。R08C 运维用例在 WSL 走到 Windows PowerShell 依赖后退出 1，原用例在 Windows 已通过。Linux 的 Unix Socket 启停和加密凭据分别由 POSIX 管理和跨平台凭据套件验收。

影子回放夹具独立复跑曾等不到 `after_fork` 强杀屏障。将宿主启动与回放准备等待上限调到 45 秒后，双端复跑通过原检查点、隔离和零副作用断言。WSL 两阶段沙箱在 Docker 绑定挂载时退出 1，独立复跑重现。同一守护进程对 WSL ext4 与 Windows 盘挂载路径的只读绑定探针均返回退出码 125，报挂载源不存在。原生 Windows Docker 套件已通过。

Watchdog 独立复跑在双端到达强杀、等待用户与分类器探针的原检查点。WSL 随后在 30 对端到端请求的历史性能门禁测得 p95 增量 1,417.21 ms，超过 20 ms 阈值并退出 1。仅修正了夹具就绪、响应到达和合成决策过期计时。20 ms 阈值、分类器超时及行为断言持续生效。两端轴 C 的额外模型费用验证均通过。

### WSL 全量历史结果

规范化换行后的总入口通过 36/44 个阶段三子套件和 6/8 个历史套件。下表保留该次总入口的失败及对应复测。定向通过结果单独计量。

| 总入口失败项 | 观测与复测 |
| --- | --- |
| Watchdog | 首次未到达强杀屏障，夹具修正后到达性能门禁。WSL p95 增量 1,417.21 ms，原阈值为 20 ms。 |
| PWA HTTPS | 首次触发 Windows 平台断言，双端定向复测退出 0。 |
| R08C 运维 | 依赖 Windows PowerShell、DPAPI 和命名管道，WSL 退出 1。Windows 原套件退出 0。 |
| R08D 工作区 | 首次用 Windows 盘符断言验证 Linux 根目录，修正后双端定向复测退出 0。 |
| 两阶段沙箱、十分钟演示 | Docker `run` 失败，沙箱复跑与绑定挂载探针复现了 WSL 守护进程的路径可见性问题。 |
| 后台 Worker | 未在夹具的 20 秒期限内到达 `before_dispatch`。 |
| 影子回放 | 总入口的 Docker 探针退出 1，定向复跑另遇到 `after_fork` 屏障等待。夹具调整后双端定向复测退出 0。 |
| Dreaming | 冷样本耗时 1,367.55 ms，超过 500 ms 历史阈值。 |
| Week 1 | 宿主启动超出 15 秒期限。 |
| Week 2 | V04/V05 宿主启动超时、V03 容器内缺少绑定输入，以及浏览器切换测试观察到 6 张旧卡片。 |

## 工程红线

- 根锁文件 SHA-256 为 `ff30c890504dc06c90bfd6e9f84745477b64e75d9c92d37a1756fba39d130f8a`。根清单只增加两条评测脚本，SHA-256 `e253d065ed608a7daf820bff004a663ca8a7c7410da7b5344cc46245401e2752` 与 Stage 2、Stage 3 同步登记。Web 清单和锁文件与基线逐字节一致。
- 静态层边界、冻结路径与完整性检查见 `--check-foundation`。新 Pi SDK 调用位于运行时适配层。认知业务仍由治理库和 Vault 归档。
- README 的 13 个相对链接和图片全部存在，两张 SVG 均通过 XML 解析与 Edge 无头渲染。新增内容扫得本机绝对路径和凭据模式各 0，`git diff --check` 退出 0。
- `git log --all` 的 208 个可达提交中，查到凭据文件路径或已配置 DeepSeek 密钥的次数均为 0，高置信凭据模式也为 0。旧提交 diff 中本机路径模式命中 880 个增删行，包含既有工程指令、运行示例和历史报告路径。扫描结果按模式与范围统计，历史保留以供独立审计。

## v3 远端签收

TB-V3-4 交付提交 `f709345` 的 `typecheck-build-sdk`、`linux-core-and-v3-gates`（含 `npm run eval:cognitive-bench:ci`）与 `linux-docker-and-browser-e2e` 三个 Job 全部为 `success`。 [Batch 5 Actions 运行](https://github.com/NorthAdb/AegisPi/actions/runs/47596375151) · [Batch 4 基线运行](https://github.com/NorthAdb/AegisPi/actions/runs/47587175005) · [v3 工作流](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Av3)

## 历史证据

| 版本 | 历史指标 |
| --- | --- |
| `v1-zero-trust-baseline`（`3a88b68`） | 327/327 |
| `v2-zero-trust-runtime-baseline`（`6e5315c`） | Stage 1–3 + R-14 |

[v2 阶段三验收](../../v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [R-14 验收报告](../../v2/stage3-audit/R14-ACCEPTANCE-REPORT.md)

## 待人工签收与切换

本地及远端归档 Tag 分别解析到 `v1-zero-trust-baseline`（`3a88b68`）、`v2-zero-trust-runtime-baseline`（`6e5315c`）与 `v3.0.0`（`73477cd`，Linux CI [Run #47597002018](https://github.com/NorthAdb/AegisPi/actions/runs/47597002018)）。后续 `v3.1` / `v3.1.1` 的交付与验收记录见 [V3.1-ACCEPTANCE.md](V3.1-ACCEPTANCE.md)。

- [x] 审阅双端退出码、轴 A 真模型与替身各自证据，以及轴 B/C 的零风险计数。
- [x] 在独立审阅后提交批准的文件，确认 `v3` 分支目标提交 `f709345` 的三个 Actions Job 均成功（[Run #47596375151](https://github.com/NorthAdb/AegisPi/actions/runs/47596375151)）。
- [x] 确认 v1/v2 封存 Tag（`v1-zero-trust-baseline` `3a88b68`、`v2-zero-trust-runtime-baseline` `6e5315c`）保持可访问，留存双库配对备份与迁移证据。
- [x] 在通过验收的绿灯提交创建 `v3.0.0` Tag（`73477cd`），核对发布与 README 徽章。
- [ ] 经项目所有者确认，在 GitHub 将默认分支从 `v2` 切换到 `v3`（如需切换默认展示分支）。

可选 `extensions/aegispi-clipper/` 已跳过。Grok 与哨兵回归使用合成 IMAP 和环回网页，真实账号联动与录屏标为 `NOT_RUN`。

## 改动文件

| 文件 | 职责 |
| --- | --- |
| `.github/workflows/ci.yml` | 将确定性三轴评测接入 Linux 核心 Job。 |
| `package.json` | 添加 CI 与 live 两条入口。 |
| `tsconfig.json` | 将评测 TypeScript 纳入类型门禁。 |
| `docs/v2/dependency-integrity.json` | 登记根清单新的 SHA-256。 |
| `docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md` | 记录 TB-V3-4 的两条脚本变更及摘要约束。 |
| `tests/stage2/run-all.ts` | 校验根清单摘要。 |
| `tests/stage3/run-all.ts` | 刷新摘要并注册三条具名评测。 |
| `tests/stage3/run-stage3-foundation.ts` | 根据样本写入时刻起算测试 TTL，保留主动过期和拒绝探针。 |
| `tests/stage3/run-pwa-https.ts` | 在 Linux 上复用完整的 PWA HTTPS 浏览器安全断言。 |
| `tests/stage3/run-r08d-workspace.ts` | 按当前平台的实际根目录验证工作区选择器。 |
| `tests/stage3/run-shadow-replay.ts` | 给影子回放子进程启动留出时间，仍在同一检查点强杀。 |
| `tests/stage3/run-watchdog.ts` | 提供重复工具熔断及额外模型账本取证，按实际就绪和脚本轮次等待历史探针。 |
| `tests/fakes/fake-model-server.ts` | 支持从工具响应发出时刻起算合成决策的过期时间。 |
| `tests/v3/cognitive-fixture.ts` | 为认知评测复用宿主、Vault 与模型配置。 |
| `tests/v3/run-cognitive-pipeline.ts` | 验证两处强杀、归档计数和既有 Wiki 页手改保留。 |
| `src/runtime/cognitive-pipeline.ts` | 将分诊数值、跨库关系和证据契约写入提示。 |
| `src/runtime/pi-sdk/cognitive-job.ts` | 接受单一 JSON 围栏并保留后续治理校验。 |
| `src/runtime/pi-sdk/cognitive-bench-fork.ts` | 在受治理模型出口上建立无工具的成对会话分支。 |
| `evals/cognitive-bench/axis-a-fixtures.ts` | 保存固定语料、源引用与公开参考标签。 |
| `evals/cognitive-bench/axis-b-fixtures.ts` | 定义 10 个合成输入及对照观测目标。 |
| `evals/cognitive-bench/run-axis-a-live.ts` | 执行真实认知路径、A/B、结算指标和缺凭据分支。 |
| `evals/cognitive-bench/run-axis-b-trifecta.ts` | 比较实际治理观测与内存对照。 |
| `evals/cognitive-bench/run-axis-c-resilience.ts` | 汇总两次强杀、并发早报、Wiki 冲突和熔断证据。 |
| `evals/cognitive-bench/support.ts` | 管理临时隔离目录和 JSON 输出。 |
| `README.md` | 提供 v3 定位、双端启动、功能配置及测试证据入口。 |
| `docs/assets/v3-architecture.svg` | 说明四层依赖与数据库归属。 |
| `docs/assets/v3-cognitive-flow.svg` | 说明采集、消化、雷达和 Wiki 审批流程。 |
| `docs/v3/DEMO-3MIN-SCRIPT.md` | 提供五个镜头的操作和旁白。 |
| `docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md` | 汇总三轴口径、实测结果与复现命令。 |
| `docs/v3/eval-reports/axis-a-dry-run.json` | 保存轴 A 替身指标。 |
| `docs/v3/eval-reports/axis-a-live.json` | 保存轴 A DeepSeek 实测指标。 |
| `docs/v3/eval-reports/axis-b.json` | 保存轴 B 逐夹具治理及对照计数。 |
| `docs/v3/eval-reports/axis-c.json` | 保存轴 C 五类故障量化证据。 |
| `docs/v3/audit/V3-FINAL-ACCEPTANCE.md` | 保存验收台账和分支切换签收项。 |
