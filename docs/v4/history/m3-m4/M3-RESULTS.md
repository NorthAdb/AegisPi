# M3 · 受控研究与证据回读

<a id="m3-release"></a>
## 技术结论只属于受审原版

[R01–R06 契约](../../../../evals/research/acceptance-contract.json)由原提交 [e59df086](https://github.com/NorthAdb/AegisPi/commit/e59df086fc55bb8245534d21f7b88b6c27e06ed7) 在实现前登记。独立审查 [d6093276](https://github.com/NorthAdb/AegisPi/commit/d6093276985b527ceafb483d415f30c9ce16ee36) 后，技术放行 [e04c1c9c](https://github.com/NorthAdb/AegisPi/commit/e04c1c9c5c68ad38ec50216257be35290ea87500) 只适用于 [1c6623cb](https://github.com/NorthAdb/AegisPi/commit/1c6623cbf703653dd3463a0ac1ad6aed0aef475f)。这是进入 M4 的条件，不是正式签收。新历史第二次提交 [211572d8](https://github.com/NorthAdb/AegisPi/commit/211572d86107b68d1f7bf54b08cfc38752ee1a68) 与原 M3 的**完整树**同为 `fc13eca6945ec789b67c5b3330e088cd6cb0a194`。提交身份不同，原提交、校验输入与审核链保留在 [44d4c93f 归档](https://github.com/NorthAdb/AegisPi/tree/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed)。

[原 CI 49138849374](https://github.com/NorthAdb/AegisPi/actions/runs/49138849374) 8/8，PR 检出 `a063b04676eb15ca20aaec5152146a6e100a47ff`。Linux 20/20、Windows 51/51 必跑命令退出 0，312/312 图；Windows 另计签收 M2 对照 7 项（R08C 成功，减动焦点 6 项失败）。每个平台按同一独立预期计算：

| 项 | 结果 | 审核重点 |
|---|---:|---|
| C4 | 8 态 | 从队列、运行至停止与恢复；已完成不代表事实必然正确 |
| R01 | 3/3 | 同源宿主、浏览器、材料各 24 格；材料够用即停，缺口只按授权补查 |
| R02 | 6/6 | 整套 80 次受控物理发送与 80 笔预留，无超支；到限时不能再发 |
| R03 | 8/8 | 5 个真实强杀位置各重开两次；不明账先核对，不盲重发 |
| R04 | 5/5 | 区分本地可读和可披露；撤权、变更绑定或目标不得扩大范围 |
| R05 | 7/7 | 原话、版本、适用条件、相反证据、实测字段和相邻缺口；[A16 原输入](../../evidence/M3/A16-independent-scope.json) |
| R06 | 3/3 | 研究对提案、知识、记忆零写入；单独审阅批准 E06，新旧页各 3 事件，不重复 |

[实际命令、退出码和环境](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M3/retest-49138849374.json) · [原图索引](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M3/visual-1c6623cbf7.json) · [完整结果、状态、费用与恢复](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/M3-RESULTS.md#m3-release) · [首轮及退回](M3-AUDIT.md) · [复验入口](../../../../tests/README.md) · [操作说明](../../M3-USER-GUIDE.md)。
