# AegisPi 文档总索引

## AegisPi v3（认知工作台演进 · 分支 `v3`）

1. [v3 方向调研与代码审计报告](v3/DIRECTION-RESEARCH-REPORT.md)：v2 摩擦根因审计、零信任与审批疲劳悖论、春招岗位边界校准、8 类开源切面对比及 `ryannli/secondbrain` 对照分析。
2. [v3 全局架构总蓝图](v3/AEGISPI-V3-MASTER-BLUEPRINT.md)：跨平台（Windows + Linux CI）Governed LLM Wiki & Tech Radar 总体架构、`pi-durable@1.6.0` 耦合与升级规约、Grok Bot 云边联动、三合一量化评测及 `TB-V3-0` 至 `TB-V3-4` 任务书派发总纲。

---

## AegisPi v2（已封存零信任运行时基线 · 分支 `v2` / Tag `v2-zero-trust-runtime-baseline`）

### 工程规范与架构决议（ADR）

1. [README.md](../README.md)：项目定位、总体架构图、三阶段验收状态、快速复跑命令与 Windows 自用备注。
2. [tests/README.md](../tests/README.md)：全局测试目录说明（真/假组件分工、全阶段验收套件、3 个 Docker 镜像与两阶段沙箱生命周期、临时目录与自动回收机制）。
3. [AGENTS.md](../AGENTS.md)：锁定工具链、四层单向依赖、单点 Pi SDK 导入、双库分权与阶段边界。
4. [ADR-0002 · Pi Durable 迁移决议](adr/0002-v2-pi-durable-migration.md)：封存 v1、以 `@earendil-works/pi-durable@1.6.0` 纯 TypeScript 重建的架构裁决。
5. [ADR-0003 · 预算归属与双库配对恢复](adr/0003-week1-budget-attribution-and-paired-recovery.md)：整数微美元预算归属与轨迹防回退机制。
6. [ADR-0004 · 阶段三工作区与运行边界](adr/0004-stage3-workspace-and-boundaries.md)：逐作业一次性无网容器定案、纯确定性 Watchdog/Dreaming、SQLite 只读副本核验、Windows `reader.ts` 同用户信任边界及磁盘介质/沙箱耗时备注。
7. [ADR-0005 · Web 控制台采用 Elanor](adr/0005-web-elanor-native-ui.md)：独立前端依赖解冻与重新固定、同源三态主题及宿主权限边界。
8. [ADR-0006 · 只读 QuickJS Code Mode](adr/0006-read-only-code-mode.md)：显式锁定 `@earendil-works/pi-codemode@1.6.0`，将已 Pin 只读 MCP 编排收敛至无副作用 QuickJS 沙箱并保住 Prompt Cache。
9. [ADR-0007 · 工具图片在持久化前校验](adr/0007-tool-image-persistence-boundary.md)：在 MCP 与 Code Mode 结果落入轨迹库前执行纯 TypeScript 有界像素流校验，阻断损坏或超限图像污染轨迹。

### 规划与各阶段验收记录

1. **阶段一（第 1–2 周）**：[第 1 周审计报告](v2/week1-audit/WEEK1-AUDIT-REPORT.md) · [第 2 周验收报告](v2/week2-audit/WEEK2-ACCEPTANCE-REPORT.md) · [第 2 周独立审签](v2/week2-audit/WEEK2-AUDIT-REPORT.md#163-第-7-轮审计人复审与签收栏)（冻结候选 `8b3aad9`）。
2. **阶段二（第 3–4 周）**：[阶段二交付审计报告](v2/stage2-audit/STAGE2-AUDIT-REPORT.md) · [阶段二自测简报](v2/stage2-audit/STAGE2-SELFTEST-REPORT.md) · [Web 接入验证](v2/stage2-audit/WEB-ONBOARDING-VERIFICATION.md)（签收候选 `a10500d`）。
3. **工作流体验改造（UX-Next）**：[UX-Next 实施规划](v2/UX-NEXT-IMPLEMENTATION-PLAN.md) · [UX-Next 交接与审计报告](v2/ux-next-audit/IMPLEMENTATION-HANDOFF.md)（候选 `dd62e1e` / `9515438`）。
4. **阶段三（第 5–6 周 · v2 收官）**：[任务书 3](v2/TASKBOOK-3-STAGE3.md) · [阶段三统一验收总清单](v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [R-01 真实 DeepSeek 联调报告](v2/stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md) · [R-14 实机体验修复与二期收口验收报告](v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) · [脱敏证据目录](v2/stage3-audit/evidence/stage3-summary.json)（收官候选 `72a9142`，后续全量验收至 `stage3_1fa14ed6`）。
5. **后续演进路线（Post-Stage-3）**：[后续演进路线与待做清单（POST-STAGE3-ROADMAP）](v2/POST-STAGE3-ROADMAP.md)（P1 `R-01B`–`R-05B`、P2 `R-06`–`R-08B`、日常可用性 `R-08C` / `R-08D`、Pots 借鉴 `R-08E`–`R-09B` 及实机体验修复与二期收口 `R-14A`–`R-14C` 均已落地签收，另含 P0 真实联调进度与 P3 生态拓展）。
6. **自用目录与工作区指南**：[自用目录结构与工作区机制指南（SELFUSE-DIRECTORY-AND-WORKSPACE-GUIDE）](v2/SELFUSE-DIRECTORY-AND-WORKSPACE-GUIDE.md)（代码仓、锁定工具链、运行数据目录与零侵入工作区写入边界说明）。
7. **依赖完整性记录**：[根目录依赖完整性](v2/dependency-integrity.json) · [独立前端依赖完整性](v2/web-dependency-integrity.json)。

---

## AegisPi v1（已封存历史基线）

- [v1 封存与迁移说明](V1-CLOSURE-AND-V2-MIGRATION.md)：记录 v1 封存裁决（`327/327`、`selfuse 31/31`）、14 项遗留处置与 v2 资产复用映射。
- [`v1-zero-trust-baseline` 标签](https://github.com/NorthAdb/AegisPi/tree/v1-zero-trust-baseline)（`3a88b68`）：完整保留 v1 Phase 1–5 源码、报告与自用指南。
- 本分支历史参照：[v1 缺口盘点与最终处置台账](v1/GAP-INVENTORY-AND-PHASE6.md) · [Phase 5 至自用交接记录](v1/HANDOFF-PHASE5-TO-SELFUSE.md) · [ADR-0001 模型链路决议](adr/0001-model-path-pi-host-execution.md)。
