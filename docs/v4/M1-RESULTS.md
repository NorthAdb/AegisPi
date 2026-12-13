# M1 分段实测

以 [交接单](M1-HANDOFF.md) 为判据。以下本机记录均为 Windows x64，Node 22.23.5、npm 10.9.9、SQLite 3.54.1，使用临时 Vault、合成资料和回环替身。未用真实模型。未列为通过的项目不能据此签收。

## C1 与首批 K05

独立检出 `c8c26684e178a10e90abd453521ff57b58657f19` 并用 `npm.cmd ci --offline` 安装。历史 `node evals/v4-m0/run-all.ts` 五套退出 0，`node tests/v3/run-trust-profile-and-vault-writer.ts` 退出 0。保留当时仅本地授权可发的反例，CI 用独立 historical-m0 作业复验。

[ADR-0011](../adr/0011-v4-vault-disclosure.md) 收紧披露。限制与父版本由治理库存储，私密许可按来源版本、目标、槽位与用途绑定。删除页头不能降级。无法确认的旧布尔档、可编辑的合成索引与日志不作模型输入。雷达从具备权限的主题重建线索。受限页仍可本地读取。设置只授权当前版本，撤销不能回收已发送字节。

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

## 暂停点与复跑

截至 `2331040`，查询仍会重建 FTS，尚无 C2 同源接口，不满足 M1 签收条件。[C1 首次 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49059269430) 的 Week 2 V02 在预期首次 503 前观测到 0 次请求。观察回调先于最后的同步发送检查，提前触发了撤权。修复 `1e39c0d` 将回调放在同步发起请求后，保留原门禁。Windows `node tests/week2/run-v02.ts` 退出 0，首次请求 1 次，撤权后重试 0 次。

[本分支 CI](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Acodex%2Fv4) 包含上述回归和 K01～K03 入口。继续开发时从 v20 接 K04，先在隔离数据检查 K05 第三行，再启用增量索引。K04 生产接入、C2、完整 K05、K06 保留集和 G05 验收均为 NOT_RUN。禁止将开发集成绩当作 K06 全量成绩。

[第二次 CI](https://github.com/NorthAdb/AegisPi/actions/runs/49060294972) 与 Windows 均复现了 K03 的 B04 正常 BOM 文档误隔离。恢复原严格 UTF-8 解码，扫描器仍检查正文零宽字符。原文件定位按文件字节数与解码后字节数之差校正，含 BOM、CRLF 与四字节字符的实查用例断言从字节 3 到原文件末尾。Windows `node tests/v4/run-wiki-window.ts`、`node evals/v4-m0/run-b04-scanner-baseline.ts`、`npm.cmd run typecheck` 和 `node tests/stage3/run-all.ts --check-foundation` 复跑退出 0，原扫描断言未变。
