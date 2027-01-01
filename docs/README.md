# AegisPi 文档中心

| 要做的事 | 从这里开始 |
|---|---|
| 了解 v5.1.0 | [项目首页](../README.md) · [版本变化与限制](v5/CHANGELOG.md) · [试用示例](v5.1/PREVIEW.md) · [例程与复验的离线对照实验](architecture/evaluation.md#demo) |
| 跟着工作台操作 | [例程](v5.1/PREVIEW.md#routine-history) · [记忆](v5.1/PREVIEW.md#memory-notes) · [研究与关注](v5.1/PREVIEW.md#research-report) · [Wiki 审阅](v5.1/PREVIEW.md#wiki-review) · [复验](v5.1/PREVIEW.md#task-receipts) |
| 理解常驻 Agent | [架构全览](architecture/README.md) · [调度](architecture/runtime.md) · [记忆](architecture/memory.md) · [知识](architecture/knowledge.md) · [工具](architecture/execution.md) · [治理](architecture/governance.md) · [评测](architecture/evaluation.md) |
| 在新目录试用 | [安装](v5/INSTALLATION.md) · [桌面与口令](v5/INSTALLATION.md#console) · [可信本机](v5/INSTALLATION.md#local) · [备份与离线核对](v5/INSTALLATION.md#普通重启和恢复) |
| 复查发行前候选 | [交付结论](v5.1/RESULTS.md#delivery) · [真实模型首轮](v5.1/RESULTS.md#s5) · [依赖公告](v5.1/RESULTS.md#delivery-deps) · [PR #13](https://github.com/NorthAdb/AegisPi/pull/13) |
| 查实现或复现实验 | [宿主与 Pi 的分工](../README.md#architecture) · [测试命令](../tests/README.md) · [工程约束](../AGENTS.md) |
| 维护已发行的 v5.0.0 | [该版安装指南](https://github.com/NorthAdb/AegisPi/blob/v5.0.0/docs/planning/V5-INSTALLATION.md) · [该版发行说明](https://github.com/NorthAdb/AegisPi/blob/v5.0.0/docs/v5/CHANGELOG.md) |

## 开发与规划

[v5.1 研发档案](v5.1/archive/README.md)保存已执行的方案、评审、任务书和验收判据。核对设计时按专项查阅，核对结果时以[对应构建的实测](v5.1/RESULTS.md)为准。后续变更沿用[选测与证据复用规则](v5.1/archive/V5.1-ACCEPTANCE.md#evidence)，授权范围以当次指令为准。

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
