# PR #3 云端交付归档

以下为合并前记录。最终结果见[技术签收报告](../../M3-M4-FINAL-REPORT.md)。

## 95525d3 后的独立复核

原八次提交的 CI 通过后，独立合成反例检出了四个问题。后续提交分别保留未识别平台的复验缺口、关联声明与撤回原文、按到期时间调度关注，并在同文同规则已有明确判断时用当前网页重新核对旧引文，避免重复调用模型。未知判断与规则修订仍须复判。历史报告没有被改写，旧结论如涉及上述情况应重新发起研究。

复验见[测试说明](../../../../tests/README.md)。两套取证脚本共享浏览器选择、字体输入和 PNG 校验，分别保留原有断言。原提交与历史成绩仅用于追溯，后续签收以修复版 HEAD 的实际结果为准。

## 原始云端交付

[本次变更](https://github.com/NorthAdb/AegisPi/pull/3) 以 `codex/v4` 的 `fe8f8232d09785f55d68a9df51518ed5129d9c50` 为起点，按八次提交分段审阅。**本次是否通过，以同一 PR 最新 HEAD 的实际检查为准**；下方旧成绩不抵消当前失败，不等同于正式签收。

## 先看什么

| 顺序 | 建议核查 |
|---|---|
| 1–3 | 原始 R 登记 → [M3 研究](../../M3-RESULTS.md#m3-release) → [独立决定与首轮问题](../../M3-AUDIT.md) |
| 4–5 | H 登记 → [M4 复查](../../M4-RESULTS.md#m4-release)，核实[初审反例及修复](../../M4-AUDIT.md#m4-audit-result) |
| 6 | 仅删无生产调用的快照写入包装、无用导入及多余导出；以真实步骤重验原有冲突、回滚、重入及唯一快照 |
| 7 | [八帧链路与限制](../../INTEGRATION-AUDIT.md)及[原始结果索引](../../evidence/M4/final-index.json) |
| 8 | 新增来源校验与其反例：双线实证，原版 M3 比对、迁移输入、锁文件和各项门槛不变 |

**先审 54 个运行时文件（+6,673/−80）。** 服务端先看 10 个共享接入点（+272/−47）：同源服务、待办、双库迁移、费用、模型、调度和熔断；再审 13 个 M3 模块（+2,220）与 10 个 M4 模块（+1,764）。前端 18 个 TS/TSX（+2,283/−33）看确认、重开、撤权，另 3 个 CSS（+134）对照画面。测试及评估和应用分开计数，原测试组不删。

## 版本和证据

- [签收起点](https://github.com/NorthAdb/AegisPi/commit/fe8f8232d09785f55d68a9df51518ed5129d9c50) → [原 M3](https://github.com/NorthAdb/AegisPi/commit/1c6623cbf703653dd3463a0ac1ad6aed0aef475f) → [原 M4](https://github.com/NorthAdb/AegisPi/commit/98eb50db4dedbf38484e143cb363d8633c1bf106) → [原交付 44d4c93f](https://github.com/NorthAdb/AegisPi/commit/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed)。[原交付 CI 首轮](https://github.com/NorthAdb/AegisPi/actions/runs/49205268184/attempts/1) 9/10，Windows M3 候选 G05 检索超时；[只复验失败作业](https://github.com/NorthAdb/AegisPi/actions/runs/49205268184/attempts/2) 10/10。原技术审计和全部问题明细留在[固定归档](https://github.com/NorthAdb/AegisPi/tree/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4)。
- [上一版 90 提交参照 6181967c](https://github.com/NorthAdb/AegisPi/commit/6181967c76011f608c88c1b497fcbea93b867c28)，树 `eb875471b858dbc2c7170b0451e91342fdb90517`，合测 `ca764dbbd33b79965909ca0506bdb32905d8d428`。[首测](https://github.com/NorthAdb/AegisPi/actions/runs/49217440744/attempts/1) 8/10：Linux 时延候选 78.984768 ms、后置签收 M2 25.233814 ms，均超过 20 ms。Windows M4 候选 G05 等待检索命中 20 秒超时，19/20、248/268 图，四包共 796/816。未确定唯一原因。
- [同版仅重跑上述两项](https://github.com/NorthAdb/AegisPi/actions/runs/49217440744/attempts/2)：Linux 两臂 6.793629 / 6.210007 ms，各 30 对、额外请求 0；Windows M4 20/20，G05 前后各 58 图且两条命令均退出 0，整包 268/268。该版最终 10/10，四项专项 109/109、816/816 图。其余八项沿用，首测失败保留。

## 怎样复核

1. `git log --reverse --oneline fe8f8232..HEAD` 看八次提交，`git diff --stat fe8f8232...HEAD` 看实际交付。第 2 次完整重现受审 M3 树；第 3 次起将过程账和早期截图放回固定归档，保留运行时输入 A16。原 [158 次](https://github.com/NorthAdb/AegisPi/tree/codex/archive-v4-m3-m4-44d4c93f)与 [90 次](https://github.com/NorthAdb/AegisPi/tree/codex/archive-v4-m3-m4-6181967c)记录分开留存。八图只用于阅读，完整前后对照按不可变 SHA 回取。
2. 对照 `6181967c`，生产、依赖、工作流、既有固定输入和业务测试不变；仅审阅文档、归档证据和 M4 来源校验相关路径不同。[重放命令](../../../../tests/README.md)需完整历史、Node 22.23.5、SQLite 3.54.1、npm 10.9.9、两套锁与单独检出的原 M3。禁止用 ZIP、浅克隆、改造祖先或关闭对照替代。将来如批准合并，保留实际提交父链，勿 squash 或 rebase 合并。
3. 云端结论不代表正式签收或合并许可。完整 Windows Stage 3、冷启动保证、用户设备、真人验收、真实模型/付费服务和自然任务收益均未证实；单独通过 R08C 不证明 90 秒外层包装可过。

**来源预检。** 完整克隆保留 `origin/codex/archive-v4-m3-m4-44d4c93f`。若只取过一个分支，可先执行 `git fetch origin refs/heads/codex/archive-v4-m3-m4-44d4c93f:refs/remotes/origin/codex/archive-v4-m3-m4-44d4c93f`。确认归档和原 M3 对象存在，类型检查后以 `node tests/v4/run-m4-provenance.ts` 复核正反例。原历史仍按真实 M3 祖先判定；精简历史须同时证明原归档链、固定的 M3 完整树检查点、预登记顺序和当前实际检出。主程序仍用 `1c6623cb` 原始基线及真实迁移输入。不能用现有同树替换原始输入，也不要用 squash 或 rebase 合并丢掉检查点。
