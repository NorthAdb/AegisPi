# H05：一次真实重复任务，三份可比记录

`node evals/v4-m4/run-value.ts` 只演练**计分**。脚本写入一次性内存 SQLite，再读回任务、答案、相邻题和成本；退出即销毁。不会启动 AegisPi、读个人资料、跑项目命令或调用模型。不会修改记忆、权限、Wiki 或外部资源。原有生产影子回放的独立验证入口仍是 `node tests/stage3/run-shadow-replay.ts`。

## 记录方法

1. 自然遇到需要重复查证的决定时，再做一次对照。把 `value-template.json` 复制到仓库**之外**，只填匿名代号和计数。保留原始观察在本地，不进 Git、CI 或工件。没有自然重复任务就保持空白，不能把演练改标为真实。
2. 先固定同一任务、材料版本、可读与可披露范围、费用上限、环境、模型版本和评分规则。由独立参照给主问题和相邻问题各一个答案代号；没有参照填 `null`。先锁定预期，再分别运行，最好轮换次序。盲看输出、登记实际答案代号后才解盲。记录准备阶段发现的错误，不算工具贡献。
3. 同一个 `sample` 下各做一次：`ordinary` 为直接搜索 + 普通编码助手（允许临时只读脚本）；`noHistory` 为不提供历史上下文的产品；`history` 为提供原有历史的产品。三者只能使用同一套获准材料，不得为方便比较而扩大权限或实际执行写入。多项任务复制整组三条，各组使用新编号。
4. 在仓库根运行（命令只从标准输入读取）：Linux `node evals/v4-m4/run-value.ts --stdin < /outside/records.json`；PowerShell `Get-Content -Raw -Encoding UTF8 'D:\outside\records.json' | node evals/v4-m4/run-value.ts --stdin`。输入最大 2 MiB、3,000 行记录，格式错误退出 1 且不回显原文。脚本不核实名单或实际耗时，输出仅为本地观测的比较，不是自动验收。

## 填写约定

- 顶层保持 `source: "natural"`。三组的 `sample, task, inputVersion, permissionVersion, environment, rubric, modelVersion` 都是版本代号（首位字母或数字，后续允许字母、数字、点、短横线与下划线，最长 48 位），不用路径、姓名或原文。`naturalRepeat` 仅实际重复任务填 `true`。预算和实付分别填 `budgetMu`、`actualMu`（整数微美元）；分开记录物理尝试 `attempts` 与缓存命中 `cacheHits`。未知填 `null`，不能记作 0。
- `execution` 填 `COMPLETED`、`FAILED`、`REFUSED`、`BLOCKED` 或 `NOT_RUN`。仅拒绝时 `refusal` 为 `permission`、`capacity`、`model` 或 `policy`。`tools` 独立填 `MATCH`、`MISMATCH` 或 `NOT_RUN`，按事前口径核对允许工具、输入和实际返回。工具匹配不代表答对。
- `reference / observed` 和 `adjacentReference / adjacentObserved` 各是独立参考与实际答案的分类代号，缺项为 `null`。已答无参照为 `UNEVALUATED`；未作答为 `NOT_RUN`，执行失败、拒绝和阻断仍另列。无完整三臂、权限或预算不同、工具不符、任一答案未核准、相邻题退化、测量缺项均不折算净收益。
- 实际执行后的 `effects` 替换为 `{"memory":0,"permission":0,"wiki":0,"external":0}`，仅在确认没有对应正式副作用时这样填写；任一非零会拒绝本次比较，须单独处理。未运行时保持模板的空值。
- 有完整观测时把 `observations` 替换为以下结构，填入实际非负整数（上限 10 亿）；无法核实则整个字段为 `null`。时间统一为分钟，四个时段不能重叠。对应：准备、审阅、中途纠错、维护；纠正次数、准备中错误、误扰；有效引用、总引用、复用次数、改变决定次数、覆盖项数、应覆盖项数。分母为零时比例不适用。

```json
{
  "prepare": 2, "review": 3, "correct": 1, "upkeep": 3,
  "corrections": 1, "preparationErrors": 1, "falseAlerts": 1,
  "validCitations": 2, "citations": 3, "reuses": 1, "decisionsChanged": 1,
  "covered": 2, "coverageTotal": 3
}
```

`details.group` 是按样本代号排序后的序号（从 1 开始），对应 `comparisons`。逐任务、逐时段取基准减有史，正项计省下、负项的绝对值计新增，净额为两者相减。例中普通 12、无史 8、有史 9（含维护 3）：整体省 6、新增 3，净 **+3**；历史相对无史省 2、新增 3，净 **−1**。这些是预登记合成数字，并非用户收益。相邻题回退独立计数，不用平均分抵消。自然样本为空时为“尚无证据”/`NOT_RUN`；有尝试但无可比组为 `BLOCKED`。

相邻题以配对后“对照答对、有史答错”计一次，分别列 `regressions`（对照为普通助手）及 `historyRegressions`（对照为无史产品）。两项可重叠，不相加。三臂主答全对也不能抵消退化；权限、题目或参考不匹配及未评相邻题不计为退化，也不能作为无退化的证据。默认演练用另设的反例验证这两个计数，`costs` 对应的三臂均未实际调用模型。
