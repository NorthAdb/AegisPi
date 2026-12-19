# v4.0.1 第一批 · 稳定性和体验审计

> 历史记录，保留当时的版本、结论和未验证项。当前状态见 [v4.0.1 发布说明](RELEASE-NOTES-4.0.1.md)。

后续进展见 [C + D 联测与遗留问题](QUALITY-CD-4.0.1.md)。下文保留首轮审计时的结果。

2026-12-18，Windows，产品树 980143c，探针 a6d2a77。结论限本机合成审计。建议先把冲突版本判断列为阻断反例，再进入知识编译开发。未变更产品、治理合同、依赖或发行版本。

## 判定与证据边界

按[蓝图](AEGISPI-V4-MASTER-BLUEPRINT.md)沿同一份资料检查收集、归档、判断、批准和复验。以原文和人工预设条件评判结论，回执、文件、预算分别核对。执行成功不代表结论正确。按[开发手册](DEVELOPMENT.md#gates)区分固定反例和探索观察。本批完成条件为九个体验域各有可回放路径、失败和空白有归属、下一批有可执行验收条件。正式签收另走 G01–G06。

- git rev-parse HEAD 'v4.0.0^{}' 与 git ls-remote --symref origin HEAD refs/heads/v4 'refs/tags/v4.0.0*' 均成功，默认 v4 与本地同为 980143c，标签解引用 c853e06。起始 ADR-0020 文件末尾已有空白变更，未纳入提交。
- Node 22.23.5（D 盘锁定工具目录在 PATH 首位），npm 10.9.9，SQLite 3.54.1，Docker Server 29.9.2，六个直接 Pi 系列依赖安装版 1.10.0。Edge 159.0.4402.55 独立配置，Chrome 159.0.8154.59 仅核版本。浏览器自动化设 AEGISPI_BROWSER_EXE 指向 Edge。内置浏览器另开标签，使用 openCognitiveFixture、临时双库和空 Vault、环回随机端口、startFakeModelServer。未连接 4313、正式 Wiki 或付费端点。
- 本地临时目录 ap401-980143c-b7 的 status、extra 和各项日志供本机核对。公开只留合成输入与聚合结果。首次构建被会话中断，未产生退出码，完整构建另记。单次成功不能排除 Windows 时序问题。未改超时或断言。

## 执行矩阵

以下命令在仓库根执行。表中每个路径单独运行 node tests/路径.ts，均退出 0。仅 suites/knowledge-workflows 追加 --views。首轮共 29 项，后补 sdk-durability、sdk-replay、stream-host。另跑 node tests/suites/regression.ts --check-foundation、npm.cmd run build --prefix web、npm.cmd run typecheck 均为 0，新增脚本后类型检查再次为 0。分层、摘要、冻结路径通过，入口 639.12 kB，gzip 211.49 kB。

|体验域|实际命令路径|观察与边界|
|---|---|---|
|对话与恢复|runtime/sdk-compat、runtime/sdk-streaming、runtime/sdk-durability、runtime/sdk-replay、runtime/stream-host、runtime/stream-recovery、runtime/chat、runtime/attachments、runtime/native-thinking|覆盖信号、取消、重开、附件、思考、压缩预留和流恢复。真实长上下文回答质量未测|
|设置与计价|runtime/model-reload、runtime/web-settings、governance/currency-and-reservations、governance/storage-and-budget|热切换保持 epoch，拒绝三个私网端点和严格档反例，输出上限 4096，压缩 3276。账本合同与供应商账单分开|
|工作台与工具|runtime/mcp、runtime/code-mode、runtime/background-worker、suites/knowledge-workflows|跨阶段同批四条投递、一次重复、四次定位、一次中断、两次重开、一次批准写入、一次冲突、一次通知、八帧。单项工具通过不推断混合高并发稳定|
|知识库|inbox/capture-batch、inbox/delivery-browser、wiki/review-browser、wiki/lint-pagination|重建、批准和拒绝、陈旧提案与冲突保留。分页夹具原始待处理 40、可见 3、页长 2，不能外推万页性能|
|委托研究|research/adapter、research/citations-and-sources、research/browser|24 项矩阵、40 帧、26 宿主任务、含投递共 36 次替身请求。1280 和 390、浅深色。脚本模型未评综合能力|
|持续关注|follow/conditions、follow/browser|Wiki 和研究各一条关注，32 个画面、8 次检查、1 次送达和回执、2 次取消。冲突反例另见 Q01|
|审批|browser/governance-console|控制台操作与上述 Wiki 审阅交叉核对。不可逆外发未做线上实验|
|记忆与成本|runtime/cache-memory、browser/workspace-and-memory|四种浏览器配置，七次物理请求，包含 DONE 和预期失败任务。长期记忆准确率未评|
|全局交互|browser/sidebar、browser/search-interactions、browser/touch|键盘投递、检索和定位、触屏抽屉、窄屏与减少动态效果。空聊天键盘路径第一段 16 次 Tab，进入工作台再 17 次，定位搜索再 12 次，值得提供更短路径|

### 补充探针

- node tests/performance/session-audit.ts 退出 0。同一会话第 15、30、45、60 轮请求和可见回复均与轮数一致，进程 RSS 151、152、158、159 MiB，活动资源数均 9。无强制 GC，短文本，单进程一次采样。不能判定泄漏或长期稳定。数小时驻留、磁盘增长及子进程趋势留至 F。
- node tests/suites/quality-audit.ts 退出 0 表示探针完成。43 家提供商、1689 项、1277 项支持 API Key，默认 standard 全可解析，两个旧 GPT 型号均返回 null。7 种链接输入中 4 种识别 URL，3 种变成笔记。12 段版本材料分别走无候选和给定候选路径，输出一致。具体失败见下表。
- 内置浏览器实操使用固定 triage() 替身。自动识别输入「Atlas 的构建条件」「需要 Engine 24.21.0+。」「另一个工具 Nova 仅用于对照。」各隔一空行，预览 3 条、提交时按钮禁用、刷新仍为 3 条。打开第二条，刷新仍能看到原文，再点重新编译和委托研究。弹窗默认关闭联网，显示单次预留、次数、费用和截止时间。未确认委托。该次摘录未消失，不覆盖 R06 成功编译现场。实例关闭退出 0。

## 独立问题清单

优先级为本轮建议。新增指本轮首次记录，未证明由升级引入。未发现经同样本前后对照证实的回归。

|编号与类别|复现、影响和原因|建议与独立验收|
|---|---|---|
|Q01 P1 新发现，判断可靠性，关联 F019、F040|Atlas 的 Engine 最低版本阈值为 24.21.0。Requires Engine 24.21.0+. 与 Minimum Engine version: 20.0.0. 分段共存，交换段序均 met，互换数值为 unmet。两段均用 Requires 时正确 unknown。watch-condition.ts 的 documentedLimit 对未解析行只拦截部分词形，watch-version.ts 只接受有限开头。三个矛盾输入各两条路径都给出确定结论。未验证实际误投递|先收集同主体、适用范围和版本候选，再综合裁决。冲突未消解必须 unknown，不能发布确定变化。交换顺序、换候选、同值重复、推荐版、平台例外及重启后通知分别验证|
|Q02 P2 新发现，产品反馈|上述第二条同时显示已消化、值得读、处理受限或失败，详情提示摘要格式错误又建议检查网络。固定响应不能满足每个处理阶段。ApprovalsView.tsx 独立渲染 READY、verdict 和 errorCode，错误建议过宽|明确已归档及失败阶段，按原因给操作。无效模型输出、离线、权限拒绝三类不能混用提示，列表、详情、刷新保持一致|
|Q03 P2 历史 F018，新增预览问题|参考链接加中文冒号、ASCII 双引号与句号在内置浏览器只提示 1 条，解析为 note。单引号和外层半角括号也为 note，中文引号、裸链、路径内括号和 Markdown 对照正确。capture.ts 的整行匹配与提链规则不同，preview 只返回长度|预览显示链接和笔记各多少，保持 URL 内合法括号及尾注。七例逐项比对目标和原文，强制单篇、隐私材料不得拆分或新增外发|
|Q04 P2 历史 F039、F017、F037，源码支持|wiki-compiler.ts 的 matchingTargets 扫全文，多个页名令 ranked 仍有歧义，二次检查也会拒绝。多段文本独立建页使用条目 ID。正文提到对照工具与真正多主题未区分。未重跑历史真实语料|分开处理页面归属、展示标题、增量证明和来源选择。明确对象才允许提案，歧义保留人工核对。见 C|
|Q05 P2 历史 F005、F019、F040，能力|or later、Minimum version、主语前缀三种明确最低版本均 unknown，推荐和 Linux 限定保持 unknown 正确。多来源报告互补与替代分析、主体不可改沿用 R06 观察|见 D。单独计漏报、误报和未知，禁止以提高覆盖为由猜测主体|
|Q06 P3 历史 F012、F038、F041，交互|R06 记录审计中文、价格换行、选择框、首张引文与定位、无 Vault 切页 403、按钮回弹和刷新丢摘录。performCognitive 在 reloadCognitive 后释放 busy，服务端 requestCompile 对已置位请求不再次置位。不能从 150ms 时按钮可点推断重复计费|见 E。若出现同一意图两次实扣则升 P1。无 Vault 和成功重编刷新仍须定向复现|
|Q07 待证实，计价|135/1277 项输入输出均为零，解析后仍为零。models.ts 标准估算还取缓存费率，预留至少 1 微美元。目录无法区分免费与未报价，未证实少算|付费前核对选用型号、缓存、思考、用量缺失和取消结算。按真实价目与账单单独对账，若需调整治理先走 ADR|
|Q08 P3 工程与可访问性|键盘路径长，首包仍大。Windows 旧超时本轮未定位，也未复跑所有历史基线|验证快捷入口和焦点返回，记录冷暖加载、可交互时刻。间歇失败保留首败、浏览器版本、进程阶段、等待目标和脱敏画面，独立对照同提交，禁止改阈值掩盖|

## 历史映射及下一步

依据本地独立 R06 的 03-REGRESSION 与 04-NEW-ISSUES 和[发布说明](RELEASE-NOTES.md)。R06 针对 ca20876b，F001–038 为 31 项已修、7 项部分完成，新增 F039–041。上表覆盖全部未闭环编号。已修项按 F 阶段复验入口分组，均保留历史标记，不记为本轮逐项通过。

- 归档、检索与编译复验 F001、009、011、014、015、016、024、026、027、031、032、033。
- 研究、关注与费用复验 F002、003、029、034、036。
- 对话、授权、恢复与记忆复验 F010、013、020、025、030。
- 界面与审批复验 F004、006、007、008、021、022、023、028、035。

保留四批安排。先锁定 Q01 反例，D 的第一项处理冲突，避免 C 通过后直接信任关注判断。无需新框架或升级 SDK。

1. C 先建立盲标合成 Vault。单页、同名、近义、版本分支、多页交叉提及、真正多主题分别组合正文顺序、标题缺失、手改、重复导入和重启。标出允许目标集合、禁止目标、必保条件和原句。先跑基线，再改目标选择和增量差异，最后处理标题、跨页勾选与链接。报告正确可写数、误写数、应写被拒数和检索前五召回。错页、丢前提、覆盖手改、重复落盘任一出现即退回。重跑 wiki、inbox 和 knowledge-workflows。
2. D 先解决 Q01，再比较同一主题的最低、推荐、区间和条件语句。建立主体确认及变更后的重新核对流程。研究用相同授权和预算对照互补、冲突、替代、重复及无关材料，逐句检查定位和缺口。撤权后不得展示旧证据。按自然任务积累 [H05](../../evals/follow/README.md)，不设数量目标。
3. E 先覆盖错误状态和重复请求，再统一视觉。空 Vault 直达审批和工作台，相关无权请求为零。慢响应、双击、迟到快照、刷新及重启同时检查请求、物理调用、账本和提案。桌面与 390px 浅深色、键盘和触屏复看首条引文、选择框、价格及定位。长列表另做跨页选择和返回定位。
4. F 在最终提交复跑 Windows 全量、Linux CI、权限安全、Docker 清理和 ADR-0019 配对恢复。真实模型另行确认型号与预算，核对旧目录迁移、实际费用和长期回答质量。上次 59/59 与 CI 11/11 仅为历史。未完成以上事项前不作发布裁决。
