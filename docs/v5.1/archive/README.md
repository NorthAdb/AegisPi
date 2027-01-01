# v5.1 研发档案

这里保存 v5.1 的设计依据、实施顺序和验收判据。旧任务书中的“本次”、授权次数和费用均属于当时的工作。当前候选见[发行说明](../../v5/CHANGELOG.md)、[试用指南](../PREVIEW.md)和[交付审查](../RESULTS.md#delivery)。

| 要追溯的问题 | 设计和判据 | 实际结果 |
|---|---|---|
| 七项产品目标如何确定 | [方案](PROPOSAL.md) · [技术复核](REVIEW.md#design) · [六项缺口](GLOBAL-REVIEW.md#gaps) · [Pi 复用](GLOBAL-REVIEW.md#pi) | [首轮候选问题](../RESULTS.md#candidate03) · [S0 决策](../RESULTS.md#s0) |
| S1–S5 如何执行 | [原任务书](V5.1-IMPLEMENTATION.md#s0) · [总矩阵](V5.1-ACCEPTANCE.md#s0) · [联合判据](V5.1-ACCEPTANCE.md#checks) | [工程验收](../RESULTS.md#s4) · [真实取样](../RESULTS.md#s5) |
| 两个目录共用脚本时如何复验 | [B04 · V01–V16](specs/B04-RECHECK.md#acceptance) | [双目录复验](../RESULTS.md#s13) · [跨文件修复](../RESULTS.md#final-review) |
| 哪些故障能重试或续写 | [B05 · M01–M20](specs/B05-RECOVERY.md#acceptance) | [临时故障](../RESULTS.md#s22) · [纯文本续写](../RESULTS.md#s23) · [中断](../RESULTS.md#s24) |
| 文件、Git 和历史开放到哪一步 | [B07 · FR01–FR18](specs/B07-FILE-REVIEW.md#acceptance) | [审阅](../RESULTS.md#s31) · [Git](../RESULTS.md#s32) · [历史](../RESULTS.md#s33) · [写回限制](../RESULTS.md#s34) |

[架构决策](../../adr/README.md#v51)与[测试指南](../../../tests/README.md)继续原位维护。历史文中的行号和路径按当时的提交解释。
