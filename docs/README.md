# AegisPi 文档总索引

## AegisPi v3（当前演进分支 · 分支 `v3`）

### 总体规划、调研与任务书
1. [v3 全局架构总蓝图（任务书派发总纲）](v3/AEGISPI-V3-MASTER-BLUEPRINT.md)：跨平台（Windows + Linux CI）Governed LLM Wiki & Tech Radar 总体架构、`pi-durable@1.6.0` 耦合审计与升级规约、Grok Bot 云边联动、三合一量化评测及 `TB-V3-0` 至 `TB-V3-4` 派发总表。
2. [v3 方向调研与代码审计报告](v3/DIRECTION-RESEARCH-REPORT.md)：v2 摩擦根因审计、零信任与审批疲劳悖论、2025–2026 招聘赛道边界校准、8 类开源切面对比及 `ryannli/secondbrain` 源码对照分析。
3. [GPT 分批次开发与验收交接指南](v3/GPT-HANDOFF-PROMPT.md)：5 阶段 × 13 批次工作量总表、通用 GPT 派发提示词模板与首批次 `B0.1` 即用提示词。
4. 分阶段详细任务书：
   - [TB-V3-0 · 防腐蚀加固与 Linux CI 底座](v3/taskbooks/TB-V3-0-FOUNDATION-AND-LINUX-CI.md)（`B0.1`–`B0.3`）
   - [TB-V3-1 · 非对称边界松绑与 Obsidian 原子写器](v3/taskbooks/TB-V3-1-TRUST-PROFILE-AND-VAULT-WRITER.md)（`B1.1`–`B1.2`）
   - [TB-V3-2 · 批投递 + 三段式消化 + LLM Wiki 编译闭环](v3/taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md)（`B2.1`–`B2.3`）
   - [TB-V3-3 · 定制早报 + Grok Bot 联动 + 语义网页哨兵 + 夜间 Lint](v3/taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md)（`B3.1`–`B3.3`）
   - [TB-V3-4 · 三合一量化评测基准与春招对外收口](v3/taskbooks/TB-V3-4-BENCHMARK-AND-RELEASE.md)（`B4.1`–`B4.2`）
5. [工程约束（AGENTS.md）](../AGENTS.md)：v3 跨平台工具链、四层单向依赖、`pi-sdk` 单点防腐蚀边界、业务数据宿主自持铁律与非对称零信任纪律。
6. [全局测试目录说明（tests/README.md）](../tests/README.md)：真/假组件分工、回归套件与沙箱测试机制说明。

### 架构决议（ADR）
1. [ADR-0001 · 模型链路决议](adr/0001-model-path-pi-host-execution.md)
2. [ADR-0002 · Pi Durable 迁移决议](adr/0002-v2-pi-durable-migration.md)
3. [ADR-0003 · 预算归属与双库配对恢复](adr/0003-week1-budget-attribution-and-paired-recovery.md)
4. [ADR-0004 · 阶段三工作区与运行边界](adr/0004-stage3-workspace-and-boundaries.md)
5. [ADR-0005 · Web 控制台采用 Elanor](adr/0005-web-elanor-native-ui.md)
6. [ADR-0006 · 只读 QuickJS Code Mode](adr/0006-read-only-code-mode.md)
7. [ADR-0007 · 工具图片在持久化前校验](adr/0007-tool-image-persistence-boundary.md)
8. [ADR-0008 · v3 运行时防腐蚀边界、宿主数据自持与跨平台治理](adr/0008-v3-runtime-boundary-and-cross-platform-governance.md)

---

## 历史封存基线（只读 Tag）

本分支已清理 v1/v2 过程态多轮审计 JSON 与过渡草稿，完整历史档案永久封存于对应只读 Tag：

- **AegisPi v2 零信任运行时基线**：分支 `v2` / Tag [`v2-zero-trust-runtime-baseline`](https://github.com/NorthAdb/AegisPi/tree/v2-zero-trust-runtime-baseline)（`6e5315c`）。本分支仅保留三份收官汇总与依赖清单以便对照：[阶段三验收总清单](v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [R-01 DeepSeek 真实联调报告](v2/stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md) · [R-14 实机体验收口报告](v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) · [根目录依赖完整性](v2/dependency-integrity.json) · [前端依赖完整性](v2/web-dependency-integrity.json)。
- **AegisPi v1 零信任基线**：分支 `main` / Tag [`v1-zero-trust-baseline`](https://github.com/NorthAdb/AegisPi/tree/v1-zero-trust-baseline)（`3a88b68`，自动化 `327/327`、selfuse `31/31`）。
