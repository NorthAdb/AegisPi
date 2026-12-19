# M2 可信知识修订 · 云端后端工作记录

**云端交接时的历史记录。** 以下提交、测试及 NOT_RUN 均对应当时的后端候选。后续独立审计、修复、合并、浏览器联调与签收见 [M2 最终报告](M2-FINAL-REPORT.md)。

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

## 11 / 修复后托管实测

[第二轮 Actions 49088060238](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238) 在 Linux 锁定工具链完成，**4/4 作业，103/103 步骤成功，无跳过**（含环境和清理步骤）。分支 [63b3a9fa584d3071bb06aabc8752bd640f4dda04](https://github.com/NorthAdb/AegisPi/commit/63b3a9fa584d3071bb06aabc8752bd640f4dda04) 与云端 190706399a1c40e1984a0d6696e5362812b2704c 对应相同 tree 7d293e87018769ac2275628578a24cb680344677；基准 0a59e1453117922e21d66463c4195ebd53fd9a7e，实际测试的是 GitHub 临时合并 803e7d7e4263b3d4f5050600a01f738e782d2a9c。仅验证，无实际合并。

- [旧 B03](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:11:1) 在 137764e 独立检出，[当前 B03](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:13:1) 经真实宿主、同源 HTTP、SQLite、Vault 和脚本模型替身完成，61 次替身请求，不是外部模型流量。错稿入待审 **2/2 → 0/2**，错误批准 **0/2 → 0/2**，错误覆盖旧页 **0/2 → 0/2**，合法增补采纳 **2/2 → 2/2**。当前例子分母仅 2，不能外推真实错误率。
- [E01～E07 核心门禁](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:14:1)、[配对备份恢复](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:16:1)、历史 B04、披露、K06、影子、Week 1/2、Stage 2、Stage 3 所列子集、Linux Docker/Chromium、双 inbox 和视觉门禁均通过。完整命令及作业链接见下表。本次为限定合成条件下后端证据，并非全产品签收。
- [从开工到受测代码的固定比较](https://github.com/NorthAdb/AegisPi/compare/137764e9387b47b40bba2c0505a24d3aff4abc30...63b3a9fa584d3071bb06aabc8752bd640f4dda04)。收尾只新增本记录的验证信息和脱敏 JSON；`git diff --name-status 63b3a9f HEAD` 应只见这两个路径。收尾提交自身 SHA 与整轮复验以 PR 最新检查为准，不用先前绿灯冒充后续 SHA。

### 可复核的分母

- 两个候选入口都保留全拒绝不得分的反例。共 21 个场景（原 9 主 + 2 匹配对照 + 10 邻例）；可批准中错稿 0/6，全部合法增补拒绝 0/4，UNKNOWN 0。7 次有标注的关系比较按材料去重为 4 对，TP 1、FP 0、FN 0，非冲突误报 0/3。
- 服务层直接注入替身值（0 请求）：NEEDS_REVIEW 15、APPLIED 4、CONFLICT_SAVED 1、SUPERSEDED 1。同源实测：NEEDS_REVIEW 14、APPLIED 4、CONFLICT_SAVED 1、NO_REVISION 1、PENDING 1。差异符合路径：无效引文在 HTTP 关联阶段即被拦截，未生成修订；撤销 scope 后请求返回 403，数据库保留旧待审，失权者不能查看或写入。服务层另验证策略轮换使旧批准 SUPERSEDED。**不能把 403 解读为删除旧记录**。
- E01 出版者请求 3、失败 2、五档重复命中 5/5；后三档自动编译 0，skim 显式编译 1，前两档自动各 1。v19/v21 真实迁移，v21 中断回滚、5 条旧记录、2 份冻结来源、配对还原 v22 后旧批准不可复用。HTTP 端到端替身请求 2、重复写 0；E06 6 组；E07 8 APPLIED + 2 UNKNOWN。

## 交付、集成及回退

**云端后端交付，待本地集成。** 不代表 M2 正式签收。以独立分支 [codex/v4-m2-core](https://github.com/NorthAdb/AegisPi/tree/codex/v4-m2-core) 和 [Draft PR #2](https://github.com/NorthAdb/AegisPi/pull/2) 为准；本地负责人审计后再决定是否合入。没有发布标签、自动合并或新增 M3/M4 功能。

### 复测口径

[云端核心复跑原始结构化证据](../../evidence/M2/cloud-services.json) 记录远端 63b3a9f 等价树，12 条独立 Linux 命令逐条退出 0；包含 21 行候选结果和 10 个 SIGKILL 边界。服务级模型值直接注入，不是宿主网络、真实模型或浏览器实测。以 Actions 的临时合并 SHA 为同源及 Docker 的独立证据，不把本机受阻的一次执行追记为通过。

| 用例 | 云 Linux 核心证据 | 集成检查 |
|---|---|---|
| E01 | 已归档、追踪参数去重、标题空文和 503 失败、原典不可改 | `node evals/v4-m2/run-e01-intake.ts` 对微信手动入口、五档、主动请求和替身实际调用计数 |
| E02 | 原始错稿两例均只读、批准 0、错误覆盖 0，改关系名不能另建同义页；正例 2/2 实际写入 | `node evals/v4-m2/run-b03-candidate.ts` 独立标注 9 主 + 2 对照 + 10 邻例，保留拒绝全部反例 |
| E03 | 两处相反原句按同版同平台配对；不同范围、旧依据缺失、重复句与条件不全分列。冲突对样本很小，不外推总体质量 | 同上，检查双边引文和字段，而非只核对模型关系 |
| E04 | 旧页与原典分 basis 回读，首尾限定和引用窗口，超预算/不支持增删只读；逐项重建 UTF-8 锚点 | 同上，替身命中正文标记、尾部否定和无效关联零 Worker |
| E05 | `node tests/v4/run-m2-evidence.ts` 结论分类、本地记录缺口、外部声明不升级；正文脚注与旧页自定义字段 | 新页最小 type/sources；旧页原字节前缀及无关字段保留。无 L2 记忆写入 |
| E06 | `node tests/v4/run-m2-decisions.ts`、`node tests/v4/run-wiki-revisions.ts`：替换修订、重授、旧 ID、拒绝、重试、冲突和权限。受限冲突不可另存 | `node tests/v4/run-m2-http.ts`、`node tests/v4/run-wiki-revisions.ts --paired`、原披露/手改/浏览器门禁 |
| E07 | `node tests/v4/run-m2-recovery.ts` 强杀 10/10：核对目标、索引、日志、通知、FTS 和重启后完整性 | WRITING 只由宿主恢复。UNKNOWN 不重复写入，需人工核原文、索引、日志和冲突目录 |

### 本地接入要点

1. 先以临时副本验证成对备份与恢复，记录 M1.1 提交、治理库/运行时库标识、Vault 绑定和当前限制。另备份 Markdown Vault（含原典、Wiki、索引日志及冲突目录）；数据库配对备份不含这些文件。禁止把真实材料带入测试。用 Node 22.23.5 / SQLite 3.54.1 / npm 10.9.9 及 `npm ci`、`npm ci --prefix web` 重现工具链。
2. 按第 05 节接入：先获取列表，显式展开 `POST /api/v3/wiki/proposals/{id}/review`，在同一页面显示新旧原句、版本、范围与局部 Diff，用户决定后原样带回 reviewRef。客户端不持久化该引用，不能在后台代阅。会话更换、重建、重授、重启、超时后丢弃引用。重发时沿用同一 id 和引用，失败先重读；不可把历史状态当新批准。
3. 来源的 sourceId/versionId 是宿主不透明标识。sources 中 archived_body 指去掉宿主头的归档正文，wiki_file 是完整旧页；coverage 标 complete、extracted、truncated 或 unknown。按 claimId 对齐 quotes 与 claims，展示 appliesTo、origin、assessment、gaps、checkedAt；每个 anchor 的 [startByte,endByte) 按该表示的 UTF-8 字节解释，不当作 JavaScript 字符下标。assessment 中定位、关系、支持、适用性、判定者分栏，不将“相关”或“已批准”画成“已实测”。旧 ID 仍见于本地授权列表；不能把缺少证据的旧记录当作新审批。旧 UI 新 ingest 直接空批准的拒绝为有意变化，须本地适配。
4. 优先在可丢弃的 Vault 上，按本记录的命令重跑迁移、原典、双端浏览器和恢复案例。未复验项：Windows 原生与真实 Windows 浏览器、M1.1 接入新确认后的交互验收、真实账户/真实模型、完整人工自用与全量 Stage 3 线下验收均 **NOT_RUN**。完整 Stage 3 的本地复验入口为 `node tests/stage3/run-all.ts`，应先具备仓库规定的 Docker/Edge 及隔离夹具；Linux CI 子集不替代整套。
5. 若异常，先停新编译/批准，停止宿主并保全当前数据库对、Vault 和撤权状态。只回退 UI 或停用新写入，不降库，不把 v22 交给不识别限制的旧进程。确需从升级前备份恢复时先在副本核对数据库配对、身份、更新的限制和撤权，按最严合并；不能确认则禁披露、禁写。已发布页面的撤销也要另审 Diff，不自动逆向覆盖。CAS 末次检查与重命名仍非同一原子操作，无法保证对任意外部编辑器零竞争；事件登记与 SSE 非原子，以持久状态及重连刷新为准。

### 托管 Linux 门禁逐项核对

单命令步骤按 Actions 结果记录：成功（0）表示该命令完成且未报非零退出；失败保留任务原始返回。安装、镜像准备等组合步骤见各作业链接，不为内部子命令虚构退出码。历史 M0 单独固定 c8c2668；另一次旧 B03 单独固定 137764e。

| 作业 | 结论 | 已核对的测试命令 |
|---|---|---|
| [typecheck-build-sdk](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335) | success | [`npm run typecheck`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:6:1) 0<br>[`npx --prefix web tsc -p web/tsconfig.json --noEmit`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:7:1) 0<br>[`npm run build --prefix web`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:8:1) 0<br>[`node tests/stage3/run-all.ts --check-foundation`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:9:1) 0<br>[`node tests/v4/run-g04-cli-boundary.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:10:1) 0<br>[`npm run test:sdk-compat`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:11:1) 0<br>[`node tests/v3/run-cross-platform-credentials.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045335#step:12:1) 0 |
| [historical-m0](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045500) | success | [`node evals/v4-m0/run-all.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045500#step:6:1) 0<br>[`node tests/v3/run-trust-profile-and-vault-writer.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998045500#step:7:1) 0 |
| [linux-docker-and-browser-e2e](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991) | success | [`npm run build --prefix web`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:6:1) 0<br>[`node tests/stage3/run-sandbox-pipeline.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:9:1) 0<br>[`node tests/stage3/run-r14a.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:10:1) 0<br>[`node tests/stage3/run-r14b.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:11:1) 0<br>[`node tests/stage3/run-r14c.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:12:1) 0<br>[`node tests/stage3/run-pwa-https.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:13:1) 0<br>[`node tests/ux-next/run-ux-browser-e2e.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:14:1) 0<br>[`node tests/stage2/run-browser-e2e.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:15:1) 0<br>[`node tests/v3/run-inbox-e2e.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:16:1) 0<br>[`node tests/v3/run-inbox-e2e.ts --app-events`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:17:1) 0<br>[`node tests/v4/run-g05-browser-e2e.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:18:1) 0<br>[`node tests/v4/capture-g05-evidence.ts --out "$RUNNER_TEMP/g05" --label after --strict`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271991#step:19:1) 0 |
| [linux-core-and-v3-gates](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998) | success | [`npm run build --prefix web`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:6:1) 0<br>[`npm run eval:cognitive-bench:ci`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:7:1) 0<br>[`node evals/v4-m0/run-b01-axis-a-regression.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:8:1) 0<br>[`node evals/v4-m0/run-b03-proposal-baseline.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:11:1) 0<br>[`node evals/v4-m2/run-b03-core.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:12:1) 0<br>[`node evals/v4-m2/run-b03-candidate.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:13:1) 0<br>[`node evals/v4-m2/run-e01-intake.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:14:1) 0<br>[`node tests/v4/run-wiki-revisions.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:15:1) 0<br>[`node tests/v4/run-wiki-revisions.ts --paired`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:16:1) 0<br>[`node tests/v4/run-m2-evidence.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:17:1) 0<br>[`node tests/v4/run-m2-http.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:18:1) 0<br>[`node tests/v4/run-m2-decisions.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:19:1) 0<br>[`node tests/v4/run-m2-recovery.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:20:1) 0<br>[`node evals/v4-m0/run-b04-scanner-baseline.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:21:1) 0<br>[`node tests/v4/run-vault-privacy.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:22:1) 0<br>[`node tests/v4/run-vault-ledger.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:23:1) 0<br>[`node tests/v4/run-cognitive-disclosure.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:24:1) 0<br>[`node evals/v4-m1/run-k01.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:25:1) 0<br>[`node tests/v4/run-wiki-terms.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:26:1) 0<br>[`node tests/v4/run-wiki-window.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:27:1) 0<br>[`node tests/v4/run-archive-window.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:28:1) 0<br>[`node tests/v4/run-wiki-migration.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:29:1) 0<br>[`node tests/v4/run-wiki-index.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:30:1) 0<br>[`node tests/v4/run-wiki-refresh.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:31:1) 0<br>[`node tests/v4/run-wiki-references.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:32:1) 0<br>[`node tests/v4/run-wiki-http.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:33:1) 0<br>[`node evals/v4-m1/run-dev.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:34:1) 0<br>[`node evals/v4-m1/run-k06.ts --full`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:35:1) 0<br>[`node evals/v4-m1/bench-scale.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:36:1) 0<br>[`node tests/stage3/run-shadow-replay.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:37:1) 0<br>[`node tests/stage3/run-post-stage3-migration.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:38:1) 0<br>[`node tests/v3/run-posix-management.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:40:1) 0<br>[`node tests/v3/run-trust-profile-and-vault-writer.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:41:1) 0<br>[`node tests/v3/run-db-v19-migration.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:42:1) 0<br>[`node tests/v3/run-capture-batch.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:43:1) 0<br>[`node tests/v3/run-v31-model-reload.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:44:1) 0<br>[`node tests/v3/run-cognitive-pipeline.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:45:1) 0<br>[`node tests/v3/run-rss-and-briefing.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:46:1) 0<br>[`node tests/v3/run-radar-grok-sentinel.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:47:1) 0<br>[`node tests/v3/run-wiki-lint.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:48:1) 0<br>[`node tests/week1/run-all.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:49:1) 0<br>[`node tests/week2/run-docker-lifecycle.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:50:1) 0<br>[`node tests/week2/run-all.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:51:1) 0<br>[`node tests/stage2/run-p0-core.ts`](https://github.com/NorthAdb/AegisPi/actions/runs/49088060238/job/150998271998#step:52:1) 0 |

## 提交和文件核对

以下按顺序列出本地快照 → 远端提交；文档收尾提交由 PR HEAD 定位，避免自引用。以 `git log --reverse --oneline 137764e..HEAD`、`git diff --name-status 137764e HEAD` 为准。

- 71ae73f89 → [693f3236f](https://github.com/NorthAdb/AegisPi/commit/693f3236ffa041ac11a8e34c8e52b3b03e616abc) · docs(M2): record isolated start, B03 host restriction and v22 transaction plan
- 3a820d1b5 → [2d028f5d0](https://github.com/NorthAdb/AegisPi/commit/2d028f5d0d049e6021aaba1b0c2e1f8476073f49) · feat(governance): add v22 Wiki revision store and migration test only
- 892c3e45b → [aa42549be](https://github.com/NorthAdb/AegisPi/commit/aa42549beb8fdec152ffc8ea0655d470ddfbf4eb) · feat(cognitive): verify bilateral claims and cite frozen UTF-8 sources
- dd4353954 → [04b942ce8](https://github.com/NorthAdb/AegisPi/commit/04b942ce89587b4fe00f27e2fdf95086d8cb243b) · feat(runtime): gate publication by reviewed revision and recover interrupted writes
- 7710c1158 → [b47edf058](https://github.com/NorthAdb/AegisPi/commit/b47edf058dbe68396cd0c7686c3a4b8206786fde) · feat(http): bind same-origin Wiki review receipts to session and revision
- 4d178f4cc → [12ce26266](https://github.com/NorthAdb/AegisPi/commit/12ce262660286ef46a177e5e058776cb89772312) · test(migrations): expect current schema 22 only; preserve historical source versions
- b9a19332b → [94c8fdc64](https://github.com/NorthAdb/AegisPi/commit/94c8fdc64b811b3a0821a5dc88b2d8f3d31024aa) · test(governance): check paired recovery, stale snapshots and original v19 to v22
- 9150fdd92 → [a9b51eeb0](https://github.com/NorthAdb/AegisPi/commit/a9b51eeb09b7b9e802b091923d3f2ab2449cbdd8) · fix(cognitive): preserve bilateral evidence and incomplete scope without promotion
- 490f1f4c9 → [6a94535c4](https://github.com/NorthAdb/AegisPi/commit/6a94535c4e8b7a1c711b472685a0eb1b1e530302) · test(cognitive): require grounded additions and reviewed approval in active fixtures
- 6c35088e7 → [86a56fc76](https://github.com/NorthAdb/AegisPi/commit/86a56fc76ca50f49e8978f1d06747ee42d55527a) · test(M2): score grounded and rejected revisions against independent B03 and E01 cases
- 31bba28d4 → [7fa21afee](https://github.com/NorthAdb/AegisPi/commit/7fa21afeeb516abbefea11c9a096754110a67c7d) · ci(M2): preserve fixed historical B03 and require current same-origin and service gates
- 8fdd8657c → [bba2b1507](https://github.com/NorthAdb/AegisPi/commit/bba2b1507d30859ea511ed77e2a9366f7dab7c19) · fix(runtime): retain ambiguous comparisons as read-only and atomically bind provenance
- 190706399 → [63b3a9fa5](https://github.com/NorthAdb/AegisPi/commit/63b3a9fa584d3071bb06aabc8752bd640f4dda04) · test(M2): gate revision decisions, regrant, ambiguous scope and lint isolation

相对开工基准共 45 个文件（A 新增，M 修改）。

~~~text
M	.github/workflows/ci.yml
A	docs/v4/evidence/M2/cloud-services.json
A	docs/v4/M2-CORE-RESULTS.md
A	evals/v4-m2/proposal-cases.ts
A	evals/v4-m2/proposal-effects.ts
A	evals/v4-m2/proposal-score.ts
A	evals/v4-m2/run-b03-candidate.ts
A	evals/v4-m2/run-b03-core.ts
A	evals/v4-m2/run-e01-archive.ts
A	evals/v4-m2/run-e01-intake.ts
M	src/capabilities/cognitive/capture.ts
M	src/capabilities/cognitive/vault-evidence.ts
M	src/capabilities/cognitive/vault-writer.ts
A	src/capabilities/cognitive/wiki-anchors.ts
A	src/capabilities/cognitive/wiki-claims.ts
A	src/capabilities/cognitive/wiki-facts.ts
M	src/capabilities/cognitive/wiki-lint.ts
M	src/capabilities/cognitive/wiki-store.ts
M	src/governance/cognitive-store.ts
M	src/governance/db.ts
M	src/governance/vault-privacy.ts
A	src/governance/wiki-revision-schema.ts
A	src/governance/wiki-revisions.ts
M	src/runtime/cognitive-disclosure.ts
M	src/runtime/cognitive-pipeline.ts
A	src/runtime/wiki-compiler.ts
A	src/runtime/wiki-publication.ts
M	src/web/server.ts
A	src/web/wiki-review.ts
M	tests/stage3/run-all.ts
M	tests/stage3/run-post-stage3-migration.ts
M	tests/stage3/run-r14a.ts
M	tests/stage3/run-r14c.ts
M	tests/stage3/run-stage3-foundation.ts
M	tests/v3/run-cognitive-pipeline.ts
M	tests/v3/run-inbox-e2e.ts
M	tests/v3/run-trust-profile-and-vault-writer.ts
M	tests/v4/run-cognitive-disclosure.ts
A	tests/v4/run-m2-decisions.ts
A	tests/v4/run-m2-evidence.ts
A	tests/v4/run-m2-http.ts
A	tests/v4/run-m2-recovery.ts
M	tests/v4/run-vault-ledger.ts
M	tests/v4/run-wiki-migration.ts
A	tests/v4/run-wiki-revisions.ts
~~~

## 10 · 6217757d 自审后的七项修复（仍为 Draft，不签收）

- 基线 [6217757d](https://github.com/NorthAdb/AegisPi/commit/6217757d446d6428dabec324e9cd6579efdbc613) 的 [CI 49088737200](https://github.com/NorthAdb/AegisPi/actions/runs/49088737200) 为 4/4 jobs、103/103 steps；下述是新增覆盖，不将静态自审误记作此前 CI 失败。继续在同一独立分支和 [Draft PR #2](https://github.com/NorthAdb/AegisPi/pull/2) 交付。
- C5 回执按原修订、指纹、当前绑定、来源、目的地、策略及本地可见性重新授权，不把当前页等于旧候选当作历史决定的前提；新写与恢复的基线、结果检查仍独立。A 获批，再批准 B 后，重试 A 返回原结果，无写盘或重复通知；撤权失效。
- 目标唯一性遍历全部当前可披露主题标题，不用检索前五代替全集；额外命中仅否决，不增加模型输入。Worker 返回后、批准及写前检查新出现的同题候选。局部手改仍单独走冲突保护。
- Linux x64 Node 22.23.5、SQLite 3.54.1，`node tests/v4/run-m2-decisions.ts` 退出 0（原 6 组 + 排名外多义、唯一正对照、历史回执共 9 组），`node evals/v4-m2/run-b03-core.ts` 和 `node tests/v4/run-m2-recovery.ts` 各退出 0。下一步：同事务完成编译、E04/E05、巡检迁移与可见分页。

### 11 · 同事务编译、来源分类及待审队列

- E07：编译结果与条目 READY、清空 compile_requested 共用治理库事务。相同修订的复用也消费请求；按主体、项目、Vault、任务号和原状态核对，旧任务不得覆盖新请求。提交后 Pi 检查点滞后不会触发重复编译；提交前丢失的响应仍可能重试，不声称外部模型恰好调用一次。仅显式新请求可继续重建。原 SSE 送达限制不变。
- E04：在全文核查换行前后条件及上下文。单句位置正确但前提缺失时，以 qualifier_omitted 标记并只读；独立条件完整的陈述仍可提案。确定性规则不能理解任意自然语言，保守不批可能需要拆清材料。
- E05：在 APPLIED 事务写入实际版本关联；从同一绑定的宿主链回溯逐字不变的本地记录、原始锚点及旧页前缀。仅限历史分类，不能沿用旧授权；展示、披露、批准仍复查当前版本及政策。无版本关联（包括此前 v22 已生成页）、链长超过 64、来源或记录不一致，均不猜实测/决定，要求人工核原件。保留当前页中原始记录的声明，不代表重新执行该项目的测试。无 v23、依赖或 ADR 变化。
- v21 迁移前的待审巡检保留旧 ID 和 SUPERSEDED 状态；新策略下重扫用确定性后继键，新增记录和权限依据同事务，拒绝及已应用的不重开。分页按原排序游标分批筛选，以可见项计算 offset 和 limit；读取现代巡检回执也检查本地可见性。
- 排查过程：回执拆分后的 TS2345 通过显式保留已检查的字符串解决；并行重构期间旧符号引用造成一次测试导入失败，完成同步后复跑。新 E05 联调用例曾退出 1：授权后要重建当前披露上下文；仅验证不可变的历史记录不能取代当前授权；另一版本的独立否定曾被误作本条前提，现仍检查未覆盖的限制，仅对有独立范围或可核验的记录分开判断。已复跑三次增补、重开及撤权场景通过。下一步：纳入强制 CI 和实际检查记录。

### 12 · 自审修复实测、复验与增量清单

以下为自审后的**增量**；上文 45 文件清单及结构化证据对应自审前的候选，不以本轮覆盖旧成绩。首项 `0d66d44` → [485e284f](https://github.com/NorthAdb/AegisPi/commit/485e284f34ee7785c33de8ca4c2034d79a988de3)；实现 `2d24db4` → [a632a27a](https://github.com/NorthAdb/AegisPi/commit/a632a27a2ae3723e12ac42cba6b2ab0df96c778d)；测试与本段所在提交以 [PR #2 提交记录](https://github.com/NorthAdb/AegisPi/pull/2/commits) 定位。对比自审前请用 `git diff --name-status 6217757d HEAD`；对比开工点用 `git diff --name-status 137764e HEAD`。各本地提交的树与远端映射逐个核对。

在 Linux x64、Node 22.23.5、SQLite 3.54.1 云端使用合成夹具，未使用真实账号、付费模型或用户数据：

| 命令 | 退出 | 观察 |
|---|---:|---|
| `npm run typecheck` | 0 | 当前工作树 |
| `node tests/v4/run-m2-evidence.ts` | 0 | 28 语义拒绝、10 丢前提用例、2 长文、8 种实测字段缺失，另有条件完整正对照 |
| `node tests/v4/run-m2-provenance.ts` | 0 | 3 轮真实增补、重开，保留项目实测和个人决定的原始锚点；同字节回放、旧批准和上游撤权均拒绝 |
| `node tests/v4/run-m2-decisions.ts` | 0 | 11 组，另覆写入前出现新目标、生成中出现新目标；历史回执不重写 |
| `node tests/v4/run-m2-lint-pagination.ts` | 0 | M1 v21 两条旧待审失效后原样重扫生成 2，新授权仅再发 1，重复零新增。40 条原始待审中 37 条不可见，可见 3 条按 2+1 返回，测试偏移与相同时间戳 |
| `node tests/v4/run-m2-compile-recovery.ts` | 0 | 自动、手动、同修订复用 × 完成前/提交后共 6 次强杀。提交前回滚各恢复一次，提交后恢复队列均为空；另测旧任务 CAS 失败不留新修订 |
| `node tests/v4/run-m2-recovery.ts` | 0 | 原发布强杀 10/10，8 APPLIED、2 UNKNOWN |
| `node tests/v4/run-wiki-revisions.ts` | 0 | 19/21 → 22 → 22、21 中断回滚和存量完整性 |
| `node tests/v4/run-m2-http.ts --transport-only` | 0 | 真实回环 HTTP + 服务桩 126 响应，不能替代完整宿主 |
| `node evals/v4-m2/run-b03-core.ts` | 0 | 21 个服务层场景，错稿 0/2 进入待审，合法对照 2/2 落盘 |
| `node tests/stage3/run-all.ts --check-foundation` | 0 | 基础静态约束，不代表完整 Stage 3 |

`node tests/v3/run-wiki-lint.ts`、`node tests/v3/run-cognitive-pipeline.ts`、`node tests/v4/run-cognitive-disclosure.ts`、`node tests/v3/run-inbox-e2e.ts`（含另一条追加 `--app-events`）在本云工作区均因 Linux 抽象 socket `listen EPERM` 退出 1，宿主断言 **NOT_RUN**。未调整锁。CI 在保留旧门禁基础上另加 provenance、compile-recovery、lint-pagination 三个必跑步骤，最新 HEAD、临时合并 SHA 和每项实际结果看 [原 Draft PR 的检查](https://github.com/NorthAdb/AegisPi/pull/2/checks)，不将文档提交前的绿灯冒充最新运行。前端 API 不变，已认证历史原件可另见 `assessment.originalRecord`；同权限下按可见列表分页。Windows、真实模型与最终 UI 签收仍按上文留待本地。若需要退回上版候选，沿用前述停写、成对备份和撤权保全方法；不要依靠旧版本重新授权。

~~~text
M	.github/workflows/ci.yml
M	docs/v4/M2-CORE-RESULTS.md
M	src/capabilities/cognitive/wiki-anchors.ts
M	src/capabilities/cognitive/wiki-claims.ts
M	src/capabilities/cognitive/wiki-facts.ts
M	src/capabilities/cognitive/wiki-index.ts
A	src/capabilities/cognitive/wiki-provenance.ts
M	src/capabilities/cognitive/wiki-store.ts
M	src/governance/cognitive-store.ts
A	src/governance/wiki-lint-proposals.ts
M	src/governance/wiki-revisions.ts
M	src/runtime/cognitive-pipeline.ts
M	src/runtime/radar-scheduler.ts
M	src/runtime/wiki-compiler.ts
M	src/runtime/wiki-publication.ts
A	tests/v4/run-m2-compile-recovery.ts
M	tests/v4/run-m2-decisions.ts
M	tests/v4/run-m2-evidence.ts
A	tests/v4/run-m2-lint-pagination.ts
A	tests/v4/run-m2-provenance.ts
~~~
