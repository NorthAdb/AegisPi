# AegisPi 文档中心

| 当前要做什么 | 入口 |
|---|---|
| **审阅 v5.1 候选** | [交付结论与证据](v5.1/RESULTS.md#delivery) · [任务书首节](planning/V5.1-IMPLEMENTATION.md#s0) · [验收矩阵](planning/V5.1-ACCEPTANCE.md#s0) · [测试命令](../tests/README.md) |
| 了解 v5.1 开发版 | [隔离试用与限制](v5.1/PREVIEW.md) · [七项产品目标](v5.1/PROPOSAL.md) · [历史实测](v5.1/RESULTS.md#candidate03) |
| 使用已发布的 v5.0.0 | [快速启动](../README.md#双端快速启动) · [安装和登录](v5/INSTALLATION.md#console) · [备份恢复](v5/INSTALLATION.md#普通重启和恢复) · [本机授权](v5/INSTALLATION.md#local) · [发行限制](v5/CHANGELOG.md#使用限制) |

## 开发与规划

日常开发只从当前任务书进入。执行顺序写在任务书，跨批判据写在总矩阵，实测按候选追加到记录。新增细节优先就地更新，避免多份交接单并行维护。发行后将已结束的计划和评审归入对应版本档案，保留有效约束、证据和稳定入口。

| 按需查阅 | 内容 |
|---|---|
| 涉及某个专项 | [B04 自主复验](planning/specs/B04-RECHECK.md#contract) · [B05 异常恢复](planning/specs/B05-RECOVERY.md#acceptance) · [B07 文件与 Git](planning/specs/B07-FILE-REVIEW.md#acceptance) |
| 追溯设计取舍 | [D01–07 与原批次](v5.1/REVIEW.md#design) · [S0 全局复核](v5.1/GLOBAL-REVIEW.md#gaps) · [Pi 复用](v5.1/GLOBAL-REVIEW.md#pi) |
| 修改前核对 | [工程约束](../AGENTS.md) · [联合验收 X01–12](planning/V5.1-ACCEPTANCE.md#checks) · [证据复用](planning/V5.1-ACCEPTANCE.md#evidence) |

<a id="v5-adrs"></a>

## 架构决策

查[按领域整理的 ADR 索引](adr/README.md)和[v5.1 增量](adr/README.md#v51)。0042–0046 已定范围，开放情况以对应平台实测为准。变更时先核实旧决定及后续替代范围，保留原决策历史。

## 旧版本与现行校验

- [v5.0 研发档案](v5/archive/README.md)收录 M0–M8、原始评审和签收记录。历史验证只对应原构建。
- [v4 维护入口](v4/README.md)保留指南、架构、开发与验收记录。维护使用 [v4 分支](https://github.com/NorthAdb/AegisPi/tree/v4)。更早文档见[发行标签](https://github.com/NorthAdb/AegisPi/tree/v4.0.1/docs)。
- 以下文件仍是工具输入，移动前须同步读取端并复验。旧版目录名不代表可以删除。

| 保留原位 | 使用者 |
|---|---|
| [主程序](v2/dependency-integrity.json)、[前端](v2/web-dependency-integrity.json)、[0012](adr/0012-integrity.json)、[0020](adr/0020-integrity.json) 完整性记录 | [基础回归](../tests/suites/regression.ts) |
| [固定样本](v3/eval-reports/axis-a-live.json) | [计分回归](../evals/cognition/scoring-regression.ts)与[复算示例](v4/examples/verify-axis-a.mjs) |
| [研究范围](v4/evidence/M3/A16-independent-scope.json)、[开发手册](v4/DEVELOPMENT.md#m3)、[设计取舍](v4/AEGISPI-V4-MASTER-BLUEPRINT.md) | [研究范围断言](../tests/architecture/research-scope.ts)与[研究合同](../evals/research/acceptance-contract.json) |
