# M4 · 显式关注与复查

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
