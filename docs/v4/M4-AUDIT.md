# M4 · 首次失败与复验

1. [9025483c 首轮](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559) 6/10：Linux 时延、Windows M3 R08C、双端待审差异截图未过。截图预期漏掉真实脚注；修正为独立核算完整差异和引用，不降为子串比较。独审另实证相反声明误触发、等值换指标漏报、双队列相互等待、英文问句误识别和撤权后列表残留。
2. [dd7eb316 首测](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/attempts/1) 8/10：Linux 候选超时，签收对照在预留计数处失败、无分位值；Windows 上签收 M2 的 G05 等待检索命中超时，缺 20 图。[同版两项复验](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/attempts/2) 9/10，Windows 恢复，Linux 候选 18.580432 ms、签收 20.975178 ms，仍未通过。
3. [98eb50db](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543) 先备齐两套依赖、两臂各固定静置 10 秒，门槛、样本、命令及退出状态不变。Linux 候选和后置签收分别 3.813762、9.653493 ms，Windows 候选 18.799700 ms，均 30 对、额外模型请求 0。前次失败不撤销，不推定唯一原因。

<a id="m4-audit-result"></a>
## 独立审计范围

独立复核固定契约、两端实际命令、指标、持久库及浏览器证据后，原版获得[限定技术放行](M4-RESULTS.md#m4-release)。[完整发现、修复提交和相邻反例](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/M4-AUDIT.md)与[原始逐轮证据](https://github.com/NorthAdb/AegisPi/tree/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4)保留在原始提交，不重新计为本次 PR 的通过记录。
