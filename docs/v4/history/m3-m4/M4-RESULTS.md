# M4 · 显式关注与复查

<a id="m4-release"></a>
## 技术结论只属于受审原版

先有 [M3 阶段决定](M3-RESULTS.md#m3-release)，再有 [dd5d6634](https://github.com/NorthAdb/AegisPi/commit/dd5d66344349bd084b302ceef85ef77be0e1d51e) 的 [H01–H05 固定输入](../../../../evals/follow/acceptance-contract.json)。[独立审计](M4-AUDIT.md#m4-audit-result)和 [804d711d](https://github.com/NorthAdb/AegisPi/commit/804d711d2fd133d44013c53d885b50d3a727aeff) 仅放行受审 [98eb50db](https://github.com/NorthAdb/AegisPi/commit/98eb50db4dedbf38484e143cb363d8633c1bf106) 进入既有技术总审。

[原 CI 49200490543](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543) 首次 10/10，合测 `65061e804017318c7abe5456c53602b2f90f8de7`。旧四作业 107/107 步；两端 M3 20+51、M4 18+20，共 109/109 必跑命令退出 0。四包 816/816 图。另 7 项签收 M2 诊断中 6 项仍为减动焦点失败。以下是每端各自的分组结果：

| 组 | 原结果 | 核对 |
|---|---:|---|
| H01 | 7/7 | 显式创建，初次不提醒；同文、无关变化、回转、取消与重放 |
| H02 | 7/7 | 298 个判定：76 满足、22 未满足、200 未知；另拒绝 14 个非法规则，98 个字节定位。6 个跨层控制发出 2 条提醒，无误报 |
| H03 | 6/6 | 区分旧版本、缺原典、手改、过期和撤权。某些旧英文问句重建与历史不一致时，原报告保留，需新修订再关注 |
| H04 | 5/5 | 六类资产在只读、换模型、重建及恢复后均 6/6；故意缺原文的副本仅 5/6 |
| H05 | 6/6 | 普通、无史、有史合成 12/8/9 分钟，计维护后整体 +3、历史专项 −1 分钟。自然任务 0，真实收益 NOT_RUN |

C6 只核对获准条件，不自动改正式知识；数值、单位、范围按受限语法，单位或指标改变后数字相同不等同于同一事实。网页检查可在夜间执行。详见[操作说明](../../M4-USER-GUIDE.md)、[三臂记录方法](../../../../evals/follow/README.md)。

### API 合成示例

仅在隔离夹具中，按 `choices → preview → create` 核准来源和费用，再以 `{"watchId":"watch-demo","ruleVersion":1,"checkId":"check-01"}` 对 `/api/v3/watch/check` 发起同源检查。重复核对复用原检查 ID。失去授权不得用缓存恢复。见[完整请求与重试语义](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/M4-RESULTS.md#api-合成示例)、[宿主夹具](https://github.com/NorthAdb/AegisPi/blob/v4.0.0/tests/v4/m4-http-fixture.ts)。

[原始命令及环境](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4/retest-49200490543.json) · [完整图证索引](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4/visual-98eb50db4d.json) · [逐项结果和账本](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/M4-RESULTS.md#m4-release) · [复验步骤](../../../../tests/README.md)。
