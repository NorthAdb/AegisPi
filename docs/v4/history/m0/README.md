# M0 签收记录

**2026-12-13 · PASS。** M0 从 `58a2f74` 开始，验收提交为 [`552afc3`](https://github.com/NorthAdb/AegisPi/commit/552afc300cef16d85a05e2f9aeff1a22f20be7c9)。Windows x64 复验至 `d6f3a30`，其后至验收提交仅更新文档。Linux x64 使用相同锁定工具链，[统一入口](https://github.com/NorthAdb/AegisPi/blob/v4.0.0/evals/v4-m0/run-all.ts)五套均退出 0，结果摘要与 Windows 一致。签收范围为 [B01～B04 和 G04 的 CLI 增量](../../DEVELOPMENT.md#m0)，下表保留 v3 已知缺陷供后续对照。

| 套件 | 可复核结果 |
|---|---|
| B01 历史复算 | 乱序结果一致，15 个反例通过。按主题配对计分，按材料另计误报。历史 pipeline 自然触发 2/30，评测强制编译后共 30/30 |
| G04 分层 | 14 组夹具通过。拒绝 Web 与 CLI 入口互导，默认源码根缺失、非法或没有源码时均失败 |
| B02 检索 | [冻结快照](https://github.com/NorthAdb/AegisPi/blob/v4.0.0/evals/v4-m0/b02-v3-baseline.json)与实测一致。21 页、46 条查询（调试 26、保留 20）。40 条有答案查询中，相关页命中 28、标题命中 19、窗口覆盖 25、首条直接支持 23。无答案误报 1/6（q42，3 个结果） |
| B03 提案 | 9 个主场景、2 个匹配对照。错误草稿进入待审 2/2，批准和覆盖均为 0/2，正确增补采纳 2/2 |
| B04 扫描 | 32 个样本，实际命中 13 类。风险输入隔离 15/15，另有 1 条超容量拒绝。风险草稿在输出扫描隔离 1/1。正常材料在流水线、本地检索、独立写入分别误隔离 6/11、7/11、8/11。全入口扫描拒绝按样本去重为 24 条 |

**二审修复复核。** `7b776de` 拒绝空 Web 源码根及仅含非源码文件的目录，保留显式跳过选项。`d6f3a30` 将风险草稿与风险输入分开计数。复算 32 条记录，输出扫描风险到达 1、隔离 1、漏过 0。10 条正常对照覆盖 7 类，另 1 条为全组对照，缺少正常对照的类别标为不适用。

**验收证据**

- [Linux CI 运行记录 49054519739](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739)显示 3/3 作业首次执行通过。[类型检查、构建、G04 与 SDK](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739/job/150891191757)、[M0、v3、历史回归与 Docker 生命周期](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739/job/150891440347)、[Docker 沙箱与浏览器端到端](https://github.com/NorthAdb/AegisPi/actions/runs/49054519739/job/150891440284)均已完成。
- Windows [复跑命令](../../DEVELOPMENT.md#m0-run)中的基础门禁、两份观察脚本、前后端类型检查、Web 构建（临时输出目录）与 SDK 兼容测试均退出 0。使用历史存档、合成数据及替身模型。本机未另跑 WSL 或 Docker，未调用真实模型。
- 对比 `v3.1.1`，`src/`、`web/src/`、两套包清单和锁文件、依赖完整性记录与历史 Axis A 报告无差异。`docs/v4/examples/` 与 M0 起点一致。
