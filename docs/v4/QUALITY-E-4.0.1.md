# v4.0.1 · E 批检索与交互验证

> 历史记录，保留当时的版本、结论和未验证项。当前状态见 [v4.0.1 发布说明](RELEASE-NOTES-4.0.1.md)。

2026-12-18，Windows x64，i5-8400 六核，Node 22.23.5、npm 10.9.9、SQLite 3.54.1。分支 codex/v4.0.1-retrieval-ux，起点 8c24cb6。05f10a1 检索、9f8e373 收件箱接口、be7e54a 交互、f2806c8 布局与术语。脚本在开发过程中分轮执行，提交前的截图清单记录基点 SHA 和当时工作树效果。全部用合成资料、临时数据库、独立浏览器和本地替身。

## Q09 · 大库手动搜索

CPU 采样的主要热点是逐个文件及祖先目录的 lstat 和 realpath。沿用 [ADR-0011](../adr/0011-v4-vault-disclosure.md)，没有按时间戳复用授权、候选正文或搜索结果。小库继续直接读取。至少 64 个索引文档且有两个或以上可用处理器时，手动查询按 24 个文件一批分发给最多四个短期线程，同时最多两组，超出返回 429。阈值是依据本机 50 和 100 页的成本选取的工程参数，没有跨机器最优性结论。

线程使用空环境和既有工作区读取函数。宿主在批次前后核对会话、项目、绑定及策略版本，先确认可见集合，再做 FTS 和候选重读，结束时另核对返回页。72 页用例对比串行完整结果，覆盖查询中策略变更、文件删除、并发上限和恢复。取消会立即清空界面并忽略迟到响应，服务端可在收到断连信号后的批次检查处停止。自动关联、对账及父来源校验仍同步。

每档 5 种查询 × 3 轮，包含高频词、版本号、唯一词和无命中。下表按运行顺序记录 200 页的毫秒数。计时含线程启动和回收，不含 HTTP、浏览器绘制或真实材料的复杂父链。每轮开启 SQLite query_only 并断言查询写入为零。15 次样本的 P95 即最大值。

|轮次|中位数|P95|
|---|---:|---:|
|本轮改动前|1432.57|1759.20|
|开发中并行一|737.94|838.00|
|同代码串行对照|1285.45|1440.49|
|开发中并行二|715.28|853.54|
|最终并行一|924.54|1446.61|
|最终串行对照|1533.50|2502.27|
|最终并行二|918.40|1649.97|

最终串行对照前后的并行中位数分别降低 39.7% 和 40.1%。最后连续两轮的 100 页中位数由 652.88 降到 476.37 ms。

前期交替测试中，100 页串行中位数 642.30，并行 423.37 和 437.88。21 和 50 页继续走串行。上批 200 页中位数 5858.37 不用于本次加速计算。环境波动明显，不承诺尾延迟或任意设备均低于一秒。开发集 23 个可答、3 个无答案，召回 0.9783、MRR 1、干扰项 8，保持上轮结果。没有改变排序，开放语义效果仍待自然任务验证。

## Q02、Q06、Q08 · 用户路径

- 模型返回无效提案时，原文与阅读要点已保存，显示编译未完成并说明原因。摘要、无法联网、隔离及披露受限分别提示。列表和单条接口使用相同摘录逻辑。第 2 页打开后刷新，首页外的资料保留在列表上方，正文摘录一致，投递重放为零。没有承诺恢复所有分页筛选。
- 同一条资料并发提交两次编译，替身物理请求、治理库 SETTLED 增量和新提案均为 1。复验 5 条归档、两处强制中断、冲突副本和原文零覆盖。收件箱请求进行时拦截重复点击，响应带回排队状态。
- 未绑定时打开命令面板、审批、工作台、记忆页，浏览器计数 Wiki、资料、雷达、研究及关注请求共 0。已绑定时雷达配置首次展开再取数。研究和关注独立页面跳过工作台常规加载。
- Ctrl+K 命令可直达投递和检索。浏览器验证检索快捷入口焦点、取消后迟到响应、撤权、404/409、定位返回、触屏、200% 放大和列表滚动恢复。脚注定义中的可读文字保留，定位仍按原始字节核对。补充常见属性及审计中文，调整窄屏价格、下拉边框和引文按钮。Chrome 严格布局检查 34 张，零横向溢出，人工抽看 390px 工作台与设置。
- 入口脚本从拆分前 639.77 kB（gzip 211.67）到 509.95 kB（gzip 167.13）。聊天页单独 68.21 kB，另有共享块，Vite 仍报告 500 kB 警告。最终 Edge 和 Chrome 从导航经自动登录到聊天面板出现分别 416、302 ms，首次工作台输入框出现 165、142 ms。单次观测包含脚本等待，不能推断首屏整体同比提升。

## 复验入口

以下命令各自退出 0。路径组合按每个文件单独运行。Edge 159.0.4402.55 为默认，指定 AEGISPI_BROWSER_EXE 为 Chrome 后复跑 search-interactions、workspace-and-memory 以及截图脚本，最终截图环境为 Chrome 159.0.8154.110。原始日志和截图仅留本机临时目录。

```text
npm.cmd run typecheck
npm.cmd run build --prefix web
node tests/suites/regression.ts --check-foundation
node tests/search/{wiki-index,wiki-references,wiki-http,wiki-refresh,wiki-window,wiki-terms,archive-window}.ts
node tests/inbox/{cognitive-pipeline,capture-batch,long-text-retry,delivery-browser}.ts
node tests/security/path-jail-and-trace.ts
node tests/wiki/proposal-http.ts
node tests/browser/{search-interactions,workspace-and-memory,sidebar,touch,governance-console}.ts
node tests/research/{comparison-browser,browser}.ts
node tests/browser/capture-search.ts --out <临时目录> --label after --strict
node evals/retrieval/development.ts
node evals/retrieval/scale.ts
node evals/retrieval/scale.ts --serial
```

首败保留。新增 72 页测试漏传时钟退出 1，补 Date.now 后通过。首轮 Edge 在刷新等待两条“已消化”时超时退出 1，补齐已消化与后续编译阶段的区分后原断言通过，未延长超时。一次截图脚本漏传 --out 退出 1，补齐参数重跑通过。分层、冻结及完整性通过。F 批仍须独立执行最终 Windows 全量、Linux、Docker 和恢复门禁。没有运行付费模型、正式 Vault 或历史 4313 实例。
