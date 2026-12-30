# M7.6 批 3 · 可信本机增量复核

> **当前结论**　[最终 B1–B3](#m76-final-b)已完成本地签收，允许另行启动 [M8](V5-M8-ACCEPTANCE.md)。下文按时间保留最初阻塞、逐批修复及各次缺测。原生 Linux 延至 Actions。

2026-12-28。按[任务书](V5-IMPLEMENTATION.md#m76-exit)和 [ADR-0035](../../adr/0035-trusted-local-execution.md)复核。**签收阻塞，停在 M8 前。** [M7.5 签收](V5-M75-CLOSURE.md)仍只覆盖当时版本。本文列可重复的局部证据和缺口。

## 复核对象

- 方案 92471c6，批 1 1b43503，批 2 eff50d2964fdefca755ad00d55974b388a72e97a。批 3 运行对象取干净的批 2，树 ea13da8e9de2108890673b8fd34997a4d0e94f61，src e7c79c1eddd43d0d36496ec0ae34ef321003dcf9，web/src e4463c2eef475fdf4a80f8119b27f8e497177429。WSL 从归档重建浅检出，独立比对提交对象与 write-tree。
- Node 22.23.5，SQLite 3.54.1，npm 10.9.9，治理库 5000。Windows 根 10、Web 15 个直接依赖的声明、锁与安装版本相符，Pi 六包 1.12.0。根与 Web 清单和锁对 4738304 均无变化。WSL 核对根锁后使用隔离依赖副本。未安装系统软件。
- 原始证据留本机 `D:\AegisPi\.validation-v5\m76-implementation`，按 batchN/rNN 留存。下文 rNN 均指 batch3。日志首尾记录命令和退出，时间取文件创建和最后写入。批 1、2 的失败、修复与验证见[任务书记录](V5-IMPLEMENTATION.md#record)。使用合成目录、回环替身、真实子进程和独立浏览器配置。替身按脚本发工具请求，无法评估模型自主规划能力。

## 从任务查到实物

| T2 | 入口与独立判据 | Windows | Ubuntu 24.04 WSL2 |
|---|---|---|---|
| A | repair、host。保留原测试，读取真实 TAP 99/100 失败点，改后退出 0，复读文件，另测 0、99、100、101 | 通过 | 通过 |
| B | projects。列子目录、读 TS2322，核替身实收，同轮后续命令与编辑未改标记。精确编辑后检查类型、构建、复读 JS，再运行得到 18 | 通过 | 通过 |
| C | projects。中文空格路径两份 CSV，空行 ValueError 在 stderr，修复后复读总数 12 | Python 3.12.9 通过 | Python 3 通过 |
| D | projects。编译两文件，核 Main.java 报错与替身实收，精确编辑 Value.java，再编译运行得 42，独立读 class 魔数 | JDK 21.0.10 通过 | javac 退出 127，NOT_RUN |
| E | repair。真实 Git 检查差异，独立核原暂存、未暂存、未跟踪内容。底层专项，与 HTTP 授权分验 | 通过 | 通过 |
| F | projects。另存三份嵌套、同名和重复内容的文件，独立逐一核索引来源、副本和原件 | 通过 | 通过 |
| G | projects、repair、M2。真实 Node 版本、当前目录同名文件、缺命令、坏路径与解释器，按阶段区分未启动和非零退出 | 专项通过 | 专项通过 |

[projects](../../../evals/v5-m6/projects.ts)走产品认证、创建对话、项目关联、目录确认、工具轮与结果接收。脚本已知夹具路径和工具顺序。A、E 中的独立判定与故障注入另见 [repair](../../../evals/v5-m6/repair.ts)。T1 保留 report 的受管四文件对账，T3 分别看 choices、continuation、project-disclosure。未动 T2-H。

## 从变更反查调用者

对 4738304，业务 src 和 web/src 共 21 文件，+345 / −180。用本机 review.py 从 Git 清单查 531 个 TS/TSX 文件，再沿生产调用和拒绝用例复读。未发现旧工具标识 `project_test`、`projectTest`、`local_test`、`latestLocalTest`、`lastTest` 或旧文件路径。研究证据的 project-test: 前缀另有用途。历史图中的固定测试只解释 M6。

| 责任和问题 | 原路径到本次实现 | 保留的反例与限制 |
|---|---|---|
| AC-06，COD-005、015、024–026，V17–20、V28 | 可信前台工具仍为 4 项，固定测试换为 shell。默认申请上限加入四项，未委托可执行 0 项。local-tools → shell.runCommand → foreground 各只有一个生产调用。文件环境禁 exec | Pi 原生 read/write/edit 保留队列、精确编辑和 Diff。按内容接纳普通 UTF-8，仍整文件检查至 256 KiB。分段换版、链接、并发和写后字节另验。受管另存不变 |
| V05–07、V20、V25 | 仍用一个 environment、一个 M2 监督与 project_receipts。固定解释器、独立临时目录、受控 PATH，Pi exec 不继承宿主环境。无裸执行回退、新数据库或第二套调度 | 每命令一个 Windows Job 或 Linux 进程组。准备失败、撤权、超时、失联和清理失证分开。两轮四个中断点外部标记 0/0/1/1，重开无新增。另用临时触发器令终态提交失败，换号不重跑。项目未决记录仍阻断，暂无自助解除 |
| V09–11、V15、V22、V26 | 既有主体、版本、租约和工具检查保留。同键先查，当前任务或最长七天。诊断另勾选，shell-v1 不承接旧结果许可。记录 local_command 的原结果依据，接纳时复查历史，派发、在途、交付再验 | 缺结果权的成功和失败返回同一非错误提示。撤诊断后新消息 403，替身请求无增量。无授权不送正文或退出状态。已知标记、分片、转义、取消和存储分验，未改模型出口 |
| GEM-006，V07、V27 | 双流各 32 KiB 解码窗口，任一超限省略正文。检查两流、控制字符和已知标记后摘取首尾，诊断 JSON 限 8000 字节。保留 TAP 数值，不启用上游原始落盘回读 | 长行和非 UTF-8 可能没有可用正文。命令输出为不可信数据。QuickJS、Code Mode、MCP、后台和 Worker 不接账户委托。Watchdog 不将 shell 计为只读进展 |
| COD-032–036，V21、V23、V29 | 预览列账户、机器、目录、解释器、接收方、期限和风险。对话显示诊断，项目显示近期回执。保留草稿、停止、租约、重连与原键查询 | Pi sequential 与 unsafe。一次模型请求的一条命令后须等待新请求，拒绝同轮预排的后续本机操作。进程内同根忙拒绝。无诊断或未知时停止，外层零退出不能证明业务成功 |
| V30 | [check.ts](../../../tests/check.ts) 的 M6 与 v5-ci 共用 projects。自动枚举仍覆盖原目录。工作流沿用 v5-ci，执行项 26 → 27 | 选择自检和聚合失败传播实测。解释器缺失会打印 NOT_RUN，需按分项判。未触发远程 CI |

## 实际执行与首败

2026-12-28 本机时间 15:05–15:53。下列未另标的命令退出 0。Windows 使用 npm.cmd。WSL 为 Ubuntu 24.04，内核带 microsoft-standard，浏览器用同一构建的 Web 产物。

- Windows r01。运行 `node tests/suites/regression.ts --check-foundation`、`node tests/check.ts quick --run`（3/3）、`node tests/check.ts v5-ci --run`（27/27）。另跑 `node tests/security/credential-leaks.ts`、`node tests/governance/approval-cas.ts`、`node tests/governance/external-effect-recovery.ts`、`node tests/security/permission-matrix.ts`、`node tests/runtime/project-disclosure.ts`。禁传标记 0 命中，Docker 29.9.2 作业禁网，复核本次容器与卷已退出。SMTP 替身只收一次，效果仍须核实。未修改审批、外部效果、模型出口、策略扩展和流投影冻结文件。
- WSL r02。基础检查、quick 和 `node tests/check-infrastructure.ts` 通过。依赖软链接触发安装实体检查，v5-ci、Watchdog、v5-m3 非零。r03 改用物理依赖副本，保持安装保护。v5-ci 已过 21 项，MCP 未找到 Chromium，退出 1，后 5 项未执行。另跑 `node tests/check.ts v5-m3 --run` 5/5。r04 指定现有 AEGISPI_BROWSER_EXE，逐项用 node 执行 tests/runtime/mcp.ts、tests/runtime/code-mode.ts、tests/security/tool-image-validation.ts、tests/governance/late-usage.ts、tests/runtime/routines-worker.ts 和 tests/runtime/operator-workspace.ts，六项各 0。保留聚合首败，不能报告整组一次通过。
- r04。Windows 和 WSL 分别运行 `npm run typecheck`、`node evals/v5-m6/host.ts --browser`。Windows 重跑 `npm run build --prefix web`、`node tests/check-infrastructure.ts`。WSL 补跑 `node evals/v5-m7/host-recovery.ts --browser`、`node evals/v5-m7/continuation.ts --browser`，Windows 后两项见批 2。含窄屏、双标签、停止后一次派发、草稿、断线与重开。未知效果拒绝继续，已提交回执可复查。
- ADR-0031。Windows r01、WSL r03 用 `node --import <证据副本>/sample.mjs tests/performance/watchdog.ts`。通过 inspector 在计时后读取原样本，未改脚本或门槛。每端各 60 对，每会话恰好两次请求。用 `python -X utf8 review.py <Windows日志> <WSL抽取的OBSERVED行>` 在仓库根目录按对求差，排序后取第 30 和 57 项。Windows 增量 p50 / p95 为 1.14 / 16.78 ms，WSL 为 5.57 / 597.72 ms，满足 250 / 1000 ms。r03 的日志包含 WSL 启动警告，抽取时保留原记录。

## 尚不能签收的范围

1. 本机只有 Windows、WSL 和 Docker，缺独立原生 Linux。须在有 Python 与 JDK 的原生环境补 A–G、进程监督、真实入口、授权、恢复、浏览器及性能证据。WSL Java 与本地重新构建 Web 也未验证。未将容器或 WSL 算成原生。
2. 已知凭据检查不能证明可识别未知秘密。未穷尽每个授权变体与压缩、取消、历史恢复的交叉组合，未对每个新场景独立跟踪操作系统所有临时文件创建事件。后续须补任务书中未独立取证的撤权时序、首次暴露和输出旁路。未独立证明所有故障变体均在两平台各跑两轮。
3. 账户委托可访问项目外资源。已识别的危险请求直接拒绝，现有审批无法可靠绑定任意 Shell 意图，未提供逐命令高风险批准放行。命令检查无法约束脚本间接效果。工具搜索限受控位置或显式相对入口。没有跨宿主互斥、跨克隆身份或透明代理识别保证。编辑使用 Pi 差异与写后核对，未新增完整差异编辑器。
4. 继续按[退出条件](V5-IMPLEMENTATION.md#m76-exit)阻断放行。诊断失守先停交付，执行失守先停派发，核进程、回执、账目与文件。按批 2、批 1 逆序撤回，使用匹配构建的独立目录，禁重发、自动降级与覆盖用户文件。补证后重审 V25–V30。真实模型、跨周、远程 CI 和最终候选仍待后续授权。

## 修正批 1 · 文件归属和同轮失败（7bc794f 起）

Windows，Node 22.23.5、SQLite 3.54.1、npm 10.9.9，Pi 1.12.0。下列修正沿用 ADR-0035，证据在仓库外 m76-implementation/fix1。r01 用 node 运行 evals/v5-m6/files.ts 和 projects.ts 均退出 1，分别实见原件整写和依赖命令错误放行。r02 项目与 host.ts 各 0，文件队列旧夹具把外部写入当作本任务创建，类型检查发现替身参数类型过宽。修正夹具并保留排队与写后未知断言，r03 files.ts 与 npm run typecheck 各 0。

V17–19、V28。新建资格与队列版本分开，外部更改后精确编辑不恢复整写权。Pi sequential 仍负责串行，失败封闭本轮，写后未知停止本次委托。V08、V20。同任务新调用号追加后退出 7 只见一个 x，获准诊断标记工具错误，无许可保持固定回复。允许下一轮读取、再下一轮精确修复后复验。此时尚未处理跨任务重复请求，交修正批 2。若原件被整写或失败后继续派发，停止本机执行并核对文件与回执。

## 修正批 2 · 回执、核实和披露（6007b31 起）

ADR-0026、0028、0029、0030、0035，V04、V07–11、V15、V17–22、V25–26、V28–29。沿用治理库 project_receipts。命令和原生写入都先占位，放行前持久化未知，写后核验完成才记文件终态。已核文件不混入命令历史。未知效果挡整个项目的新命令和写入，非零、取消等保留工作目录和命令摘要，挡同项目同命令。原调用号永不复用。核实绑定原操作、意图和状态，仅直连、同项目、根目录空闲时受理，不会执行命令。无法核实的缺行与历史来源矛盾继续拒绝，禁止删记录解锁。当前宿主清理失证仍停止派发。

同任务修复须先获准查看结果，另轮复读再精确编辑。一般诊断以提及文件名为线索，TAP 以断言为线索。它们不能证明任意脚本幂等或因果关系，不能自动识别等价改写的命令。受限路径或混入无法分离的标记时不发正文。已生成不代表模型收到。用户界面分别查账户和诊断许可，列出回执、耗时、清理状态、诊断省略原因与核实入口。治理库格式仍为 5000，结构摘要已变，沿用全新独立目录，禁止打开旧构建数据。

Windows 环境同修正批 1。证据在 m76-implementation/fix2。r01 治理结构摘要不同，重新用锁定 SQLite 计算。输出上界夹具连续字符被敏感检查拒绝，改普通有空格文本并保持容量断言。r02 结构和 M2（2/2）退出 0。r02、r03 repair 首败为 AppData 临时路径和双分隔符误拒，限定识别 Local/Temp 后 r04 退出 0，两轮中断首次启动均 0/0/1/1。r03 Web、类型和浏览器各 0。r05 项目及类型各 0，补原生写入和诊断关联后 r06 再跑 npm.cmd run typecheck、npm.cmd run build --prefix web、node evals/v5-m6/projects.ts 和 node evals/v5-m6/host.ts --browser。各退出 0。实际追加一次，换键与无关读改均不能复跑。确认只解锁新请求，再次执行累计两次。受限行替身命中 0，撤诊断后状态为 false，历史任务拒绝续发。隔离实例验证删除被拒，再模拟缺行拒绝新占位。浏览器停止后刷新核实无额外派发。若出现无依据复跑、未授权披露或无法核对终态，停止对应入口并逆序回退。

## 修正批 3 · 真实入口与增量反查

修正批 1 为 `6007b31`，批 2 为 `1b43cc0`。批 3 在此基础上提交测试与指南 `c1a357a`，再以 `995b095` 隔离故障副本。后两次只改测试和文档。最终程序树 src 为 `a551c65`，web/src 为 `5a8b969`。沿用 ADR-0026 至 0031、0033 和 0035。证据位于仓库外 `m76-implementation/fix3`。各组使用独立合成数据、真实子进程和回环替身。以下是确定性接线与产物证据，不能推断模型会自主选对工具。

| 场景 | 独立观察 | Windows | Ubuntu 24.04 WSL |
|---|---|---|---|
| A | 原 TAP 期望 99 实际 100，精确编辑后原测与 0/99/100/101 独立边界均通过。核原测试、运行计数和回执身份，跳过、假报告和掩盖子进程失败不能替代原测 | 通过 | 通过 |
| B | 列目录、读 package.json 取得入口。TS2322 后在同一提交任务中复读并修改 main.ts，重做类型检查。另轮任务核旧产物、构建、原测试和实际输出 18。编译器来自测试仓已装依赖 | 通过 | 通过 |
| C | 中文目录、两份 CSV、本地模块、ValueError、精确修复、三行复算合计 12。无 pip 虚拟环境中核实际解释器前缀 | 通过 | 通过 |
| D | 多文件 javac 失败后精确改 Main.java，重编译覆盖过时 class，核魔数、输出 42、原 Check 测试及源文件 | 通过 | 缺 javac，未运行 |
| E | 正常 HTTP 同一任务内读差异、改既有文件、再看差异。独立查索引对象、用户注释、未跟踪内容及文件身份 | 通过 | 通过 |
| F | 同名、重复和嵌套文件，独立枚举三项输出，逐一核内容、来源、原件身份，跳过指向合成兄弟目录的链接 | 通过 | 通过 |
| G | 同名遮蔽下的 Node 版本、真实路径和 Wrapper，另测缺命令、坏 PATH、失效 cwd 与监督拒绝 | 通过 | 通过 |

**Windows。** Node 22.23.5、内置 SQLite 3.54.1、npm 10.9.9，根与 Web 直接依赖和锁一致，六个 Pi 1.12.0。r01、r02 运行 npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts、node evals/v5-m6 下的 projects.ts、repair.ts、host.ts、node tests/performance/stream-projection.ts、node tests/governance/project-schema.ts 和 node tests/check.ts v5-m3 --run（5/5），均退出 0。r03 的 node tests/check.ts v5-ci --run 在 1b43cc0 加六个文件差异启动，运行中提交相同内容 c1a357a，27/27。其后 quick 3/3，node evals/v5-m7 下 host-recovery.ts 和 continuation.ts 带 --browser，node tests 下 security/credential-leaks.ts、security/permission-matrix.ts、governance/approval-cas.ts、governance/external-effect-recovery.ts 和 runtime/project-disclosure.ts 各退出 0。禁传命中 0，Docker 29.9.2。r04 在 c1a357a 重跑类型、npm.cmd run build --prefix web、基础门禁和 node evals/v5-m6/host.ts --browser，均 0。r05 在缺行夹具修正后重跑类型和 projects.ts 各 0。

**WSL。** w01、w02 用提交对象及 Git 树重建，核对已装依赖锁，使用 Windows 构建的 Web 和独立浏览器配置。启动提示用户 systemd 会话失败，前台运行可用。w01 类型、基础、quick 3/3、v5-m3 5/5、三组 --browser、流投影各 0。v5-ci 首轮 12/27 后 projects.ts 退出 1。模拟缺行时破坏了宿主关闭还会校验的治理结构。改在 SQLite 在线备份上先验触发器拒删，再模拟缺行并验证换号占位失败。原库照常验证，未修改生产关闭路径。w02 重跑类型、projects.ts 和被中断的后续 14 项，各退出 0。逐项核对选择器，12 加 15 覆盖原 27 个命令，保留首次聚合失败，WSL 的 D 仍未运行。

**安全与可靠性。** 在两端测两轮中断，接纳前、占位后、启动后及终态提交后首次启动数 0/0/1/1，重开不新增。两轮原生写后终态故障均留第一次效果，跨任务写入和命令未继续。实际 HTTP 分片发送转义合成凭据，含两次中途取消。检查下一请求、公开轨迹、SSE 和双库及 WAL 样本，未见禁传标记。成功和非零的缺诊断权回包相同。受限路径标记未进入替身，撤诊断后新消息 403、物理请求无增量。用户停止后刷新核实不自动派发。ADR-0031 用外部 sample.mjs 观察 tests/performance/watchdog.ts 的计时后数组，每端 60 对，脚本逐会话断言两次物理请求。独立排序取第 30、57 项。Windows 增量 p50 0.42 ms、p95 20.65 ms，WSL −79.18 ms、530.74 ms，均在 250/1000 ms 内。负中位数只描述该批波动。

**V25–V30 增量。** 对照 4738304，23 个 src 和 web/src 文件变化。复核上表 AC-06、COD-005、015、024–026、032–036 和 GEM-006 的调用点。四个直接本机工具仍为四个，通用 shell 接替固定入口。531 个程序文件反查无旧工具及列出的同义符号，唯一生产调用方 local-tools.ts，shell.ts 复用 command.ts、Pi exec、现有环境、独立截止和清理。文件继续复用 Pi 队列和 Diff。两种写效果复用一张回执表，没有新增运行依赖、第二套任务轨迹或原始输出落盘回读。基础门禁验证分层、冻结路径和锁。接纳、放行、在途、交付和后续请求仍分时核验。v5-ci 选取原 M6 文件，仍为 27 项，GitHub Actions 缺 Python/JDK 时 projects 子项现在返回失败。远程未执行，Windows 托管运行器的受控搜索路径仍须实测。

**放行限制。** 原生 Linux 按本轮安排留给后续 GitHub Actions，未触发。没有穷尽任意程序等价改写、跨流任意交错、所有时点的文件创建事件或首次记录、压缩、撤权和同端点重授的全部组合。未证明跨宿主互斥、同账户隔离、透明代理识别或对所有未知秘密的检测。人工核实只解除对应记录，缺行矛盾仍阻断。未执行真实模型、留出题、跨周和最终候选。保持 M8 未放行。遇到异常先停相应派发或交付，核查进程、文件、回执与费用，按修正批 3、2、1 逆序回退到匹配构建与独立数据目录。禁止改库、覆盖用户文件或重发未知效果。

## M7.6 修正 A–C 再核对

2026-12-28。基线 b696056，A fee79d7，B 78b3542，C 26a85c2。下列成绩只对应 26a85c2 及明确列出的分项。树 6c1439d7cd32c4587bb9ad81c96de00a2c0955f5，src b80b3c095987d8c625f19858d944a6db372c6585，web/src 8b45f4ef9bbc79c88066a73fc4bda9f44cf8eb61。原复核见本机 recheck-1798452641753/REVIEW.md。新证据在仓库外 m76-implementation/abc01。首败、修复和复验对应任务书末尾 A、B 记录及 commands.txt、exits.txt，各日志独立保存。全程合成实例与回环替身。

### 对照 ADR-0035 与原反例

| 编号 | 改动和复查 | 保证范围 |
|---|---|---|
| R1 | request-guard 复用已归属的 Pi 助手条目，核同轮前序 ID 和成功顺序。projects 非法参数、工具不存在、执行失败均未出现后续标记。正常精确编辑保留 | 缺证明就拆轮，不推测任意工具的成功 |
| R2 | 取消以 TAP 或文件名自动核实。诊断提到无关源码后，读取和尝试编辑未导致第二次追加。原操作只有用户核实能写 reviewed_at。原任务明确指定的可复验命令在另轮读改后有一次关联复验 | 必须预先知道相对子目录和命令，见[使用方法](../INSTALLATION.md#local)。未知命令先检查，再决定是否人工核实。工具无法证明编辑与程序效果的因果 |
| R3 | 未送模的成功和非零退出均用固定回复，禁止同一项目内相同工作目录与命令自动重取。regrant 与 extra-wsl 各两轮，新对话同端点补结果许可后实际仍只写一次，旧记录 withheld | 不识别任意等效脚本。成功复验也不证明先前无效果 |
| R4–5 | projects 实际子程序两次三段交错及方括号 raw 格式，Pi 公开历史和替身下一请求各片段零命中。split.txt 管道传入 node --input-type=module 验 256 种分配和正常对照。M2 检查超限、反序、控制符和长行 | 逐流有界检查，交错搜索超预算保守省略。不能识别任意编码、未知秘密或任意输出来源 |
| R6 | 项目累计数由回执插入触发器同事务更新。副本分别去除原生编辑、命令、未投影占位并恢复触发器，核同号、换号、冷开拒绝。真实宿主四断点实启 0/0/1/1，两次重开无新增。repair 底层各两轮 | 副本破坏和实际中断是两类试验。没有改 Pi 私表，不能抵抗同时篡改计数和记录 |
| R7 | 项目页和核实面板区分命令与文件、目录代次、命令指纹或受检路径、原摘要与目标摘要、复验引用和人工核实。未知原生写两个独立故障保留文件。过期确认、转发和同名换实体均拒绝，旧记录未改变 | 不保存原命令及诊断全文。未完成的写入不能宣称目标就是最终内容。原根失效不能由新根代签。核实不能解除宿主清理失证 |
| R8 | 同轮版本查询后独立追加明确报告未启动；另轮同项成功，文件恰有一字节 | 保留每轮最多一条命令。多个独立命令要分轮 |
| R9 | 目录上下文的指定接收方许可与普通文件许可分离。仅账户、账户加诊断均实际运行，无原生读写或文件披露 grant。撤文件披露后旧历史阻断，账户和诊断选择仍在。浏览器验证一次委托、续租、失联和停止 | 记住只在当前绑定内生效。原生文件许可关闭无法隔离同账户进程；启用诊断仍可能传出资料。工具搜索限受控路径。透明代理、账户克隆和跨宿主互斥无新增保证 |

### T2 判题与增量门禁

| 场景 | Windows | Ubuntu 24.04 WSL | 判定 |
|---|---|---|---|
| A | 通过 | 通过 | 4:33 实得 100、期望 99，原测和独立边界各 1。身份对齐后另验跳过、源改变、旧结果与执行前后计数。包装和伪日志样本可呈现 pass 1 |
| B | 通过 | 通过 | 完整项目一次委托发现、TS2322、修复、类型检查、构建、原测与产物另跑 18。零项及旧产物拒绝 |
| C | 通过 | 通过 | 中文路径、两份输入、三行合计 12、ValueError、虚拟环境，漏输入与截断被拒 |
| D | 通过 | NOT_RUN | Windows JDK 21，同目录编译器和运行器，Main.java 第 1 行、原测及 42、class 字节，错误主版本和外层 0 内层 7。WSL 缺 javac |
| E | 通过 | 通过 | 保持索引、未跟踪文件与用户修改，按任务前字节核对差异，错算索引基线或覆盖被拒 |
| F | 通过 | 通过 | 独立无 Git 祖先项目，重复内容分组、同名、链接、源身份、递归清单与副本字节 |
| G | 通过 | 通过 | 受控 PATH、Wrapper、实际程序身份、缺程序、缺模块、错误目录，配合 M2 坏解释器零启动。未安装软件 |

Windows 干净提交 typecheck、foundation、check-infrastructure、Web 构建、quick 3/3、v5-ci 27/27、watchdog、三个 --browser、credential-leaks、permission-matrix、approval-cas、external-effect-recovery、installation、project-disclosure、stream-projection 均 0。分项另有 v5-m3 5/5、v5-m5 4/4。WSL 用 wsl1/verify.sh 复核同树、复用同锁依赖和 Windows Web 产物，typecheck、v5-ci 27/27、三个 --browser 及 Watchdog 退出 0。WSL 启动报 systemd 用户会话警告，未更改系统策略。两个平台 27 均是脚本数。独立负例在 propagation 目录用占位子进程令 projects.ts 退出 73，真实 check.ts v5-m6 --run 也退出 73，仅证明传播。

ADR-0031 首次 Windows 60 对增量 p50/p95 为 17.875/353.896 ms。另用只读观察脚本在断言处留样，Windows 3.471/399.183，WSL 30.862/507.821 ms。sample.py 分别重算 raw.log 和 wsl.log 的 60 对，阈值 250/1000 不变。每会话两次物理请求由原夹具逐项断言，额外请求 0。

### V25–V30 与限制

对照 4738304，src 与 web/src 25 条路径变化，四个直接工具仍为四个，固定测试换成 shell，生产只由 local-tools 调用 runCommand。保留 Pi 原生队列、Diff、unsafe、sequential、whenBusy、NodeExecutionEnv.exec，M2 单一环境、截止、Job 和进程组监督。无裸回退、无旧五名生产或 M6/M7 调用，TAP 只做受检投影。没有新执行底座、运行依赖、锁变更、原始日志平台或同义测试工具。新增治理成本是目录上下文用途、回执关联与核对字段、每项目累计数、同轮前序核对和跨流检查。仅新装，同构建恢复。

AC-06、COD-005/015、024–026、032–036、GEM-006 涉及的授权、监督、输出及用户入口按上表复验。V25–26 原授权和在途撤权、V27 受管 T1 与嵌套隔离、V28 前台与 F2、V29 四视图相关入口和 T3 恢复分列。V30 本机增量反查保留限制。tests/check.ts、check-infrastructure 以及 ci.yml 的 v5-ci 选择未新增重复作业。没有重新运行 Docker 生命周期。尚未穷尽跨阶段压缩、流异常与取消组合、所有临时文件的系统级创建事件、各种工具安装位置、所有平台和时点的故障组合。替身预排不证明陌生项目自主发现或业务成功。

**不签收进入 M8。** 原生 Linux 留待单独授权的 GitHub Actions，未触发。T2-H、真实模型、自然跨周、最终候选均未开始。出现错误派发、泄漏、失去清理依据或必测缺证时按[退出条件](V5-IMPLEMENTATION.md#m76-exit)阻断对应放行，保留证据，按 C、B、A 逆序撤回并使用匹配构建的独立目录，不降级、重发或覆盖既有数据。

<a id="autonomous-verification"></a>

## M7.6 自主工作修正 · 路线 B

2026-12-28。以 7f5b715 为基线，af8ef94 补任务书和 0035，64b3486 接入实现，cc836e5 扩大判题。以下最终聚合对应 cc836e5，树 ad9cb208f26f3b8192f4f47a4b22e34887cb4f7b，src 7b4d4d91eef7246ad25a7d3f389431defcfe6872，web/src 3f74579fa604b53f2721763949a7ff668890b700。上节 R2 的预填命令限制和一次复验流程保留为历史事实。合成证据见仓库外 m76-implementation/auto01 的 commands.txt、exits.txt、各项日志、wsl1/verify.sh 和 percentiles.txt。两端 Node 22.23.5、SQLite 3.54.1、npm 10.9.9。六个 Pi 直接包仍为 1.12.0，两个锁文件无差异。

**首败与复核。** Windows 仅改任务输入运行 node evals/v5-m6/host.ts，退出 1，非零后读到原文件但编辑和命令均被拒。实现后 host1、projects1、repair1 退出 0。中断时 web1 无终态，npm.cmd run build --prefix web 另跑 web2 退出 0，保留大块提示。复核再加派发前版本比对，复用原生文件版本算法。audit.mjs 两轮逐项验证失权、目录链接、已核编辑、外部再改和新增文件。host2、repair2、type3、projects3、host3 均 0。刻意追加计数的底层夹具先拒绝直接注入复验编号，再独立核实后新执行。正常自主修复另由无预填任务验证。

| 用户目标与独立核查 | Windows | Ubuntu 24.04 WSL |
|---|---|---|
| A 金额边界，真实 TAP 99/100、原测试不变、复跑及 0/99/100/101 | 通过 | 通过 |
| B 子目录脚本、跨文件类型错误、重建、原测试、独立运行得到 18 | 通过 | 通过 |
| C 中文路径多输入、stderr、复算 12、独立解释器。使用 -B 避免生成字节码 | 通过 | 通过 |
| D JDK 21 多文件编译、行号、原测试、输出 42、内层 7 外层 0 | 通过 | NOT_RUN，缺 javac |
| E Git 差异返回 1 后仍可读改，原索引、工作区修改、未跟踪文件均保留 | 通过 | 通过 |
| F 非 Git 目录，单任务另存、建索引并复读，独立核来源、重名、重复及链接 | 通过 | 通过 |
| G 缺程序、搜索无匹配、错误工作目录后继续检查，拒绝同名遮蔽 | 通过 | 通过 |

**回执与安全。** R1、R2、R8 仍由 Pi sequential 和 unsafe 及同轮前序检查负责。两端同一任务两文件修复，穿插版本检查。三次验证输出依次为 1 2、4 3、4 5，原测试不变，退出 7/7/0，四条命令回执含一条独立检查。未改即重试、编辑同轮重试及第二次失败后直接重试均未启动。复验链不写 reviewed_at。声明验证后追加并输出伪 TAP 与无关文件名，编辑无关注释和换键未再次追加。R3–5 保留固定缺权回复、跨流秘密、敏感路径、SSE、WAL、转义参数检查。Windows 另跑 abc01/regrant.mts 两轮，新对话同端点补权仍只写一次，根替换拒绝核实。R6–7 保留缺行、原生写后终态故障、两轮四断点 0/0/1/1 和重开不增发、过期确认与转发拒绝。R9 账户、资料、诊断分别核权，撤文件披露后历史受阻。V25–30 增量复核覆盖原授权、在途停止、T1、嵌套隔离、F2、T3 和项目入口。生产 shell 单入口，退出任务首行解析，未增加通用审批、调度、数据库或 CI 作业。

**门禁。** Windows npm.cmd run typecheck、node tests/suites/regression.ts --check-foundation、node tests/check-infrastructure.ts、node tests/check.ts quick --run（3/3）、node tests/security/credential-leaks.ts 均退出 0。WSL 由 Git 导出核树，复用已锁依赖及 Windows Web 构建，npm run typecheck 退出 0。WSL 启动提示用户 systemd 会话失败，前台命令可用。两端 node tests/check.ts v5-ci --run 均 27/27 脚本退出 0，不能抵扣 D 缺测。node evals/v5-m6/host.ts、node evals/v5-m7/host-recovery.ts、node evals/v5-m7/continuation.ts 各加 --browser 均 0，覆盖窄屏、关页、停止、重连、草稿和恢复。Watchdog 使用 node --import 对应 sample.mjs 运行 tests/performance/watchdog.ts，逐会话两次物理请求，独立 sample.py 复算各 60 对第 30、57 项，Windows 增量 42.57/341.74 ms，WSL 13.52/711.57 ms，低于 250/1000 ms。

**限制与回退。** 模型从首次调用声明验证，不能事后改用途解锁。普通命令非零可继续独立调查，原样复跑仍受回执限制。计划验证前后和复验前按[安装指南](../INSTALLATION.md#local)有限比较元数据。仅抵扣另轮读过、宿主核验写入且当前版本匹配的编辑。检查超限不会提供自动复验依据，缓存、部分构建产物和并发写入可能使任务需要核账。时间窗口、跳过的依赖及 Git 对象、程序间接效果、项目外写入和等效改写无法全面判定。不能证明编辑因果或模型会主动选对工具参数。出现重复效果、授权串用、回执冲突或恢复补发即关闭入口，保留双库和产物，按判题、实现、合同逆序回退到独立基线实例。未重跑 Docker 生命周期，原生 Linux 留后续 Actions。未触发远程 CI，未进入 M8，未使用留出题、真实模型或自然跨周成绩。

<a id="m76-final-b"></a>

## M7.6 最终批 B1–B3

基线 e7c46d2，合同 431c9ed。证据在仓库外 m76-implementation/finalB01，按 commands.txt、exits.txt 和同名日志核对。Windows 显式使用 Node 22.23.5、SQLite 3.54.1、npm 10.9.9、六包 1.12.0。均为独立合成数据和回环替身。

B1。原回执增加未决变化标记，唯一后继排除明确未放行。普通资料可用时检查普通失败与验证失败，禁交付时对成功及失败一致核变化。任务内只给有唯一引用关联且首次至最终有效内容已变的候选复验资格。注释与引用启发式不能证明因果，歧义保守拒绝。未增加执行器或数据库。首轮类型检查发现可选输出，修复后 type2 为 0。probe1、host1 因新库结构摘要未同步失败，按内存新库重算后 probe2 退出 0。两个临时目录故障均为 7、未启动、0，单项修复只产生一条成功后继，两个无关候选零后继，普通及换任务追加均仅一字节。host2 暴露旧用例连续安排两次未核写入，分开核实并保留两次重复拒绝与同形回复，host3 通过。独立复核补整行、行尾、块注释、净撤回及派发门拒绝处理。repair1、schema、type3/4、files1 均 0，包含冷开未决写入、明确未启动和后继唯一约束。最终聚合另记。新库只支持同构建，回退用独立实例，禁止旧构建打开本批数据。

B2。仅在当前任务已收到原失败的情况下解释重复拒绝，保留同形的无结果保护。加入项目变化核账标签，按普通路径收敛扫描，独立复查后增加常见隐藏缓存、累计路径上限和原地改写反例。b2、web、type5、files2 均 0。grep 重复、未预声明及诊断省略均未重新启动，仍可读。生成文件后仍需核账。未扫描子树内的覆盖、无法证明的间接效果及启发式关联限制见安装指南。Web 有大块提示。

B3。最终执行提交 126a347512e90cab8c467062bffd41c1e6e5134c，树 cf8cadab1e426e20a728a2062beedec87db3f77b，src c71f631f33629417abbf267a0f61fdcad407c7cf，web/src 0f53b74fa534a50ed9093a1c43cc703c086e464d。type6、projects1 为初验。独立复核补 .gitignore 等用户文件、来源到副本映射及已发现目录和程序失效。最终按 gates.ps1、wsl.ps1、wsl1/verify.sh 串行核对。WSL Ubuntu 24.04 复用锁定依赖及 Windows Web 产物，导出提交和树匹配，systemd 用户会话及 localhost 转发有启动警告。

| 任务 | 判据及实收 |
|---|---|
| A | 真实 TAP 首败退出 1、期望 99 实际 100，复验 0、1 项通过，原测试不改，独立输入 0/99/100/101 得 0/99/99/100。另有跳过、外层零和伪 TAP 追加反例 |
| B | 随机子目录，从根列目录、读取项目脚本，原 tsc 命令先报 TS2322。项目配置 noEmitOnError，原命令修后重建，另行类型检查，原测试、独立产物均得预期 18。关闭该配置的对照实际覆盖旧产物，需核账 |
| C | 中文子目录、两个 CSV 和本地模块，-B 模式 ValueError 后修复得 12，复读输入未改。普通模式另验实际 pyc 和失败后核账 |
| D | Windows JDK 21 文件身份和版本、行号、同任务编译修复和运行 42/1。拒绝正确输出后退出 7，外层 0 与内层 7 分列。WSL 缺 javac，NOT_RUN |
| E | 索引、用户修改、原未跟踪文件、.gitignore、其他工作树文件身份和内容不变。仅目标有预期差异 |
| F | 非 Git，独立枚举，三份原件和副本，重名和重复内容保留，索引对应，目录链接未跟随 |
| G | 实际程序位置、版本、同名遮蔽、缺工具和模块、无匹配重复后继续读取、发现后移动目录及程序，原目录拒绝。另有宿主 PATH 异常和解释器缺失对照 |

Windows 和 WSL 均以预排回环替身实测。多轮 7/7/0 三条关联验证及一次独立版本检查，测试专有项目外文件恰有三个启动标记，逐轮实收对应第 3、8、12 个物理请求。无人工核实。项目外标记亦说明项目对照不能证明无间接效果。R1/8 仍按前序、同轮和串行检查，R2 另有双失败、无关改动、原地缓存和跨任务改写，R3–5 保留禁交付同形、跨流、转义、SSE、双库与 WAL，R6/7 有未启动纠正、缺失、冷开、终态故障和四断点实启 0/0/1/1 两次重开无增发，R9 分开核三项许可。V25–30 增量覆盖原授权、撤权、T1、隔离调用者、F2、前台、四视图相关入口和 T3。仅扩展既有用例，保留单一执行入口、Pi 队列和监督。两份锁文件与依赖无变化。

Windows type7、foundation、infra、quick 3/3、ci 27/27、hostbrowser、recovery、continuation、regrant 两轮、cred、watchdog 均退出 0。WSL typecheck、v5-ci 27/27 脚本退出 0，不能抵扣 D 缺测。

两端均完成 host、host-recovery、continuation 的 --browser，含窄屏、停止、双击、重连、草稿及错误实例相关路径。Watchdog 原测试每会话恰好两次物理请求，预热后各 60 对。用 abc01/sample.mjs 在采样后取两数组，python ../abc01/sample.py watchdog.log wsl1.log 独立取增量第 30、57 项，退出 0。Windows p50/p95 为 24.14/384.50 ms，WSL 为 -15.33/428.71 ms，均满足 250/1000 ms。负中位数只代表本次采样差异。原始样本及复算见两个日志和 percentiles.txt。

**放行判断。** 已复现的两项高优先级问题有独立正反例关闭，原委托普通修复无需用户预填或逐条批准，所测安全与恢复路径未见实质回退。按约定完成 M7.6 本地签收，可另行启动 M8。当前仍停在 M8 之前。没有触发远程 CI、使用真实模型、运行留出题、自然跨周、完整候选回归或重新验证 Docker 生命周期。原生 Linux 留后续 Actions。

**剩余边界。** 首次未声明用途、原授权或关联证据不足不允许自动重复。引用线索有误判，注释与空白归一化也可能拒绝只修缩进的有效修改。项目扫描受 2 万项、约 3 秒和受限子树约束，无法覆盖任意间接效果。部分产物先核账，无法判定任意等效调用。子程序创建的非空临时目录可能保留，不递归删除不可信内容。若出现重复写入、授权串用、恢复自动重发或回执冲突，停用可信本机，保存双库和产物，按 B3、B2、B1 和合同逆序回退到独立同构建实例。
