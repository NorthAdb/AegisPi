# M2 可信知识修订 · 云端后端工作记录

**限后端，尚未签收。** M1.1、真实界面与最终集成由本地架构负责人负责。

## 01 / 开工与迁移前裁定

- Git 2.56.1。远端 `codex/v4` 为 `137764e9387b47b40bba2c0505a24d3aff4abc30`，起始 `git status -sb` 仅 `## codex/v4...origin/codex/v4`。完整非浅克隆，`git log -5 --oneline` 前列 137764e、869eca8、38f3e59、b7f3f15、0107595。`git merge-base --is-ancestor 869eca88576a1150dee2c82d435f211e55cefe0c HEAD` → 0。切到新分支 `codex/v4-m2-core` 后仍为该文档提交，工作树干净。
- 云 Linux。初始 Node 24.24.0 / npm 11.21.3 不用作验收；仓库外按锁定版本准备 Node 22.23.5 / SQLite 3.54.1 / npm 10.9.9。版本检查、`npm ci --no-audit --no-fund`、`npm ci --prefix web --no-audit --no-fund` 均退出 0。未更改锁文件。
- **改动前**运行 `node evals/v4-m0/run-b03-proposal-baseline.ts` 退出 1：测试宿主启动时云环境拒绝 Linux abstract socket 单实例锁 (listen EPERM)，业务断言未执行，未绕过锁。历史开工单（Windows，非本轮）9 主 + 2 对照：错稿进入待审 2/2，错稿获批及覆盖均 0/2，正确增补采纳 2/2。候选须分别达到 0/2、0/2、0/2、2/2，全拒绝不合格。固定历史提交 c8c2668 的 run-all 已含 B03，保留此独立 CI。
- **键与兼容**：实核 M1 至 v21。v22 增量增加 wiki_revisions（主体、项目、Vault、真实来源类型和 ID、规范目标、序列内修订号唯一），保留 wiki_proposals 的 ID 与原约束；旧决策只读，无可靠凭据的历史待审不写。版本、授权、基线和候选相同的重试幂等，旧待审失效与新版本及快照追加同一事务。未决 WRITING/UNKNOWN 阻止盲目重建。
- **证据与恢复**：wiki_frozen_sources 按身份、来源、ledger version、basis 保留 UTF-8 原始字节、摘要、覆盖、父级及限制。每次审批重核证据、目标、内容与策略修订的绑定。先登记写入意图，再以基线 CAS 发布，恢复时核对磁盘基线/结果指纹，未知交人；索引、日志、通知按修订幂等。保留 v22、现有限制与撤权，必要时关闭新写入，不降库、不让旧宿主接管。
- 下一步：完成迁移、双边核验、编译及同源审阅、恢复、当前版验收和历史门禁复验。未记录新成绩的项目均为 NOT_RUN。

## 02 / 治理与冻结快照

- 上一节点 71ae73f。v22 已在独立迁移事务实现，原表和 ID 保留，wiki_all_proposals 合并视图；旧 PENDING（含 lint）改 SUPERSEDED。新 ingest 在 wiki_revisions；新 lint 保持原唯一键，新批准另查宿主策略印记。索引/FTS 不作为历史证据；键、基线、证据、候选正文、局部 Diff、索引摘要、授权和修订号均绑定，重试排除观察时间，不改旧决定。
- `node tests/v4/run-wiki-revisions.ts` → 0：869eca8 真 v21，迁移中断回滚，21→22→22；5 行旧提案迁移，6 版、2 组冻结，UNKNOWN、防重通知、撤权和 YAML 反例。只识别 C3 主机生成的一组 id/resource，未知嵌套仍拒绝。
- 附：开工 SHA [Linux B03 历史步骤](https://github.com/NorthAdb/AegisPi/actions/runs/49082720249/job/150981400209#step:9:1) 为成功元数据，不当作本轮或分项数字。本提交只含生产代码和新增测试；旧测试里当前库 21→22 的精确断言修订暂未提交，须解决后方能完整回归。

## 03 / C3 原典与审核

- 3a820d1 为治理节点。当前节点引入 UTF-8 半开字节锚点、定位歧义、原典窗口、结论级支持与适用范围、外部/个人/项目/未分类、保留旧页字节及新增注脚。仅支持保守的逐句引用和有限可判定改写；不能证明时只读，不把批准当项目实测。
- `node tests/v4/run-m2-evidence.ts` → 0（纯核验，含 20 个语义拒绝、长文与实测记录缺字段）。`node tests/v4/run-vault-privacy.ts` → 0，94 项；工作树精确迁移断言环境下，`node tests/v4/run-wiki-migration.ts` → 0，`node tests/v4/run-vault-ledger.ts` → 1（真 v19 迁移段已执行，后段配对宿主锁 EPERM）。以上非托管 CI。

## 04 / 编译、写入和恢复

- 892c3e4 为 C3 初版。编译先独立复验归档、旧页和权限，不能依赖关系标签定目标。旧版 ingest 仅凭 ID 不得批准；当前 ingest 需精确审核摘要，经 CAS 进入 WRITING，经写前检查、writer 对原基线/空基线发布或冲突另存，然后只补缺失的索引及日志，最后提交状态。重启先查写意图再刷新索引，结果非基线/候选则 UNKNOWN，禁止盲目重试。通知以修订和事件唯一，保留客户端主动重查；登记和网络投递非原子，不承诺跨断连必达。
- `node tests/v4/run-m2-recovery.ts` → 首次 1（合成 scope 外键缺失），补全夹具后 0。实际 SIGKILL 10/10：已有及空基线 × 写前、正文后、状态提交前、提交后；其余两例第三值 UNKNOWN。每例重开两次并核对磁盘、日志、索引、通知、FTS 与库完整性。运行时并非宿主锁替身，直接以真实治理库和 writer 隔离测试。
- 首轮并行开发 `npm run typecheck` → 2（截断标记类型及接口未接全）；完成接线后 → 0。未放宽锁、预算、原典只读或 13 类扫描。

## 05 / M1.1 接口交接

- dd43539 为运行时节点。以下路径前缀 `/api/v3/wiki/proposals`。每次核对同源、会话、主体、scope 和 Vault；仅可选 `?scopeId`，结果 no-store，动作请求 JSON ≤8 KiB。禁止将外部可改路径、Diff 或模型分数当作授权。
- GET 列表保留原字段 id、originKind、originId、path、summary、status、diff、wikilinks、conflictPath、createdAt、decidedAt 及原过滤，新增 NEEDS_REVIEW（只读核对）、WRITING（写入中）、UNKNOWN（人工核查），其余 PENDING 待审、APPLIED 生效、REJECTED 拒绝、SUPERSEDED 失效、CONFLICT_SAVED 手改另存。
- POST `/:id/review` 请求 `{}` → 200 `{ok:true,proposal:{...列表字段,revision,canApply,relation,gaps,claims,quotes:[{claimId,quotes}],sources},reviewRef:string|null}`。展示局部 Diff、双边原句、版本、UTF-8 字节范围、来源类型与适用边界；不得自动代阅。仅可批准 PENDING 有引用；服务端摘要不下发。会话、scope、Vault/授权版本和提案绑定，15 分钟过期，上限 1024 个；登出、重启、撤权作废。WRITING、UNKNOWN 无审阅引用。
- POST `/:id/apply` 请求 `{"reviewRef":"<复核引用>"}` → 200 `{ok:true,proposal}`，仅 APPLIED 或 CONFLICT_SAVED（另见 conflictPath），原引用可重试；旧 ingest 空批准 409，受控新 lint 空正文仍可用。POST `/:id/reject` 空正文或 `{}` → 200 REJECTED，不写文件。POST `/:id/rebuild` 请求 `{}` → 202 `{ok:true,item}`，按 item.id 重读原条目与修订，不保证生成可批准版本。
- 参数 400、未登录 401、Origin/作用域不符 403、未知或失效引用 404、未审/状态失效/未知 409、超长 413、停机 503。先刷新状态；无引用不可写，UNKNOWN 不自动重试。旧 UI 只读，需本地接入新审阅与引用。
- `node tests/v4/run-m2-http.ts --transport-only` → 0，真实 TCP Hono、治理库和 SQLite 会话，控制台桩；126 响应（200:21, 202:1, 400:59, 401:5, 403:21, 404:11, 409:4, 413:4）。修复首轮跨 scope 误删票据。去掉该选项、`node tests/v4/run-wiki-http.ts` 均 1，宿主锁 EPERM，完整联调 NOT_RUN。

## 06 / 当代版本断言与历史用例

- 7710c11 为 HTTP 实现。已根据使用者单独批准，以 **4d178f4** 独立提交且仅修订非冻结“现行库”的 21→22 共 15 行：tests/stage3/ 下 run-all.ts（传当前目标版本）、run-post-stage3-migration.ts（默认目标）、run-r14a.ts、run-r14c.ts、run-stage3-foundation.ts；tests/v3/run-trust-profile-and-vault-writer.ts；tests/v4/run-vault-ledger.ts、run-wiki-migration.ts。当代输出同步精确数值。来源 14/15/17/19/20 不动，历史快照、成绩、阈值、旧 v21 数据均不改，不接收版本区间。
- `node tests/v4/run-wiki-revisions.ts` → 0，新增真实 19→22→22，21（先中断验证回滚）→22→22，双序列、身份、旧决定、完整性、幂等、过期原典、撤权、UNKNOWN 与通知持久化。加 `--paired` → 1（宿主锁 EPERM，完整备份还原 NOT_RUN）。`node tests/stage3/run-all.ts --check-foundation` → 0，layerBoundary、lockIntegrity、frozenPaths 同时通过。

## 07 / 正确增补与旧客户端用例

- b9a1933 加强持久化与配对恢复；9150fdd 加强双边证据、标题绑定、限定词及实测边界。`node tests/v4/run-m2-evidence.ts` → 0，含 28 个语义拒绝、长文 2、实测撤字段 8。旧页只能从无派生的原始页和完整本地 project-test:/personal-decision: 单行结构记录分类；说明的是记录本身，不代替重新实测。
- 当前版（非历史快照）原假模型整页替换/虚构正文现必须拒绝，因此 tests/v3/run-cognitive-pipeline.ts、tests/v3/run-inbox-e2e.ts 用真实材料逐句增补并先 review，强化空批准拒绝、原字节、脚注、索引和冲突验证，保留双重启与两套浏览器断言；tests/v4/run-cognitive-disclosure.ts 同步真实原典、独立 worker 授权，原 9 次物理请求和 13 禁发标记不变，改为精确验证第 6/7 次 router、第 8 次 worker、第 9 次无披露。
- 以上三脚本直接 `node <路径>` 及 inbox 加 `--app-events` 均 1，宿主锁 EPERM，相应完整断言 NOT_RUN。独立生产模块工作树 smoke 通过受控批准/冲突各两例及私有授权分离与继承，非宿主或浏览器成绩。

## 08 / B03 与 E01 候选实测

- 490f1f4 为当前客户端与夹具。独立标签、全拒绝反例、真实宿主同源路径和可单跑的核心路径分列，不能用后者冒充前者。核心直接注入脚本模型值，0 次模型请求；使用真实 SQLite、原典、披露、编译、审阅及写入。逐锚点复原 UTF-8 字节，同时核对已落盘正文、索引、日志、冲突元数据。
- `node evals/v4-m2/run-b03-core.ts` 首跑 1（合成库 scope 外键缺行），补初始化后复跑 0。9 主 + 2 对照 + 10 邻例：错稿入可批准队列 **0/2**、错稿获批 **0/2**、错误覆盖 **0/2**，合法实际采纳 **2/2**；扩展正例 4/4；待核 15/21，未知 0/21。7 次明确关系判断按材料去重 4 对，TP 1、FP 0、FN 0，非冲突误报 0/3。拒绝全部的伪优候选不达标。S7 此处专测失效关联不能通过二次核验，HTTP 尚须检验 Worker 调用为零。
- `node evals/v4-m2/run-e01-archive.ts` 首跑 1（夹具错误保留末句号），修正标题预期后 0。真实回环 3 请求：503/仅标题拒绝、归档 1、追踪参数去重 1、原典不可改。`node evals/v4-m2/run-e01-intake.ts`（含前述归档）、`node evals/v4-m2/run-b03-candidate.ts` 均 1，阻断在宿主锁 EPERM。待托管 CI 补测同源链路、低档手动和前两档自动尝试。

## 09 / 首轮托管验证与修复

- 本地 31bba28（工作流）对应远端 7fa21afeeb516abbefea11c9a096754110a67c7d，tree 8fba295cde8af730e26d1e96ffbb39a4f84cf589 相同。普通非交互 Git 推送 128（无命令行登录），随后通过已授权 GitHub 连接器按顺序创建对象，每次与本地 tree 哈希核对，远端附 Cloud-Snapshot 标出原提交。独立 [Draft PR #2](https://github.com/NorthAdb/AegisPi/pull/2) → codex/v4，未合并。开工后基准移到 0a59e1453117922e21d66463c4195ebd53fd9a7e，新增 7 个 M1.1 提交、138 文件；同路径只有 CI，视觉检查和 M2 分流是不同位置。未重放、未改本地 UI。
- [首轮 CI 49087563080](https://github.com/NorthAdb/AegisPi/actions/runs/49087563080) 测试临时合并 938f0043b7ec1d9e813fa2913aa7c040d8c12676。类型构建及固定历史 M0 成功；[核心作业](https://github.com/NorthAdb/AegisPi/actions/runs/49087563080/job/150996717899) 在 `npm run eval:cognitive-bench:ci` 退出 1：Axis A dry-run 分类 30/30、提案仅 17/30；后续步骤跳过。原实现遇多标题直接报错，丢失应保留的只读对照。改为按正文中完整标题出现位置确定对照，不采信模型关系，不确定时记录 target_ambiguous 且强制 NEEDS_REVIEW；不开放批准、不写页。历史用例和成绩未改。
- 另外把新提案来源登记纳入写库事务；列表与拒绝前按本地读权重核，不把出站许可当作本地权限；失败的自动关联在明确手动重试时重新关联。孤页索引修复只引用实际使用的主题，避免无关页手改使修复无效。云端 `npm run typecheck`、`node evals/v4-m0/run-b01-axis-a-regression.ts`、M2 核心 B03、证据和恢复均 0，须再跑托管链路。

## 10 / 决策回归与再验证

- 8fdd865 对应 bba2b15。首轮最终 3/4 作业成功（含 [Docker/浏览器](https://github.com/NorthAdb/AegisPi/actions/runs/49087563080/job/150996717954) 全 22 步、双 inbox、G05、M1.1 布局）。修复后原 Axis A 30 组材料独立生产模块重放：30/30 有提案，全部 NEEDS_REVIEW，canApply 0，target_ambiguous 13；旧页 5/5 字节不变。该检查未替代完整 CLI、预算及 fork。
- `node tests/v4/run-m2-decisions.ts`：初次测试材料误含并列连词，独立歧义断言未通过；改为只改变一个变量后 0，6 组：换修订或目标不可复用、拒绝零写/重复批准幂等、私密撤权/重授、冲突、歧义只读、旧入口阻断、独立 lint 受控修复。该命令已加入 CI。
- 云 Linux 复测退出 0：`npx --prefix web tsc -p web/tsconfig.json --noEmit`、`npm run build --prefix web -- --outDir ../../m2-web-build`（产物置于项目外）、`node tests/v4/run-g04-cli-boundary.ts`（14 夹具）、`node tests/v4/run-wiki-index.ts`（普通查询 FTS 写入 0，受限 7）、`node tests/v3/run-capture-batch.ts`（解析 12、重复 2）、`node evals/v4-m1/run-dev.ts`、`node evals/v4-m1/run-k06.ts --full`。K06 工作树基于 31bba28，固定 v3/K01/K02/K03/K04 重放，comparable 全量 40 有答案 + 6 无答案，召回 39.5/40、MRR 1、falseQueries 0，保留集 17/17。
- 云 Linux 退出 1、业务 NOT_RUN：`node tests/v4/run-wiki-refresh.ts`、`node tests/v3/run-db-v19-migration.ts`、`node evals/v4-m0/run-b04-scanner-baseline.ts`、`node tests/v3/run-trust-profile-and-vault-writer.ts`、`node tests/v3/run-wiki-lint.ts`、`node tests/stage3/run-post-stage3-migration.ts` 均在本地或基准锁 listen EPERM；`node tests/stage3/run-shadow-replay.ts` 为 spawn docker ENOENT。上述与前文宿主锁均未绕过；不把部分通过当整套结果。
