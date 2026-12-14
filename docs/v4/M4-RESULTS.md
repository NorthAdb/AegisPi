# M4 · 显式关注与复查

本阶段的**云端技术结论：通过，进入独立跨阶段总审**。复核 [第三候选及判据](#m4-release) 与 [已知限制](M4-USER-GUIDE.md)。合成演练不代表实际个人收益。这不是正式签收。

## 实现前登记

本阶段从 M3 云端技术放行提交 `e04c1c9c5c68ad38ec50216257be35290ea87500` 的干净全历史检出继续，已核对 M2 基线、M3 受审产品 `1c6623cbf703653dd3463a0ac1ad6aed0aef475f`、[审计记录](M3-AUDIT.md)与 [M3 技术结论](M3-RESULTS.md#m3-release)。不等同于正式签收。治理库 v23 起步。新检出 Node 22.23.5、内置 SQLite 3.54.1、npm 10.9.9；两套原锁 `npm ci --no-fund --no-audit`、`npm ci --prefix web --no-fund --no-audit` 退出 0。

[独立预期](../../evals/v4-m4/acceptance-contract.json) 已在产品实现前、先于本阶段迁移和脚本固定于 `dd5d66344349bd084b302ceef85ef77be0e1d51e`，Git blob `306cb090655067f0a2d001e51372bafe8516beca`，SHA-256 `256639f6995a79fb5b43dbcfc036f13ac70b5162da1c76094a779615eb10c324`。各组须连同相邻反例都满足。下面是固定时的状态，不是最终成绩。迁移、浏览器、既有门禁及总审另计。

| 编号 | 观察目标 | 组数 | 计划入口 | 初始 |
|---|---|---:|---|---|
| H01 | 显式关注、同源观测、独立事件与克制提醒 | 7 | `node tests/v4/run-m4-store.ts`、`node tests/v4/run-m4-runtime.ts`、`node tests/v4/run-m4-recovery.ts`、`node tests/v4/run-m4-browser.ts` | NOT_RUN |
| H02 | 条件须能从获准的完整原句逐项验证 | 7 | `node tests/v4/run-m4-evidence.ts`、`node tests/v4/run-m4-runtime.ts`、`node tests/v4/run-m4-browser.ts` | NOT_RUN |
| H03 | 能解释当时决定和今天差异，不把提醒当成事实更新 | 6 | `node tests/v4/run-m4-evidence.ts`、`node tests/v4/run-m4-runtime.ts`、`node tests/v4/run-m4-browser.ts` | NOT_RUN |
| H04 | 宿主资产不依赖执行引擎或索引为权威来源 | 5 | `node tests/v4/run-m4-assets.ts` | NOT_RUN |
| H05 | 独立隔离评测与真实收益明确分开 | 6 | `node evals/v4-m4/run-value.ts` | NOT_RUN |

### 旧行为，非新功能通过

在上述契约提交、业务源码仍为 M3 时，静态核对 `radar-scheduler.ts` 只在 `hash !== source.last_content_hash` 进入原网页哨兵，按绑定、来源与正文哈希去重；`sentinel.ts` 只核对候选字段和原句存在；`cognitive-store.ts` 的普通投递按 URL 或内容查重。以冻结 A/B 跨主体无关的合成输入，内存 SQLite + 实际存储和候选检查复现：同 URL 两次投递的 duplicate 依次为 false/true，原 A 保留；原提醒键公式对 A→B→A 只有 2 个键；伪“已达至少 4”配真实 2 核引文仍获原布尔判定为真。未请求外部网页或模型。键公式观察不是已运行调度的证明。两次临时脚本前置错误（未取 .db、未建临时 scope，退出 1）修正后以下命令退出 0。请在契约提交的隔离检出上复核：

```sh
node --input-type=module <<'M4_PRE'
import {openGovernanceDb} from './src/governance/db.ts';
import {createCognitiveStore} from './src/governance/cognitive-store.ts';
import {sha256Hex,canonicalJson} from './src/governance/canonical.ts';
import {readSentinelMatch} from './src/capabilities/cognitive/sentinel.ts';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {db:d}=openGovernanceDb(':memory:'), o={principalId:'none',scopeId:'test',vaultBinding:'v4'};const {A,B}=JSON.parse(readFileSync('evals/v4-m4/acceptance-contract.json','utf8')).fixtures;
d.prepare("INSERT INTO scopes(scope_id,scope_epoch,policy_version,allowed_principals_json) VALUES(?,1,1,?)").run(o.scopeId,JSON.stringify([o.principalId]));
const c=createCognitiveStore(d), model={matched:true,confidence:1,reason:'at least 4',evidenceQuote:A};
const req=x=>({url:'https://example.org/fixture',hash:sha256Hex(x),title:'A',text:x,kind:'url',now:1});const first=c.enqueue(o,req(A)), second=c.enqueue(o,req(B));
const version=d.prepare('pragma user_version').get().user_version;assert.equal(version,23);assert(second.duplicate);assert.equal(first.item.item_id,second.item.item_id);
const keys=[A,B,A].map(body=>sha256Hex(canonicalJson([o.vaultBinding,'demo',sha256Hex(body)])));assert.equal(new Set(keys).size,2);
const decision=readSentinelMatch(model,A);assert(decision.matched);
console.log(JSON.stringify({version,duplicates:[first.duplicate,second.duplicate],initialBodyRetained:second.item.capture_text===A,uniqueLegacyKeys:new Set(keys).size,observationCount:3,matchedByQuoteAlone:decision.matched}));d.close()
M4_PRE
```

因此，普通投递与原哨兵行为应保留，用户明确追踪的检查、正文快照、规则版本、变化事件与提醒需要分别记账。对未经证实的输入缺口采取保守结论，不能把所有变化都变成提醒。用户的个人收益无自然样本，**尚无证据，NOT_RUN**。

## 首个完整候选前：实现与线上待验项

> 2026-12-13 UTC。下述为开发期记录，不将尚未运行的托管作业或独立审计计成通过。操作、限制与关闭路径见 [使用说明](M4-USER-GUIDE.md)；红测提交、位置与相邻输入见 [自审记录](M4-AUDIT.md)。

### 对照与设计

- H01：原普通投递仍按 URL 等身份去重。显式关注由同一雷达入口调度，按主体、项目、绑定及许可代际隔离来源。治理库分存规则、冻结正文、版本、逐次检查和变化事件，待办去重同时约束归属、关注项、规则及事件。A→B→A 记录三次观察和两次变化；在“至少 4 核”、A=2、B=4 下只应提醒一次。首次明确基线不提醒，同一正文可以按实质新规则重新核对。修改或取消在途时，迟响应不可重新激活；重开不靠内存去重。
- H02：规则由宿主校验，模型只能建议引文。本地默认不走模型；另选模型时复核精确目标和费用上界，只有获准的当前网页正文参与外发，不能用原问题和决定补全结果。证据须在原句中明确主体、版本、范围、指标、方向所需数值与单位；歧义、额外未判定语境、截断与不完整输出不凑答案。HTML 另验正文角色，位置指向提取文本。原研究和哨兵语义不重写。
- H03：从获准的已采纳结论或用户明确指定的研究待查项出发，建链、检查、读历史、投递时都核对上游。URL 当下不可用、本地快照丢失、原页手改、需复验与无读取权分开。冻结指纹不符或当前授权不能证明，不能拿新页面补引文；修订仍走原始材料、Diff 和 CAS。没有从提醒直接写入知识、记忆或提案的通道。
- H04：单独登记原文、已采纳知识、决定、出处、报告和关注历史六类，另列在途。只在临时副本模拟执行库不可用、模型更换、重建派生索引、同源配对恢复和漏一原档。没有执行库的副本只能检查资产，不代替可恢复运行的配对。Vault 另行保存，不靠索引重建缺失原文。
- H05：独立临时库，不接生产授权或记忆。普通搜索与普通助手、无历史、有历史三臂在同一可比任务内记录，按独立参考判定，不把工具相同当作答案正确。合成 12/8/9 分钟，最后一臂含维护 3 分钟：普通参照毛省 6、新增 3、净 +3；无史参照毛省 2、新增 3、净 −1。每个比较只扣一次维护。合成计分不是使用收益，**自然重复任务 0 项，个人收益尚无证据，NOT_RUN**。[说明与模板](../../evals/v4-m4/README.md)。
- 同源入口：`POST /api/v3/watch/{options,choices,preview,create,receipt,list,detail,check,revise,cancel,locate}`。沿用宿主登录、来源和范围校验，正文上限 64 KiB，响应 no-store。经原有事件流失效刷新，不另起客户端调度。新页面保留在四个主视图内。

### 本地复核记录

云 Linux 隔离检出；Node 22.23.5、npm 10.9.9、SQLite 3.54.1。以下为同一开发代码集合的单命令结果；按 PR 实际检出重跑后才计入正式矩阵。

| 命令 | 本地退出 | 实测范围 |
|---|---:|---|
| `npm run typecheck`、`npm run typecheck --prefix web`、`node tests/stage3/run-all.ts --check-foundation` | 均 0 | 类型、分层、锁和冻结完整性 |
| `node tests/v4/run-m4-migration.ts` | 0 | 22→23→24→24，22→24 直升，空库 24→24，进程中断与冲突均保留 23。两类旧库核对 14/19 张表；保留预留 100、结算 37、旧提醒 1、已发布 1、在途及已完研究各 1 |
| `node tests/v4/run-m4-store.ts` | 0 | 3 组竞争、4 个独立 SIGKILL 断点各 2 次重开；跨代隔离、延迟确认、幂等和回转 |
| `node tests/v4/run-m4-evidence.ts` | 0 | H02 156+14，H03 原始授权、时间、缺失、隔离、范围等；无模型调用、无提醒 |
| `node tests/v4/run-m4-projection.ts` | 0 | 真实临时 Vault 和 SQLite，31 个计数断言、5 次回环读取、1 次合成模型尝试、1 次待办触发；不是双库宿主 |
| `node evals/v4-m4/run-value.ts`、`node evals/v4-m4/run-value.ts --stdin < evals/v4-m4/value-template.json` | 均 0 | 6 组含错误、退化与未评边界。另在只读开放本评测目录和 package.json 的 Node 权限模式执行，退出 0 |
| `node tests/v4/run-m3-evidence.ts`、`node tests/v4/run-m3-adapter.ts` | 均 0 | M3 合成 24/24，内存 SDK 17 次回环、101 条分页，200/199 预算边界分别 2/1；非全宿主 |
| `node tests/v4/run-m4-migration.ts --paired`、`node tests/v4/run-m4-assets.ts`、`node tests/v4/run-m4-materials.ts`、`node tests/v4/run-m4-browser.ts`、`node tests/v4/run-m4-runtime.ts`、`node tests/v4/run-m4-recovery.ts`、`node tests/v4/run-v4-integration.ts` | 各 1，环境阻断 | 工作区宿主在 `src/governance/lock.ts:67` 建锁 `listen EPERM`，相关业务断言未到。其他完整宿主脚本不可用相同环境作通过证据 |

### 托管复验入口及核算边界

新增只读矩阵使用本候选与 M3 受审检出，原各作业及其断言不替换。实际命令 `node tests/v4/run-m4-ci.ts --baseline <已构建的 M3 受审检出> --out <空证据目录>` 的版本断言、平台准备和浏览器按 [工作流](../../.github/workflows/ci.yml) 执行。脚本逐项记录实际检出、浏览器、退出和证据，不将比较版本成绩顶替候选。M4 两端计划 18/20 条，含同批 `node tests/v4/run-v4-integration.ts --views` 完整业务断言和 8 帧真实同源界面、`node tests/v4/run-m4-runtime.ts`、`node tests/v4/run-m4-recovery.ts`、迁移、H04、H05 和浏览器。单看脚本通过不代表图片已目检。原 M3 与历史门禁另计，不以 M4 结果替代。

治理库 v24 是 v23 之后的增量。中断和重复打开只保证已核的数据库边界；配对还原还要分别保留同代执行库、治理库和 Vault，并检查当前授权及账务。对在途任务和恢复副本，不因备份早于撤权或后续消费而声称已完成自动对账。没有授权或实测的真实账户、付费模型、个人 Vault、手机实体机、个人 Windows、真人审美及自然收益均不在本阶段合成结论中。

## 首个可审候选与退回

**受审的是 `9025483cafbe59b4a1c6b1d82082ef134a26af81`，不是放行版。** [首次 Actions 49145873559](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559) 测试 PR 合并检出 `15f43a367e7906472cc72b7e75f4596e2fefc394`，与分支同树 `962a69cef218137721ca55eba385ab4b716dc878`。M3 技术放行记录起新增 35 个提交、68 路径；相对 M3 产品算上审计档案共 40 个提交、120 路径。原始 [逐作业退出、平台、指标、对照、失败位置及工件摘要](evidence/M4/retest-49145873559.json) 是第 1 次运行，未挑选重试替代。实施者自查和非实施者复核分列于 [M4 审计](M4-AUDIT.md)。

| 项目 | 首次实测 | 首次判定 |
|---|---|---|
| 原四个作业 | 107/107 步（含 16 个准备、收尾、后置，65 个具名检查；不是 107 个程序退出码） | PASS |
| M3 回归 | Linux 20/20，[Windows 50/51](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559/job/151181278237)，仅候选 `node tests/stage3/run-r08c-web.ts` 第 137 行 `search_settings_write_failed`，26,458 ms 退出 1。其独立准备 29,611 ms，原前、后 25 s 探针 22,864/22,662、23,278/22,600 ms 均过，签收 M2 同机后测 115,329 ms 退出 0，其余六项旧版减动焦点对照仍 FAIL | Windows FAIL |
| 独立 Watchdog | [Linux 24.04](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559/job/151181278333) 21.776532 ms；同机后置签收 M2 11.337913 ms；[Windows 2022](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559/job/151181278108) 11.5885 ms。各 30 对，门槛 20 ms | Linux 候选 FAIL，不与签收或 Windows 相抵 |
| 新增综合作业 | [Linux 17/18，232/236 图](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559/job/151181278125)；[Windows 19/20，264/268 图](https://github.com/NorthAdb/AegisPi/actions/runs/49145873559/job/151181278157)。两者仅 `node tests/v4/run-v4-integration.ts --views` 退出 1，分别 27,540 / 16,575 ms | FAIL，首个错误在 pending，只有前 4/8 帧。从该点开始不计全链路通过 |

两端在同版上都实际完成 v22→23→24→24、v22→24、空库→24→24，中断及冲突留在 23；真实配对恢复保留旧结算 37 微美元，备份之后另 41 仅在独立回退副本，未自动补账。存储 4 个强杀点各重开两次，宿主 3 次强杀、6 次重开，唯一物理请求、待办与触发各 1。C6 的另一组同源测试实测普通去重一次、自动 6 次、明确许可模型 3 次、真实触发事件 3 次；M4 浏览器另为 8 次检查、1 待办、1 提醒触发、2 取消。H02 首集 156 条（34/13/109 满足/未达/未知，另 14 个非法规则）通过，独审新增的反证仍有误报，不能以原分代替。H04 最小 6 类恢复、缺 1 反例 5/6、在途不可续 1；H05 合成净 +3 与 −1、自然重复 0，实用收益 **NOT_RUN，尚无证据**。

该次 10 个作业最终 6/10。**退回，不作阶段放行；两端均有真实失败。** 后续仅用新检出复验原命令和增补控制，保留此版及其局限。

## 首轮退回项复现

固定反例、复现命令、修正提交及组件复验见 [M4 过程审计](M4-AUDIT.md#首轮退回后的复现与修复)。原预登记与首轮分母不变，新增检查另列。第二候选须在同一代码树完成双端 CI、图证核对和独立复审后方可判定。

## 第二个可审候选 · 2026-12-13 至 14 UTC

[分支提交 dd7eb316d466](https://github.com/NorthAdb/AegisPi/commit/dd7eb316d466f8fd6b3fb4e40e1208184c941cae)，实际 PR 合测 `5bf9a32e377e8a1bfe0ef32aa0d56eee72ed3cf2`，树 `771440f38874954e3d511c40520660fa12a74f59`。下文两次均用同一 SHA、命令、平台与门槛。固定工具链 Node 22.23.5 / npm 10.9.9 / SQLite 3.54.1，主作业 Ubuntu 26.04、Windows Server 2022，独立 Linux Watchdog 为 Ubuntu 24.04，均为托管 x64，不是个人设备。

### [初测 8/10，退回](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/attempts/1)

[命令、信号、版本、退出码和计分](evidence/M4/retest-49149326074-attempt-1.json) · [四个包、796/816 张实图索引](evidence/M4/visual-dd7eb316d4-attempt-1.json) · [本次 72 张 Linux 原图](evidence/M4/dd7eb316d4/)。M3 与 M4 四个封装作业共 108/109 个硬命令通过，另 7 项历史诊断 1 过 6 失败。独立 Watchdog 不在 109 个内。四个原作业 107/107 步（含准备与清理，65 个具名检查），不是 107 个独立命令。

- M4 [Linux 18/18](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151192336474) 与 [Windows 20/20](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151192336533)，分别 236/236、268/268 图。两端 `node tests/v4/run-v4-integration.ts --views` 实际 8/8 帧；4 件采集、重复识别 1、定位 4、中断 1、重开 2、批准写入 1、保留冲突 1、变更事件 2、提醒 1、额度耗尽 1、记忆写入 0。这里只是同批集成链复验，不替代后续独立总审。
- 每端 H02 298 条（76 满足 / 22 未达 / 200 未知），另 14 个非法规则，98 处 UTF-8 锚点。6 个跨层控制共 2 个待办、2 个提醒、6 次重放、误报 0。H03 增补 40/40；16 个事实身份控制 19 个事件、11 个提醒、4 个延迟确认、16 次重放、重复 0。投影 35 断言，两个方向各验证一次调度独立。H04 恢复 6/6、故意漏 1 件为 5/6，在途 1 不自动续。H05 合成净 +3 / −1 分钟，非个人成效。
- 三个浏览器实例（Linux Chrome、Windows Edge 和 Chrome）各 32/32 帧与 8 次复查、1 个待办、1 个提醒、2 次取消。夜间提示 5/5、缩放窄窗焦点 6/6、识别提示 2/2 与撤回 3/3 均过。
- M3 [Linux 20/20](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151192336584) 与 [Windows 50/51](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151192336570)。Windows 仅 M2 签收检出的 G05 严格截图失败：Edge 等 `[data-wiki-hit]` 20 s，`capture-g05-evidence.ts:496`，总耗时 27,935 ms 退出 1。仅 38/58；候选自身 58/58（11,242 ms，退出 0），研究 40/40，合计 136/156，配对未完成。属于**硬失败**，不同于历史减动焦点六红。两端各独立可见字形实测不补缺图。Windows R08C 候选 / 同机签收为 93,544 / 93,654 ms，均退出 0。
- [Linux Watchdog](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151192336469) 候选 30 对 p95 增量 **89.095048 ms > 20**，退出 1；签收 M2 同机后测在第 348 行先因 summary 预留 1≠0 退出 1，**未进入计时**，两者不是同一种失败。[Windows Watchdog](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151192336529) 30 对 13.7822 ms，新增模型请求 0。

### [同 SHA 仅重跑两个失败作业：9/10，仍退回](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/attempts/2)

[逐项映射、原始时延、第二次 Windows 收据及 156 张图摘要](evidence/M4/retest-49149326074-attempt-2.json)。另外八个作业沿用初测；新旧 ID 不同，但返回的步骤和日志逐字相同，各对保留一份日志摘要。历史分、M4 和 Linux M3 等都**没有再跑**。

1. [Windows M3](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151349547213) 硬命令 51/51；签收与候选严格截图均退出 0，10,236 / 10,006 ms，各自 58/58、两套旧探针均有效、独立可见字形通过，另研究 40/40。[本次 Windows 包](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/artifacts/16712290667) 与沿用的三个包合计 816/816，不将初测缺图补成通过。环境准备 18,251 ms，25 s 前置检查 11,151 / 11,186 ms，后置 10,924 / 10,909 ms，R08C 候选和签收 56,942 / 56,133 ms 均退出 0。六项签收旧减动焦点诊断仍失败；候选相关门禁通过。
2. [Linux Watchdog](https://github.com/NorthAdb/AegisPi/actions/runs/49149326074/job/151349547490) 候选 30 对、额外物理请求 0、p95 成对增量 **18.580432 ms，退出 0**。后置签收 M2 已通过原 348 行，进入计时并实跑 30 对；第 12、18 对分别增加 20.975178、22.833212 ms，第 29 小为 **20.975178 ms > 20**，第 371 行退出 1。初测的预留行异常与本次性能失败是两个独立观测。

同 SHA 的一次定向复验到此结束。虽然四个命令集合合计 109/109，独立 Watchdog 作业仍失败。不能用不同尝试中较好的数据拼接通过。技术决定：**第二候选未放行**。


<a id="m4-release"></a>
## 技术放行 · 2026-12-14 UTC

本次受审分支 [`98eb50db4dedbf38484e143cb363d8633c1bf106`](https://github.com/NorthAdb/AegisPi/commit/98eb50db4dedbf38484e143cb363d8633c1bf106)，[PR 实际合测 `65061e804017318c7abe5456c53602b2f90f8de7`](https://github.com/NorthAdb/AegisPi/commit/65061e804017318c7abe5456c53602b2f90f8de7)。两者无文件差异，受审树 `bb251fbe118f0de0c542914451681b6c4a9c39cc`。从已通过 M3 云端技术复审的产品 `1c6623cbf7` 到这里，[67 个提交、205 个路径](evidence/M4/m4-changes-98eb50db4d.json)，含阶段文档、120 个二进制证据文件；文本 +12,226/−123。与第二候选相比没有产品、判定、业务夹具或锁文件修改；除了证据和说明，只对新增的 Linux Watchdog 作业调整了双树准备顺序和主机观测。

[本次 Actions](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543) · [各作业步骤及命令原始收据](evidence/M4/retest-49200490543.json) · [四包、逐图尺寸、SHA-256 和持久文件对应](evidence/M4/visual-98eb50db4d.json) · [独审与退回记录](M4-AUDIT.md#m4-audit-result)。运行时均为托管 x64 虚拟机，Node 22.23.5、npm 10.9.9、SQLite 3.54.1。用例使用独立临时数据、合成文件、受控网页及模型替身；真实进程不是外部真实模型。

| 范围 | 本轮结果 | 如何复核 |
|---|---|---|
| 既有四项 | 107/107 步成功，其中 65 个具名检查 | `historicalSteps`、`scores`、`fts`、`shadowReplay`；固定历史 M0、B03 不是改成当前检出。历史场景负值保留。 |
| [Linux Watchdog](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/job/151356676284) | Ubuntu 24.04：候选 3.813762 ms，后测 M2 9.653493 ms | 两组原命令各跑一次，30 对的增量 p95 取第 29 小，硬限 20 ms，额外请求 0。先备依赖、再分别固定静置 10 s。 |
| [Windows Watchdog](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/job/151356676234) | Server 2022：18.799700 ms | 同一夹具、30 对、20 ms、额外请求 0；没有增设 Linux 对照步骤。 |
| [Linux M3](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/job/151356676219) | Ubuntu 26.04，20/20，156/156 图 | 签收 M2 对照，候选 R01–R06；[产物](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/artifacts/16712297653)。 |
| [Windows M3](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/job/151356676406) | Server 2022，51/51，156/156 图 | 另有签收版 7 诊断不计入硬命令，见下文；[产物](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/artifacts/16713152566)。 |
| [Linux M4](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/job/151356676370) | Ubuntu 26.04，18/18，236/236 图 | M3 产品/当前、H01–H05、演示 8 帧；[产物](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/artifacts/16712314196)。 |
| [Windows M4](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/job/151356676302) | Server 2022，20/20，268/268 图 | 独立 Edge、Chrome 关注与选材。演示使用 Edge；[产物](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/artifacts/16713240037)。 |

10 个作业全部成功（206 步成功、17 步平台互斥跳过）；四套业务及回归命令 109/109 退出 0，未把环境准备、既有四作业或独立 Watchdog 重复计入。前 10 条 M4 业务收据跨系统逐项一致，M3 的 52 条比较观察同值。各步按 `jobSteps` 保留实际状态。四包实际图像合计 816/816，不能当作 816 个独立测试用例。

[Linux 主机观测](evidence/M4/retest-49200490543.json) 的 `preparation.records` 保留两次固定静置的日志起点、采样时间、主机 CPU 累计值与三档负载。两次从命令回显到首次采样约 10.125 / 10.058 秒（包括外壳开销），全机 iowait 计数增量占比约 17.0% / 0.57%。这是环境旁证，不是单样本归因，不证明以往抖动已消除，也不补算签收版第二候选初测未得到的分位数。

Windows M3 与 M4 的框架准备分别 29280 / 30291 ms（仅环境初始化上限 90 s）；M3 原 25 s 检查分别为前置 18420 / 18507 ms、后置 18429 / 18491 ms。直接执行 `node tests/stage3/run-r08c-web.ts` 候选 93893、签收 95149 ms 均退出 0。不能据此声称全新进程冷启动可靠或 Windows 整份 Stage 3 `run-all.ts` 通过：本轮没有执行后者的整套串跑，其对子程序另有 90 s 外限，仍有超时风险。`--check-foundation` 不等于整套。

Windows M3 的原 G05 字体槽：before INVALID_EMPTY_CDP（空 8 槽）、after INVALID_EMPTY_CDP（空 8 槽）；Linux M3 两套均有效，独立可见字形双端均过。Windows M3 另保留签收 M2 的 R08C 对照通过及 **6 次已知原生减动焦点 FAIL**（两引擎各 G05、触摸与跟踪）。候选两引擎原生命令、显式减动、焦点恢复和不抢焦检查均通过。显式常规动效是签收与候选的触摸正控，不是再跑整份历史 G05。签收版的缺陷不曾改判为成功。

### 图证怎样读

- 本次在 [独立目录](evidence/M4/98eb50db4d/) 保存 Linux 原始 PNG 72 张：[四个主视图及预算变更前](evidence/M4/98eb50db4d/before/)、[后](evidence/M4/98eb50db4d/after/)各 10，[研究相关 12](evidence/M4/98eb50db4d/research/)、[关注 32](evidence/M4/98eb50db4d/maintenance/)、[同批全链路 8](evidence/M4/98eb50db4d/integration/)。前后比较以受审 M3 和当前检出为准。本轮 72 项中 25 个对应路径与第二候选字节相同。按本轮摘要去重有 64 份图像均由前端复核者直接目视，另 8 个路径核实为相同字节。Windows 等其余图位于有保留期的 Actions 包，索引本身不能还原原图。
- Linux Chrome 158.0.8127.0、Windows Edge 158.0.4370.61、Chrome 158.0.8127.108 均分别实跑 8 次关注检查、1 个待办、1 次触发、两次取消，另 6 组同名选材。夜间说明 5/5、短屏键盘焦点 6/6、动态编号 2/2、撤权退场 3/3。双页面以各自一条事件流复核，二次读取确实 404 后仍无旧记录；不是只看撤权截图。原 G05 采集器在 Linux M4 的前后两树各 8 槽均空，按 `INVALID_EMPTY_CDP` 记录；Windows M4 两树有效。另行实测两个宽度两检出的可见字形和轮廓，Linux Noto Sans CJK SC、Windows Microsoft YaHei UI 通过，不能把空槽写成有效。
- 专项页面第 4 次检查形成待办；同批演示第 3 次形成待办。两者分开。演示 [变化](evidence/M4/98eb50db4d/integration/change-1280x800-light.png) 以新旧值居中，顶部露出的 3.6 是旧页辅引；本次关注的是 3.7，可用同一尾码比对[取消状态](evidence/M4/98eb50db4d/integration/cancelled-1280x800-light.png)。部分窄屏是可滚动视口，并非全文。M2 路径等取实际运行日 12 月 14 日，研究及关注的宿主测试时钟从模拟次日 12 月 15 日 06:00 UTC 起，并非跨日实等或真人使用时间线。
- Windows M3 的 `18-budget` 预算页双宽双主题有 67 px 纵向滚动差；对齐后的共同视域，手机两图无像素差，桌面只剩合成任务 ID。账面 8.640432 + 0.36 + 0.36 = 9.360432，可用 26.639568。两端 M3 的 `14-review` 同时有待审与已存冲突副本，默认首选可能不同；只比较布局，不作同态像素证明。待审与冲突正文分别由同批演示精确核对。

### H01–H05 最终技术核对

下列为每个托管系统独立验证的分组，不将两个平台相加、不将子断言当成新分母。完整固定输入、独立预期和反例见[契约](../../evals/v4-m4/acceptance-contract.json)，实际命令、费用和退出值按 `m4[].commands` 查，执行环境与目录见[复验入口](../../tests/README.md#v4-m4-关注与复查以及跨阶段总审)。

| 组 | 预登记判断 | 实际证据与限制 |
|---|---|---|
| H01 7/7 | 显式、观测、回转、幂等、停止、中断、调度 | `store / runtime / recovery / projection / browser`。初建不主动检查。A→A→无关变动→B→B 五个检查、三版正文、两次变化，一次提醒；独立 A→B→A 为 3/2/1，若再到 B 可另提醒。普通同 URL 投递去重 1，原档不变。三组并发；调度与旧队列双向独立，撤回、重放及中断见下表。 |
| H02 7/7 | 数值、单位、候选、JSON 围栏、改规则、范围、外发 | `evidence / runtime / store`。298 项结果 76/22/200（满足/未达/未知），另 14 个非法规则、98 处字节定位。6 次跨层控制涉及 2 待办、2 提醒、6 重放、0 错报；16 个存储身份控制 19 事件、11 个提醒、4 个迟确认、16 重放、0 重复；不把各组样本相加。模型只能建议引文，不能覆盖 2 核未达阈值；出站只给核准的本次正文。 |
| H03 6/6 | 前提、精确依赖、原证据可用性、变更、撤权、只读 | `evidence / projection / runtime / browser`。Wiki 结论 3、历史 2、手改 2、过期 1、缺失 4、撤权 4、研究 3、无关 1、后续合法增补 1、范围 8；另英文问句控制 40。投影 35 断言。审批后旧源、今日观测、规则和通知分开；改页只能回到原采集条目的独立 E06。 |
| H04 5/5 | 先列清单、无执行库、切换模型、重建、恢复 | `assets`。原文、已采纳知识、决定、出处、报告、观察历史各对应独立预期。只读、切换、重建、配对恢复各 6/6；丢失 `capture/source.md` 的反例 5/6，影响出处、报告和观察历史，三项受影响不等于另丢三件。无引擎时 1 个在途项不可续、拒绝配对、续跑 0。两个替身 4/1 次请求；重建后索引文档、块、全文检索行数为 1/4/4，未恢复旧授权。 |
| H05 6/6 | 成对、同口径、质量、各状态、隔离、使用证据不足 | `evals/v4-m4/run-value.ts`。三臂均为合成演练，耗时 12/8/9 分钟；准备/审阅/纠错/维护为 5/5/2/0、3/4/1/0、2/3/1/3。纠正次数 2/1/1，误扰 0/0/1，有效引用各 2/3，覆盖各 2/3，复用次数 0/0/1，改变决定 0/1/1。实际请求、缓存、付费、正式副作用均 0。整体净 +3 分钟；历史对照净 −1。工具相同但答错、相邻题退化、无独立参考的未评、拒绝、失败、阻断与未执行不混算。**自然重复任务数 0，个人收益尚无证据，NOT_RUN。** |

### C6 状态、费用与中断对账

| 场景 | 可复核的状态变化及不变量 |
|---|---|
| 同源检查 | 13 次检查，含 6 次调度；7 次本地完成，不扣模型费。首组依次 `baseline / unchanged / unmet / met / unchanged`，实际五次网页读取，重复回执不增加读取。建基线的达标状态与后续达标变化分开。 |
| 实质改规则 | 同文 2 核，把至少 4 改为至少 2，产生一次规则变化提醒；重复、同事实命中、仅改间隔不重复。超期提示不等同于事实被推翻；证据未知时不改写为真。 |
| 可选模型 | 同源专项 3 次获准替身调用，每次独立预留上界 100、实结 60 微美元，合计 180。目标错配等 4 项阻断；日额只剩 99 时返回未知且无新增模型请求，撤销披露后下次到期无新增读取。5 次取消、2 个迟到控制、1 个撤权；这一专项合计待办 3、真实触发事件 3。 |
| 物理请求在途强杀 | 启动后已见 1 次物理请求、预留 100。重开两次，原回执仍只有 1 次，`interrupted/host_interrupted`，未核清 1，暂留及保守合计仍 100，不推断已扣费或免费，版本、待办、提醒均不新增。 |
| 已提交待办、尚未触发时强杀 | 重开两次：变化/待办/触发为 1/1/0，原待办 ID 不变；等原定时器实际触发后才记 1/1/1。触发不等同外部送达或已读。 |
| 触发后强杀 | 再开两次、旧检查与旧回执重放、取消后唤醒仍为 1/1/1。此宿主专项合计 3 个强杀点、6 次重开、6 次回放；存储断点另为 4 个点各重开两次。 |
| v24 升级和配对 | 独立脚本核实 v22→23→24→24、v22→24、空库→24→24；中断或冲突回滚保留 23。两组旧表各 14、19 张、已完成与在途各 1、暂留 100、结算 37 微美元、旧提醒 1 均有核对。真实配对恢复保留原 37，备份后另 41 仅在回退副本，**不会自动补账**。当前撤权不被旧授权覆盖；Vault 的手改不被配对恢复抹去。 |


### API 合成示例

以 [受控夹具](../../tests/v4/m4-http-fixture.ts) 为准，不对真实网址、模型或项目执行下列例子。已登录、获准的同源页面按顺序向 `/api/v3/watch/` 下各项 POST JSON。示例 ID、保留域名和回执都只是占位；实际 `origin` 从 `choices` 返回的获准项取值，不能靠拼写标识越过授权。

1. `choices` 传 `{"proposalId":"proposal-demo"}`。把选中项的来源交给 `preview`，如 `{"origin":{"kind":"wiki","proposalId":"proposal-demo","claimId":"claim-demo"}}`。研究分支则用 `{"origin":{"kind":"research","taskId":"task-demo","revision":1,"gapIndex":1}}`，索引从 0 开始，指向当前修订实际的 `nextChecks`，不等同于报告的 `gaps` 序号。
2. 先检查 `decision` 的原句、版本、适用范围和缺口。用户明确确认来源、规则、频率后才向 `create` 发送：

```json
{
  "receipt": "example-create-01",
  "origin": {"kind":"wiki","proposalId":"proposal-demo","claimId":"claim-demo"},
  "url": "https://example.org/fixture",
  "rule": {"subject":"Cobalt 3.7","scope":"Linux","metric":"CPU","operator":"gte","threshold":4,"unit":"核"},
  "intervalMinutes": 1,
  "reviewAt": null,
  "quoteTarget": null
}
```

3. 此例不要求模型建议，仍需允许读取该指定网页。另选模型时先核对 `options` 返回的实际目标和单次费用上界，用户同意后原样传目标，不接受端点覆盖。创建丢回执用 `receipt` 查询 `{"receipt":"example-create-01"}`，不要另发新意图。
4. `check` 传 `{"watchId":"watch-demo","ruleVersion":1,"checkId":"check-01"}`。同一检查重放使用同一 ID；下一次新检查用新 ID。只改阈值时向 `revise` 传原 `watchId`、现 `ruleVersion`、修改后的**完整** `rule`、`intervalMinutes` 和 `reviewAt`。以返回的最新版本为准，不重用旧检查结果。
5. `detail` 传 `{"watchId":"watch-demo"}`，继续读历史时可带 `before`。在仍有读取权时，`locate` 传 `{"watchId":"watch-demo","checkId":"check-01"}`。取消用 `cancel` 传 `{"watchId":"watch-demo","ruleVersion":2}`（仅示意目前确为第 2 版）；失效时先核对详情，不盲重试。


### 本阶段结论

在以上明确边界下，独立复审同意，交付侧记录 M4 **技术通过**。证据取自 [受审版本](https://github.com/NorthAdb/AegisPi/commit/98eb50db4dedbf38484e143cb363d8633c1bf106)，账本及原图索引固化至 [证据提交](https://github.com/NorthAdb/AegisPi/commit/e2be9e1a7a50915aa0d68664dfd469207cc28043)。接下来在相同产品树上进行独立集成总审，核实从合成原档、研究、修订、关注到取消的完整证据。若实际使用、正式评审、旧版本兼容或后续 CI 有不同结果，应单独记录，不以当前结论覆盖。
