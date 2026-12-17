# AegisPi 文档中心

**[v4.0.0](../README.md)**　[快速启动](../README.md#双端快速启动) · [发布说明](v4/RELEASE-NOTES.md) · [终审记录](v4/FINAL-REVIEW.md) · [开发入口](v4/README.md)

## 一、按任务查找

[先看一份研究报告](../README.md) · [从空 Wiki 做第一次检索](v4/GUIDE.md#单独试一次正文搜索) · [读懂同源请求与存储分工](v4/ARCHITECTURE.md)

| 要做的事 | 从这里开始 |
| --- | --- |
| 第一次安装或升级 | [登录与启停](v4/GUIDE.md#登录与启停) · [升级与恢复](v4/GUIDE.md#升级与恢复) |
| 处理收藏和修订 Wiki | [第一次投递](v4/GUIDE.md#第一次投递) · [核对依据与落盘](v4/GUIDE.md#审阅一条修订) · [对比跟进方式](v4/GUIDE.md#选择合适的跟进方式) |
| 核查一个问题 | [委托研究、控制费用与中断恢复](v4/M3-USER-GUIDE.md) |
| 跟进旧决定 | [选择结论、检查变化和停用关注](v4/M4-USER-GUIDE.md) |
| 了解数据和权限 | [四层与双库](v4/ARCHITECTURE.md#一台电脑上的分工) · [一次检索的时序](v4/ARCHITECTURE.md#从一次搜索看到原文) · [Vault 披露边界](adr/0011-v4-vault-disclosure.md)
12. [ADR-0012 · Standard 技术文档提取与隔离摘要](adr/0012-standard-capture.md) |
| 修改代码或复跑验证 | [工程约束](../AGENTS.md) · [开发与验收手册](v4/DEVELOPMENT.md) · [测试目录](../tests/README.md) |
| 核对规划与落地 | [产品蓝图](v4/AEGISPI-V4-MASTER-BLUEPRINT.md) · [阶段签收](v4/README.md#m0-results) · [真实使用对照](../evals/follow/README.md) |

## 二、v3 历史使用与验收证据

[旧版自用指南](v3/SELF-USE-GUIDE.md) · [旧版三分钟演示](v3/DEMO-3MIN-SCRIPT.md)

1. [v3.1 / v3.1.1 交付与验收报告](v3/audit/V3.1-ACCEPTANCE.md)：28 项稳定性/体验/多供应商目录修复与 9 项前端细节收尾的本地门禁、Linux CI（`#47667009628` / `#47669678646`）与真实 DeepSeek 端到端复验记录。
2. [v3 三合一量化评测报告](v3/eval-reports/COGNITIVE-BENCH-REPORT.md)：轴 A（DeepSeek 实测与 `conv.fork()` A/B）、轴 B（10/10 注入检出与隔离）、轴 C（5/5 崩溃恢复与幂等）计量口径与原始 JSON 入口。
3. [v3.0 收官验收表（TB-V3-4）](v3/audit/V3-FINAL-ACCEPTANCE.md)：`v3.0.0`（`73477cd`）双端全量门禁、WSL 复核、GitHub Actions 签收与分支切换清单。
4. [TB-V3-0 Batch 1 验收记录](v3/audit/TB-V3-0-ACCEPTANCE.md)：依赖显式锁定、`pi-sdk` 防腐蚀层、跨平台凭据与 Linux CI 底座签收记录。

## 三、架构决议

新增 [ADR-0016 测试布局与签收兼容](adr/0016-functional-test-layout.md) 与 [ADR-0017 性能目标](adr/0017-performance-targets.md)。

1. [ADR-0001 · 模型链路决议](adr/0001-model-path-pi-host-execution.md)
2. [ADR-0002 · Pi Durable 迁移决议](adr/0002-v2-pi-durable-migration.md)
3. [ADR-0003 · 预算归属与双库配对恢复](adr/0003-week1-budget-attribution-and-paired-recovery.md)
4. [ADR-0004 · 阶段三工作区与运行边界](adr/0004-stage3-workspace-and-boundaries.md)
5. [ADR-0005 · Web 控制台采用 Elanor](adr/0005-web-elanor-native-ui.md) · [v4 主题与浏览器契约补遗](adr/0005-web-elanor-native-ui.md#v4-g05)
6. [ADR-0006 · 只读 QuickJS Code Mode](adr/0006-read-only-code-mode.md)
7. [ADR-0007 · 工具图片在持久化前校验](adr/0007-tool-image-persistence-boundary.md)
8. [ADR-0008 · v3 运行时防腐蚀边界、宿主数据自持与跨平台治理](adr/0008-v3-runtime-boundary-and-cross-platform-governance.md)
9. [ADR-0009 · Week 2 Docker 测试资源生命周期](adr/0009-week2-docker-test-lifecycle.md)
10. [ADR-0010 · v3.1 标准档模型目录与工作台稳定性](adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md)
11. [ADR-0011 · v4 Vault 本地读取、索引与模型披露分权](adr/0011-v4-vault-disclosure.md)
12. [ADR-0012 · Standard 技术文档提取与隔离摘要](adr/0012-standard-capture.md)

## 四、v3 历史规划与任务书（已全部实施签收）

以下文档保留作为设计背景与追溯档案，最新实现状态以 [v3.1 验收报告](v3/audit/V3.1-ACCEPTANCE.md) 与代码为准：

1. [v3 全局架构总蓝图](v3/AEGISPI-V3-MASTER-BLUEPRINT.md)：总体架构、`pi-durable@1.6.0` 耦合审计与 `TB-V3-0` 至 `TB-V3-4` 总表。
2. [v3 方向调研与代码审计报告](v3/DIRECTION-RESEARCH-REPORT.md)：v2 摩擦根因审计、零信任与审批疲劳悖论及竞品对照。
3. [GPT 5 批次派发手册（历史归档）](v3/GPT-HANDOFF-PROMPT.md)：`v3.0.0` 五批次派发记录。
4. 分阶段任务书：
   - [TB-V3-0 · 防腐蚀加固与 Linux CI 底座](v3/taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md)
   - [TB-V3-1 · 非对称边界松绑与 Obsidian 原子写器](v3/taskbooks/TB-V3-1-TRUST-PROFILE-AND-VAULT-WRITER.md)
   - [TB-V3-2 · 批投递 + 三段式消化 + LLM Wiki 编译闭环](v3/taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md)
   - [TB-V3-3 · 定制早报 + Grok Bot 联动 + 语义网页哨兵 + 夜间 Lint](v3/taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md)
   - [TB-V3-4 · 三合一量化评测基准与春招对外收口](v3/taskbooks/TB-V3-4-BENCHMARK-AND-RELEASE.md)

---

## 五、历史封存基线（只读 Tag）

本分支已清理 v1/v2 过程态多轮审计 JSON 与过渡草稿，完整历史档案永久封存于对应只读 Tag：

- **AegisPi v3.1.1**　`v3.1.1`（`ac333f0`）固定 v4 开发前的代码与[验收记录](v3/audit/V3.1-ACCEPTANCE.md)。
- **AegisPi v3.0.0**：Tag `v3.0.0`（`73477cd`，Linux CI [Run #47597002018](https://github.com/NorthAdb/AegisPi/actions/runs/47597002018)）。
- **AegisPi v2 零信任运行时基线**：分支 `v2` / Tag [`v2-zero-trust-runtime-baseline`](https://github.com/NorthAdb/AegisPi/tree/v2-zero-trust-runtime-baseline)（`6e5315c`）。本分支保留三份收官汇总与依赖清单以便对照：[阶段三验收总清单](v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [R-01 DeepSeek 真实联调报告](v2/stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md) · [R-14 实机体验收口报告](v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) · [根目录依赖完整性](v2/dependency-integrity.json) · [前端依赖完整性](v2/web-dependency-integrity.json)。
- **AegisPi v1 零信任基线**：分支 `main` / Tag [`v1-zero-trust-baseline`](https://github.com/NorthAdb/AegisPi/tree/v1-zero-trust-baseline)（`3a88b68`，自动化 `327/327`、selfuse `31/31`）。

[ADR-0018 私有包版本跟随产品基线](adr/0018-private-package-versions.md) · [ADR-0019 Pi 升级与回退](adr/0019-pi-sdk-upgrade.md) · [ADR-0020 模型出口](adr/0020-model-egress.md)
