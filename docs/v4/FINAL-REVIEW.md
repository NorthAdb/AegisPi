# AegisPi v4.0.0 · 终审记录

> 历史记录，保留当时的版本、结论和未验证项。当前状态见 [v4.0.1 发布说明](RELEASE-NOTES-4.0.1.md)。

2026-12-16，R06 独立实机终审对 `ca20876b` 给出 **GO，0 项 GA 阻断**。详见[发布说明、工程门禁与维护计划](RELEASE-NOTES.md)。下文保留早期候选版当时的结论及复验范围。

## 历史记录 · v4.0.0-rc.1

2026-12-14 · [使用与升级](GUIDE.md) · [签收索引](README.md#m0-results) · [复跑说明](../../tests/README.md)

**结论**　冻结 [`b925842`](https://github.com/NorthAdb/AegisPi/commit/b9258423fc347f26dbff2f940eb0b8ff2eaea5e9) 的运行代码，进入隔离试用。`v4.0.0-rc.1` 是本轮候选标识。未创建 Git 标签，未发布软件，未修改私有包版本。对外发布前仍需核对候选检查结果、实际升级体验和未覆盖项。

## 审计范围

以 `v3.1.1` 对应的 `ac333f0` 为起点，复核 [M0 至 M4 的技术签收](README.md#m0-results)、总蓝图和 ADR，人工抽查跨层调用与数据归属、权限变化、原文定位、修订、任务恢复、费用和提醒路径。对关键分支补独立反例。未逐行复核全部历史实现。

| 比较范围 | 文件 | 新增行 | 删除行 |
| --- | ---: | ---: | ---: |
| `ac333f0...b925842` 的 `src` 与 `web/src` | 108 | 13,065 | 1,264 |
| 同期 `tests` 与 `evals` | 103 | 25,098 | 109 |
| 本轮 `c628290..b925842` 的实现与测试 | 13 | 162 | 71 |

可用 `git diff --shortstat ac333f0...b925842 -- src web/src` 复算。锁文件、两套包清单、冻结路径和评测快照本轮均未调整。治理库保持 v24。

## 工程与维护性

- **`9c9469e`**　Vault 浏览器切换文件、重读或折叠时清空旧文件和对比结果，迟到的请求不能替换新选择。收件箱将导航与刷新分开，置顶项重读失败时可重试，登出清理资料入口。提案数量注明页范围，只统计 PENDING 为待审，优先打开待审提案。新增浏览器用例实际删除合成文件，重读失败再折叠和展开，旧正文始终不可见。跨页待审数量、置顶重读与退出后重新登录的组合未单独自动化。
- **`b925842`**　批量投递和早报解析共用 [采集条目与标题](../../src/capabilities/cognitive/capture-entry.ts)，解除 `capture.ts` 与 `grok-bridge.ts` 的运行时循环导入。保留原有标题清理和长度规则。
- Archify 静态对照以 `ac333f0` 为基线，先检查 `9c9469e`，再检查 `b925842`，分别耗时 35.4 和 36.0 秒。末轮分析 247 个 TypeScript 文件，按角色排除 139 个生成或测试文件。两项高等级提示降为一项。保留项是目录聚合关系，`App.tsx` 使用组件，`ConsoleShell.tsx` 引用根目录下的 `theme.ts`，该主题模块未导入 App。未发现对应文件循环。另有 154 条警告和 168 条信息，包含历史大型模块及评测脚本。它们是审查线索，未逐条消除。
- 生产构建仍提示主包超过 500 kB。保留现有加载方式，后续以首屏实际耗时决定拆分范围。浏览器等待和共享运行器 Watchdog 延迟曾有波动，保留原阈值，单次通过无法证明波动消失。

## 产品契约与证据

**`16c3e76`** 修正了三种可能影响决策的误判。旧行为在新增的 M2、M3 回归中各出现一次断言失败（退出 1）。修复后同一用例退出 0。

| 原始材料 | 修正后的行为 |
| --- | --- |
| 原始记录哈希和退出码有效，但日期不存在或结果含 SKIPPED | M2 降为未分类并保留原文。M3 与 M4 复用[同一核验逻辑](../../src/capabilities/cognitive/project-observation.ts)，复查旧提案时重新核对原记录。 |
| 明确声明上一句有误，或以不同大小写撤回同一版公告 | 保留更正引文，清空确定性判断，要求复核。 |
| 同一版本先后提及两个平台，单数回指只撤回后一句 | 按原文位置绑定后一条，保留前一条。明确整版撤回仍覆盖两条。 |

语言规则仅覆盖受测表达，不能据此承诺一般自然语言理解。研究依旧只读，记录核验不能证明本轮执行了项目测试。历史已存报告不批量重写，对重要旧结论按最新原文复核。

## Windows 本机复验

Windows x64，Node 22.23.5，npm 10.9.9，SQLite 3.54.1，Edge 158.0.4370.61，Docker 29.9.2。使用合成资料、临时双库和替身模型。下列各组按实际工作树运行，早期结果不归到后续提交。命令中的并列文件名需分别执行。

| 范围 | 实际命令 | 退出码与观测 |
| --- | --- | --- |
| 修复前生产构建 | `npm.cmd run typecheck`、`npm.cmd run build --prefix web`、`node tests/v4/run-m3-browser.ts`、`node tests/v4/run-m4-browser.ts` | 均 0。40 与 32 帧，关注检查 8 次，提醒 1 次，取消 2 次。研究和关注截图取自本组。 |
| 历史复现 | 隔离检出 `c8c2668` 后运行 `npm.cmd ci --no-audit --prefer-offline`、`npm.cmd ci --prefix web --no-audit --prefer-offline`、`node evals/v4-m0/run-all.ts`、`node tests/v3/run-trust-profile-and-vault-writer.ts` | 均 0，五套通过。此前误在当前分支跑历史总入口退出 1，B02、B03 要求复现修复前行为。 |
| 证据修正 | `node tests/v4/run-m2-evidence.ts`、`node tests/v4/run-m2-provenance.ts`、`node tests/v4/run-m3-evidence.ts`、`node tests/v4/run-m4-evidence.ts`、`node tests/v4/run-m4-provenance.ts` | 均 0，M3 材料矩阵 24/24，M4 判断 298 例。 |
| 同源与权限 | `node tests/v4/run-m2-http.ts`、`node tests/v4/run-m2-lint-pagination.ts`、`node tests/v4/run-cognitive-disclosure.ts`、`node tests/v4/run-vault-privacy.ts` | 均 0，M2 HTTP 重复写入 0。 |
| 前端修正 | `npm.cmd run build --prefix web`、`node tests/v4/run-g05-browser-e2e.ts`、`node tests/v4/run-v4-integration.ts --views` | 均 0。定位 4 次，中断 1 次，重开 2 次，批准写入、冲突和通知各 1 次。提案截图取自跨阶段复验。 |
| 采集拆分后 | `node tests/v3/run-capture-batch.ts`、`node tests/v3/run-radar-grok-sentinel.ts`、`npm.cmd run typecheck`、`node tests/stage3/run-all.ts --check-foundation` | 均 0。分层、完整性、冻结检查通过。此前新测试直接读取 unknown 字段导致类型检查退出 2，改用结构断言后复验通过。 |
| 跨阶段回归 | `npm.cmd run eval:cognitive-bench:ci`、`node evals/v4-m0/run-b04-scanner-baseline.ts`、`node tests/stage3/run-shadow-replay.ts`、`node tests/stage3/run-watchdog.ts`、`npm.cmd run test:week1` | 均 0。A 轴替身 30 篇，B 轴 10 例，C 轴 5 例。B04 的 32 例实际触发 13 类，Watchdog 30 对样本新增 p95 为 15.19 ms，无额外请求，Week 1 矩阵 25/25。 |

## 首页配图与复现

[初版架构图源文件](assets/host-ownership.architecture.json)保留源码行号和审查起点，描述查询、提案与数据归属，省略连接器和模型网络拓扑。用 Archify 在仓库根校验后从浏览器导出。[初版 PNG](assets/host-ownership.png)留作审查记录。当前首页与[架构导读](ARCHITECTURE.md)使用[手绘 SVG](assets/tour/)，每幅图分别提供桌面和小屏排版。生产构建的深浅主题报告由 `M3_SCREENSHOTS` 指定输出目录，关注历史由 `M4_SCREENSHOTS` 指定。提案截图取自 `node tests/v4/run-v4-integration.ts --views` 的 `pending` 帧。更新截图时使用合成材料，不提交运行目录。

## 双端 CI 与复核边界

[修复版运行记录](https://github.com/NorthAdb/AegisPi/actions/runs/49273715754) 对应 `9c9469e`，在最后的采集依赖整理之前。最终提交以 [codex/v4 分支运行记录](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Acodex%2Fv4) 中相同 SHA 为准。[工作流](../../.github/workflows/ci.yml)保留历史 M0、Linux 核心与浏览器、两端研究与复查、Watchdog 配对测量。两端覆盖分工不同。

本轮 **NOT_RUN** 包括真实付费模型、个人 Vault 升级、移动真机、真人可用性和 [H05 自用收益](../../evals/follow/README.md)。Windows 本机没有重跑每一条历史命令。真实资料与人工标注留在仓库外。没有自然重复任务时保留“尚无证据”，不以历史 v3 成绩或合成演练替代。

回退前暂停任务并停机，按[升级与恢复](GUIDE.md#升级与恢复)保留双库与 Vault。`c628290` 是本轮修复前的比较点，退回它会恢复上述误判，旧报告仍须人工核对。
