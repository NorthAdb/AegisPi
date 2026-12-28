# AegisPi 5.0.0 候选说明与验收记录

[草稿 PR #11](https://github.com/NorthAdb/AegisPi/pull/11) 仅验证。功能、个人环境切换、正式发行均待签收。请使用[全新安装指南](V5-INSTALLATION.md)。未经核对，不将旧实例、Vault 或备份交给新版本。

## 从 v4.1.0 到候选

- 项目可以延续已确认的进度、限制和下一步。新对话先选项目，再查预览、接收方和使用期限。一般表达偏好放在 Persona。纠正项目决定后，用新对话核对来源与版本。换项目时不能带出前一项目的进度。
- 普通文件工作先选受管目录。只开放必要的读取、发送与另存范围。核对交付文件、引用和逐笔明细。复杂计算可用受限计算工具，下载和隔离执行另走 Docker。用户资料、原始知识页和命令诊断各自受控。
- M7.5 收敛为单一装配。旧阶段、信任档、影子执行、旧技能脚本与直接升级退出。拒绝旧输入。M7.6 将前台从固定项目测试扩展为可信本机工作。可直接提出修复目标，不需要预填命令。授权前先读[账户风险和撤销](V5-INSTALLATION.md#local)。
- 可信本机默认关闭，账户委托、原生文件和一般命令诊断分别确认。账户能访问目录之外。只在已信任的项目和账户使用。普通命令默认 30 秒，最长 120 秒，单行最多 2048 UTF-8 字节。停止后检查回执、实际文件和外部效果。部分写入或回收未知时先核实。只有空白、缩进或注释变化可能被保守拒绝，元数据扫描也无法识别全部间接效果。 Windows PowerShell 预载 Utility 和 Management。其他模块请用模块限定名或显式 Import-Module，避免缺失命令触发全机模块搜索。

## 架构、验证与回退

Pi 1.12.0 负责执行轨迹、工具队列和原生文件操作。宿主负责项目、知识、选择及披露、审批、预算、命令监督与回执。前台每轮最多一条末位命令。自主复验须在原条件下事先声明验证，收到获准诊断、完成相关修订并确认没有未决写入。后台与嵌套调用不继承。Windows Job 和 Linux 进程组负责生命周期，均不提供账户隔离。

[测试入口](../../tests/README.md)与[执行附录](V5-M8-ACCEPTANCE.md#engineering)配套。新检出先装两套锁定依赖并构建 Web，再按下表核对。下表登记验证责任和反例，成绩另列。Windows 本机与 Actions Ubuntu 分别取证。每项正反例至少一次，关键撤权、取消和恢复每个断点至少两轮。WSL 单列。路径以仓库根为准，组名使用 node tests/check.ts 追加 --run，脚本使用 node，浏览器参数另列。

| 编号 | 入口或分组 | 独立核对 |
|---|---|---|
| V01 | v5-m0、两套 npm ci、foundation | 工具链、SDK、锁与实际文件，拒绝相邻假成功 |
| V02、V03 | v5-ci 的 m1/open、catalog、missing-price、wire | 错版、缺价、无授权时零派发 |
| V04、V10 | v41 三批 in-flight-revocation、pinned-cancellation、stream-recovery | 在途停止、旧授权不复活、费用仍对账 |
| V05–07 | v5-ci 的 m2/admission、check | 错路径、后代回收、输出分流和边界 |
| V08 | installation、operations 或 posix-management、storage-and-budget | 空目录、断电、单库调包、回退水位、还原受限 |
| V09、V11、V12 | m3/choices、project-disclosure、m7/background | 文件、执行、压缩、后台分权，七日到期、换项目与纠正 |
| V13–16 | m5/files、report --browser、code-mode --limits | 源不变、另存、撤销、资源上限，分组报表与 M0 逐笔判题分开 |
| V17–19 | m6/files、repair、projects、host --browser | 精确编辑、授权、真实启动、修改前后测试和独立产物。留出另验 |
| V20 | m7/host-recovery、compact-recovery、installation | 四断点启动 0/0/1/1，两次重开无追加 |
| V21 | v41 浏览器、sidebar、workspace-and-memory、m7/continuation --browser | 桌面与窄屏、停止、草稿、断线和注销 |
| V22 | m6/host --long、m7/compact、watchdog | 压缩与停止，60 对每会话两次物理请求，增量第 30/57 项 |
| V23 | regression、research、follow、workspace、docker | 审批、外部效果、知识、Worker、MCP、下载与执行隔离 |
| V24 | 候选树、作业明细、真实任务账本 | 两端一致、漏项、干预与费用 |
| V25–27 | project-schema、choices、project-disclosure、m5/report | 原依据、工具准入、单一受管提交与引用 |
| V28–30 | m6/projects、m7/host-recovery --browser、[退役清单](V5-M75-CLOSURE.md#v30) | 单次执行、未决保护、四视图、旧入口拒绝、差异复核 |
| G01–03 | permissions、vault、security、M0、隔离实例 | 路径、披露、密钥、假成功和零真实效果 |
| G04–06 | 全回归、PR、四项 --browser、证据目录 | 双端检出、真实操作、日志、分母和未运行明细 |

版本准备按 [0036](../adr/0036-m8-version.md)。治理格式 5000。构建身份包含两套源码、清单和锁。停机后仅向独立空目录还原同构建配对备份。旧环境使用原构建及原配对备份。禁止改标、补表、覆盖源目录或自动重发未知效果。参见[回退矩阵](V5-IMPLEMENTATION.md#rollback)。
