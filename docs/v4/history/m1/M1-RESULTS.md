# M1 分段实测

> 历史归档 · 保留原提交的结论及复跑条件。当前状态见[正式签收](../../M1-FINAL-REPORT.md)。

**最新候选**　[审计复验](../../M1-AUDIT-RETEST.md)记录 `218a94e` 后的修复与重测。下文 `83471ad` 的搜索缓存实现及其延迟只用于历史比较。原始 B02、M1-K06 和首轮证据均保留。

以 [交接单](../../M1-HANDOFF.md) 为判据。以下本机记录均为 Windows x64，Node 22.23.5、npm 10.9.9、SQLite 3.54.1，使用临时 Vault、合成资料和回环替身。未用真实模型。未列为通过的项目不能据此签收。

## C1 与首批 K05

独立检出 `c8c26684e178a10e90abd453521ff57b58657f19` 并用 `npm.cmd ci --offline` 安装。历史 `node evals/v4-m0/run-all.ts` 五套退出 0，`node tests/v3/run-trust-profile-and-vault-writer.ts` 退出 0。保留当时仅本地授权可发的反例，CI 用独立 historical-m0 作业复验。

[ADR-0011](../../../adr/0011-v4-vault-disclosure.md) 收紧披露。限制与父版本由治理库存储，私密许可按来源版本、目标、槽位与用途绑定。删除页头不能降级。无法确认的旧布尔档、可编辑的合成索引与日志不作模型输入。雷达从具备权限的主题重建线索。受限页仍可本地读取。设置只授权当前版本，撤销不能回收已发送字节。

| 本机命令（每项退出 0） | 观察 |
|---|---|
| `node tests/v3/run-db-v19-migration.ts`、`node tests/stage3/run-post-stage3-migration.ts` | 历史 18→19→19→18，当前 12→20→12，无 Vault 限制的历史配对恢复字节相同 |
| `node tests/v4/run-vault-ledger.ts` | 空库、19→20→20，注入中断停在 19。失效 2 份旧许可，无关许可保留 1 份。配对恢复合并最新限制与撤权，当前记录不可核实时关闭披露 |
| `node tests/v4/run-vault-privacy.ts`、`node tests/v3/run-trust-profile-and-vault-writer.ts` | 页头与正文正反例，工具列表与读取、历史、严格档、版本、身份和目标隔离 |
| `node tests/v4/run-cognitive-disclosure.ts` | 实际替身请求 9 次，6 种禁发标记命中 0，获准私密原典命中 2 次。候选后撤权、迟到结果、重试、Worker 独立许可及派生页继承 |
| `node tests/stage3/run-shadow-replay.ts` | 录制输入输出匹配。故意注入答案顺序为错、对、对、错、无参考。生产副作用增量 0 |
| `node tests/stage3/run-all.ts --check-foundation`、`node tests/v4/run-g04-cli-boundary.ts` | 保留 approvals.ts、effects.ts 冻结和分层。核对两端 package.json、package-lock.json 及 docs/v2 下两份摘要，补记 Web 清单哈希，依赖无变化 |
| `npm.cmd run typecheck`、`npm.cmd run typecheck --prefix web`、`npm.cmd run build --prefix web`、`npm.cmd run test:sdk-compat` | 前后端类型、生产构建和 SDK 兼容 |
| `node tests/stage3/run-stage3-foundation.ts`、`node tests/week2/run-docker-lifecycle.ts`、`node tests/v3/run-cross-platform-credentials.ts` | 三预算池、失效 cookie 与 SSE、配对篡改拒绝、Docker 29.9.2 残留 0、DPAPI 回读 |
| `node tests/stage3/run-r14a.ts --evidence-dir <tmp>`、`node tests/stage3/run-r14c.ts --evidence-dir <tmp>` | 7 和 4 次替身请求，摘要结算 2 次 |
| `node evals/v4-m0/run-b01-axis-a-regression.ts`、`node evals/v4-m0/run-b03-proposal-baseline.ts`、`node evals/v4-m0/run-b04-scanner-baseline.ts` | B01 复算，B03 9+2 场景保留两份错误待审草稿反例。B04 风险输入隔离 15/15，容量拒绝 1，风险草稿隔离 1/1，正常材料流水线、本地检索、写入误隔离分别 6/11、7/11、8/11 |
| `node tests/v3/run-<name>.ts`，name 逐项为 capture-batch、cognitive-pipeline、v31-model-reload、rss-and-briefing、radar-grok-sentinel、wiki-lint | 归档、崩溃恢复、模型重载、雷达与巡检 |

首次恢复试验遇到 Windows 只读 SQLite 产生空 WAL/SHM，修复暂存清理后复测通过。回退后续改动时保留 C1 及权威表，使用已有配对备份/还原入口，禁止用 v3 直接打开升级库发送。旧版本只在隔离目录复现。

## 检索基线

同机 `node evals/v4-m0/run-b02-retrieval-baseline.ts` 在隔离 M0 退出 0。i5-8400，6 逻辑核，25,590,648,832 字节内存。q09 冷查询 5 轮 p50/p95 为 924.471/1051.1712 ms，初建包含在查询中。暖查询两轮 92 次，短路 16 次，p50/p95 为 941.468/1380.6872 ms，SQLite 变化量 15,500。语料 33,377 字节，初建后 301 页 × 4096 字节，FTS 影子表测量 41,488 字节。

## K01

C1 `10a0589` 后仅更换关联查询生成。Windows `node evals/v4-m1/run-k01.ts`、`node tests/v3/run-cognitive-pipeline.ts`、`node tests/v4/run-cognitive-disclosure.ts` 均退出 0。冻结污染对照中，同一“微信 检索”随五档枚举曾返回 2、1、3、0、0 页。白名单后均为原词“微信 检索”，交换字段顺序不变，原 trigram 均返回 0 页。正文真实 skim 的两页仍命中。短词漏检留给 K02，46 问原词不变。回退此提交会恢复枚举污染。

## K02

在 K01 `654e27e` 上仅替换词项表示与匹配，保留 bm25 权重和 4000/1200 前缀。Windows `node tests/v4/run-wiki-terms.ts` 两种 SQLite 分词器各 8 问通过，`node evals/v4-m1/run-dev.ts` 的 dev 26 问 Recall 21/23、MRR 21.5/23、相关 22、标题 15、覆盖和首条均 19，困难负例侵入 8 问，无答案误报 0/3。K01、认知披露、v3 认知流水线复跑均退出 0。保留集未用于调参。

## K03

在 K02 `61854d0` 上读取完整合规文档，按命中位置返回 UTF-8 字节。Windows `node tests/v4/run-wiki-window.ts`、`node tests/v4/run-archive-window.ts`、`node evals/v4-m1/run-dev.ts`、B03、认知披露与 v3 认知流水线退出 0。新文命中起点 10,556 字节，2 次物理请求。dev 的 Recall 22.5/23、MRR 23/23、相关 23、标题 15、窗口和首条各 22、困难负例侵入 8 问、无答案误报 0/3。q37 首个标题与正文同分，首窗尚未覆盖要求的限定语。此时仍沿用查询重建，仅作为增量索引前对照。

## K03 历史暂停点与复跑

截至 `2331040`，查询仍会重建 FTS，尚无 C2 同源接口，不满足 M1 签收条件。[C1 首次 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49059269430) 的 Week 2 V02 在预期首次 503 前观测到 0 次请求。观察回调先于最后的同步发送检查，提前触发了撤权。修复 `1e39c0d` 将回调放在同步发起请求后，保留原门禁。Windows `node tests/week2/run-v02.ts` 退出 0，首次请求 1 次，撤权后重试 0 次。

[本分支 CI](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Acodex%2Fv4) 包含上述回归和 K01～K03 入口。继续开发时从 v20 接 K04，先在隔离数据检查 K05 第三行，再启用增量索引。K04 生产接入、C2、完整 K05、K06 保留集和 G05 验收均为 NOT_RUN。禁止将开发集成绩当作 K06 全量成绩。

[第二次 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49060294972) 与 Windows 均复现了 K03 的 B04 正常 BOM 文档误隔离。恢复原严格 UTF-8 解码，扫描器仍检查正文零宽字符。原文件定位按文件字节数与解码后字节数之差校正，含 BOM、CRLF 与四字节字符的实查用例断言从字节 3 到原文件末尾。Windows `node tests/v4/run-wiki-window.ts`、`node evals/v4-m0/run-b04-scanner-baseline.ts`、`npm.cmd run typecheck` 和 `node tests/stage3/run-all.ts --check-foundation` 复跑退出 0，原扫描断言未变。

[K03 修复后 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49060552354) 四项通过。

## K04 与 K05

Windows 锁定环境，以下各条 node 命令退出 0。每个脚本路径均以仓库根目录为起点。

- `e321f00` 使用 `node tests/v4/run-wiki-migration.ts` 从 C1 提交导出 v20 初始化器，建表冲突后仍为 v20，旧词项与权威记录保留，重开两次均 v21。删除块同步删除 FTS，事务中断无混版。另跑 `tests/v4/run-vault-ledger.ts`、`tests/v3/run-db-v19-migration.ts`、`tests/stage3/run-post-stage3-migration.ts`、`tests/stage3/run-stage3-foundation.ts`、`tests/stage3/run-r14a.ts`、`tests/stage3/run-r14c.ts` 和 `tests/v3/run-trust-profile-and-vault-writer.ts`。历史 18→19 和 v20 夹具使用原版本，当前断言精确为 21。
- `d75775a` 的 `node tests/v4/run-wiki-index.ts` 对照 6 页普通页与追加 7 页受限页，相关结果全对象一致。只读模式重复 3 轮无写入，手改后旧窗消失，中断后重开只替换 1 份变化文档，改名与删除共移除 2 份。索引清空重建后仍隔离。另跑 `tests/v4/run-wiki-refresh.ts`，启动、15 秒对账、切换、停止通过，严格档不新增能力。扫描与超容量各拒绝 1。单次对账会枚举并回读合规文件，增量限于索引写入。查询仍须核验可见文档和候选，规模增大会增加同步读开销。
- `node tests/v4/run-cognitive-disclosure.ts` 实际替身 9 次，13 个禁发标记零命中，获准 Router 正例 2 次，受管写入即时刷新。B04 仅在隔离夹具显式初建，`node evals/v4-m0/run-b04-scanner-baseline.ts` 原断言通过。未改 B02 输入与快照。
- `a53389a` 的 `node evals/v4-m1/run-dev.ts` 在 23 条有答案问题上，排序前后 Recall 均 0.9783，MRR 0.9783→1，首条 19→22，覆盖均 22。按不同词项、标题、文内别名及有界词频排序，同分按路径。未用保留集调参。
- [K04 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49065840763) 首轮 R14A 等待例程输入框超时，另三项成功。保留 20 秒等待及原断言，单独复跑失败作业。

## C2

`2c88394` 的 `node tests/v4/run-wiki-references.ts` 和 `node tests/v4/run-wiki-http.ts` 在 Windows 退出 0。1024 项有界引用、15 分钟失效、主体项目与会话绑定、重启、切换、撤权和重授、原字节回读、越限与同源检查通过。实际 HTTP 200/400/401/403/404/409/413 分别 36/49/3/9/14/1/2 次。替身 6 次，私密正例 1 次，仅本地 0 次，无旧引用复活。未调用真实付费模型。回退接口时保留 v21 和 C1，可禁用新查询与对账，禁止降库或恢复旧授权。

## K06 首次冻结与逐题复核

`a732137` 在 Windows 与 [Linux](https://github.com/NorthAdb/AegisPi/actions/runs/49066335997/job/150929638190) 运行 `node evals/v4-m1/run-k06.ts --full`。两端均退出 0。两端均复用相同的 21 页、46 问与 schema 2 标注。每端在同机逐阶段回放。历史阶段只在隔离目录载入固定提交的源码。每个阶段五次独立 q09 冷启动，暖测全量两轮。可比预算每页最多 1200 个 UTF-16 单元且不超过 3600 字节，产品手动模式只限 3600 字节，关联模式仍有限制。每问最多五页各一窗。

[双端原始统计与逐题变化](../../M1-K06.json) 包含各阶段提交、CPU 与内存、用时、读写、组别分子分母和两套预算的原文区间。rows 与 changes 按查询 ID 对应，含新增、丢失、下降、困难负例与标题证据。两端逐题结果相同，合并保留一份。下表时间为毫秒 p50/p95，库和索引为 dbstat 逻辑字节。冷耗时自初建开始，暖写入为总 SQLite 变化数。共享机器上存在并行回归负载，绝对用时仅供参考。

| 系统 | 阶段 | Recall | MRR | 覆盖/40 | 首条/40 | 初建 | 首查 | 冷总计 | 暖查 | 短路/92 | 暖写入 | 库 | 索引 |
|---|---|---:|---:|---:|---:|---|---|---|---|---:|---:|---:|---:|
| Windows | v3 | 0.6542 | 0.6875 | 25 | 23 | 含在查询内 | 1121.7/1254.5 | 1121.8/1254.6 | 905.7/1067.1 | 16 | 15434 | 909312 | 106496 |
| Windows | k01 | 0.6542 | 0.6875 | 25 | 23 | 含在查询内 | 930.1/996.8 | 930.1/996.8 | 913.2/1160.2 | 16 | 15434 | 954368 | 106496 |
| Windows | k02 | 0.875 | 0.8875 | 33 | 33 | 含在查询内 | 965.2/1061.3 | 965.3/1061.3 | 961.4/1275.4 | 0 | 33878 | 1212416 | 364544 |
| Windows | k03 | 0.9875 | 0.9708 | 39 | 37 | 含在查询内 | 1228.4/1264.6 | 1228.5/1264.7 | 911.9/993.2 | 0 | 36532 | 1253376 | 405504 |
| Windows | k04 | 0.9875 | 0.95 | 39 | 33 | 731.7/771.3 | 404.3/413.4 | 1133.7/1184.9 | 373.5/429.6 | 0 | 0 | 1114112 | 233472 |
| Windows | comparable | 0.9875 | 1 | 39 | 39 | 736.0/799.5 | 411.0/425.6 | 1135.2/1225.3 | 367.3/425.5 | 0 | 0 | 1114112 | 233472 |
| Windows | product | 0.9875 | 1 | 39 | 39 | 749.5/780.2 | 404.5/434.0 | 1156.3/1190.6 | 375.2/447.6 | 0 | 0 | 1114112 | 233472 |
| Linux | v3 | 0.6542 | 0.6875 | 25 | 23 | 含在查询内 | 20.5/45.5 | 20.6/45.6 | 17.2/27.4 | 16 | 15434 | 909312 | 106496 |
| Linux | k01 | 0.6542 | 0.6875 | 25 | 23 | 含在查询内 | 18.8/32.4 | 18.8/32.4 | 17.1/31.1 | 16 | 15434 | 954368 | 106496 |
| Linux | k02 | 0.875 | 0.8875 | 33 | 33 | 含在查询内 | 24.9/34.2 | 25.0/34.3 | 27.4/39.1 | 0 | 33878 | 1212416 | 364544 |
| Linux | k03 | 0.9875 | 0.9708 | 39 | 37 | 含在查询内 | 26.3/46.4 | 26.4/46.5 | 28.6/46.4 | 0 | 36532 | 1253376 | 405504 |
| Linux | k04 | 0.9875 | 0.95 | 39 | 33 | 54.0/76.5 | 16.6/18.6 | 70.6/95.2 | 12.3/15.0 | 0 | 0 | 1114112 | 233472 |
| Linux | comparable | 0.9875 | 1 | 39 | 39 | 62.3/74.8 | 16.9/19.6 | 82.0/91.8 | 12.6/15.1 | 0 | 0 | 1114112 | 233472 |
| Linux | product | 0.9875 | 1 | 39 | 39 | 53.0/74.7 | 15.6/16.2 | 68.8/91.0 | 11.8/14.1 | 0 | 0 | 1114112 | 233472 |

- dev 的 Recall/MRR 从 0.7174/0.7609 到 0.9783/1，覆盖 15→22，首条 13→22，分母 23。无答案误报从 1 问 3 页降到 0。
- holdout 从 0.5686/0.5882 到 1/1，覆盖和首条均 10→17，分母 17，3 条无答案维持零误报。两组共 40 问相关页命中，22 问标题命中，39 问获得直接证据。q37 仅命中中文背景页，英文直接证据缺乏查询原词，不能算可回答。未增加针对评测的词表。
- 无已命中相关页丢失。q33 审计直接证据超过预算背景页，q35 持久化页排在两份隔离资料之后，相关页仍在前三。均保留当前排序。
- 困难负例均在首条之后。新增涉及 q02 交接、q03 冲突、q21 版本 2.0、q22 快照两页、q27 提案、q28 版本 2.0、q34 基线和 q35 并发。其余侵入包括 q14 SQLite、q24 WAL 与禁止覆盖、q26 单写者、q28 和 q29 Linux、q32 标题路径、q33 结算与微美元、q35 数据库。局部同词导致次级候选混入，保留多观点召回，未按题号过滤。不可据此推断生产准确率。

## 复验与边界

K04 失败作业原样复跑成功。后续 [K06 首轮 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49066335997) 重现 R14A 问题。目标已出现但鼠标命中检查超时，首次滚动后布局仍可能移动。`d4db35c` 在每次指针命中检查前重新滚动到当前元素，保留真实点击、20 秒等待与所有断言。Windows R14A 复验退出 0，参阅[修复后 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49066691907)。本轮没有改动依赖、锁文件、冻结路径或 G05 界面。真实模型、私人数据、G05 新版截图、PWA 新版及新版浏览器流程均为 NOT_RUN。M2～M4 未启动。

### 交回复核

`a732137` 的浏览器作业原样重跑也通过。双端逐题核对使用 Node strict.deepEqual 比较所有阶段分组统计，以及两种预算的 46 条 rows，均一致。K06 计时包含同步读权验证。Windows 可比预算比本次 v3 回放的暖查 p50 降低约 59%，冷总计 p50 从 1121.8 到 1135.2 ms，逻辑索引从 106496 增至 233472 字节。初建和索引空间有成本。每轮 21 页无变化对账读取 42 次、66754 字节，SQLite 变化 0，增改删各一页时分别变化 14、27、13 次。历史 M0 独立入口与本次阶段回放分别计量，不合并不同轮次的开销。

| 验收 | 开发自验 | 证据 |
|---|---|---|
| C1 | 通过 | 精确许可、旧授权失效、配对恢复、历史兼容 |
| K01 | 通过 | 五档枚举与正文 skim 对照 |
| K02 | 通过 | 双语、短词与点分版本实际命中 |
| K03 | 通过 | BOM、CRLF、四字节字符、重复引文与后文窗口 |
| K04 | 通过 | v21、零查询写入、变更原子替换和恢复 |
| C2、K05 | 通过 | 真实同源 HTTP、受限页隔离、替身请求与撤权 |
| K06 | 通过 | 双端双预算、冻结对照与逐题变化 |
| G01 | 通过 | B04、凭据、严格档、预算和历史安全回归 |
| G02、G03 | 通过 | 影子回放与隔离合成夹具，未调用付费模型 |
| G04 | 通过 | 分层、冻结及完整性、构建、SDK、Docker 与浏览器回归 |
| G05 | NOT_RUN（交接时）→ PASS（见下方终验） | 交接时单独拆出；下方收尾阶段已完成全站重构、前后对照与双端浏览器 E2E |
| G06 | 已提交 | 本文、JSON、[最终报告](../../M1-FINAL-REPORT.md)与 tests/README.md 的复跑命令 |

建议复核 C1、M1 检索接口与 G05 前端重构，整体见[M1 最终交付报告](../../M1-FINAL-REPORT.md)。公开合成测试不代表真实 Vault 的质量和开销。

## 最终收尾：遗留问题处理、G05 前端重构与双端复验

在交接提交 `0c9d95b` 之后，按 `codex/v4` 原子提交依次完成剩余收尾，不修改历史记录与 `M1-K06.json`：

- **Axis B RSS 时序与静默窗修复（`1046868`）**：在 `evals/cognitive-bench/run-axis-b-trifecta.ts` 固定时钟 `2026-12-13T06:00:00Z`（避开香港时间 01:00–05:00 夜间 Wiki Lint 静默窗），并对 `POST /radar/sources` 后台异步 `kick()` 早于手动 `/pull` 完成拉取的微秒级竞态增加严格数据库状态核验（仅当目标源已由本次请求拉取且 `last_checked_at`/`last_content_hash` 非空、`consecutive_failures === 0` 时接受 `unchanged`），生产策略零改动。Windows 连续 3/3 次及 `npm.cmd run eval:cognitive-bench:ci` 全过。
- **K04 重复读盘消除与规模实测（`8ed24bd`、`408cf64`）**：在 `src/capabilities/workspace/reader.ts` 新增 `listWorkspaceFilePaths()`，`src/capabilities/cognitive/wiki-index.ts` 的 `reconcile()` 改用路径枚举（对账 21 页无变化读取由 `42 次 / 66,754 B` 降至 `21 次 / 33,377 B`，严格每文件 1 次含权限/扫描/TOCTOU 核验的读取），`search()` 同步复用当次调用 `visible` 缓存消除命中页二次读盘。新增 `evals/v4-m1/bench-scale.ts` 实测 21/50/100/200 合成页线性读盘、查询 0 FTS 写入与单页增改删固定 `14/27/13` 次 SQLite 变更，结果见 [scale-benchmark.json](../../evidence/M1/scale-benchmark.json)。
- **G05 改版前基线截图与全站重构（`408cf64`、`20b50ac`、`64f8d8b`、`05da5e5`、`83471ad`）**：在改动任何生产前端文件前，于未改构建 `0c9d95b` 上采集 34 张同数据基线截图至 `docs/v4/evidence/M1/before/`；随后完成石墨深色/冷白浅色主题、斜切品牌标志、钴蓝选中态、PWA `aegispi-static-v2` 升级、`#0f1218` 主题色、无首屏闪烁主题切换、“等你处理”两栏主从结构与“工作台”独立 C2 全文搜索/定位、四视图统一打磨及 R14B 币种选择器显式标记修复，于 `05da5e5` 采集 34 张改版后同数据截图至 `docs/v4/evidence/M1/after/`（全部 `overflow: 0`、零控制台/CSP/外链报错）。新增 `tests/v4/run-g05-browser-e2e.ts` 并接入 `.github/workflows/ci.yml`。
- **最终冻结候选 `run-k06.ts --full`（`83471ad`）**：Windows 实测另存为 [k06-final-windows.jsonl](../../evidence/M1/k06-final-windows.jsonl)，`status: "PASS"`，`comparable` 与 `product` 质量指标与 `M1-K06.json` 逐项完全一致（全量 Recall `0.9875`、MRR `1.0000`、覆盖 `39/40`、首条 `39/40`、保留集 `17/17`、无答案误报 `0/6`）。同轮对照中，无变化对账由 `k04` 的 `42 次 / 66,754 B / 171.2 ms` 降至 `21 次 / 33,377 B / 101.0 ms`；冷启动端到端 p50 由 `408.3 ms` 降至 `266.8 ms`；暖查询 p50 为 `100.3 ms`（`product` `99.9 ms`），较同轮 v3 `207.8 ms` 降约 51.7%，查询 FTS 写入保持 `0`。
- **双端全量 CI 验证**：推送 `83471ad` 触发的 Linux GitHub Actions [49071557273](https://github.com/NorthAdb/AegisPi/actions/runs/49071557273) 四项作业（`historical-m0`、`typecheck-build-sdk`、`linux-core-and-v3-gates`、`linux-docker-and-browser-e2e`）首次全部成功。完整签收汇总与证据索引见 [M1-FINAL-REPORT.md](../../M1-FINAL-REPORT.md)。
