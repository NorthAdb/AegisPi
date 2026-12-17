# 全仓源码审计 · 2026-12-17

基线 v4 @ dc99358。优先消除同一规则多处实现的情况。文件大小只用于决定阅读顺序。下列顺序也是独立回退的边界。

## 范围和方法

对 git ls-files 返回的以下目录，以非空白结尾前的物理行计数，含注释。web/public 仅计 JS。Dockerfile、HTML、清单、构建配置及 CI 是入口核对项，未计入程序行数。

|位置|文件|行|主要职责或风险|
|---|---:|---:|---|
|src/index.ts + cli|2|1943|启动配置、连接注册、关闭与独立 trace|
|src/web|7|6625|路由、授权、快照、事件流|
|src/runtime|48|16555|SDK、会话、后台任务、恢复与发件箱|
|src/capabilities|54|14808|资料处理、连接器、定时器、沙箱与工作区|
|src/governance|42|14503|审批、预算、迁移、跨进程状态|
|web/src + web/public|63|15570|浏览器请求、视图、CSS、离线入口|
|docker + scripts|7|1340|隔离进程与本地管理|
|tests + evals|180|58267|作为调用方与验证面，未逐例复审|

使用仓库 TypeScript 解析相对 import、再导出和字面量动态 import，排除整条 type-only 声明。对程序文件做双向可达性检查，未发现多文件运行时环。独立核对无入边文件，宿主、trace、前端 main、主题和 Service Worker、IMAP 子进程、Docker 下载器/代理/执行器、评测用 cognitive-bench-fork 均有独立用途。未发现可以直接删的整模块。动态路径、外部调用、运行时事件顺序不由此证明。对函数体文本比对、单文件符号和 tsc 未用诊断再人工复核。未对每条路径做安全审计。

## 处置与批次

|批次|动作|对象与依据|验收|
|---|---|---|---|
|1|删除|client/api 的 formatMicroUsd、extractThinking 仓内无消费者。删除 aegis-policy 未用导入 confirmRoutineDraft 和 sandbox/resources.start 未读绑定，保留 get(role) 的未规划资源异常|类型、构建、资源生命周期|
|1|合并|ApprovalsView 的提醒日期与 workbenchFormat.localInput 语义相同，统一使用所选时刻偏移|空值、跨时区、夏令时|
|2|拆分|client/api.ts 1436 行。先移出请求、超时和 401 清理，再移出雷达调用。研究、关注直接依赖请求模块|构建、401 清草稿、登录失败例外|
|2|重构|Wiki 搜索复用 JSON 请求，保留原有取消和缓存策略。Wiki 巡检从 radarApi 迁往认知接口|请求路径、方法、非 JSON 错误|
|3|拆分与合并|server.ts 4600 行。快照和审批列表共用到期、挑战、回执脱敏与状态展示。各入口保留授权、查询范围与独有字段|权限矩阵、到期边界、撤权、UNKNOWN|
|后续|拆分|harness.ts 4061 行，先隔离会话只读投影，再考虑 3719 行起的审批重放与发件箱。index.ts 1866 行的连接注册独立于关停。aegis-policy.ts 1917 行按工具族拆分|须先补关闭竞态、断点恢复与工具拒绝的特征测试，保持 SDK 单入口|
|后续|重构|ChatView 1395 行、ApprovalsView 1387 行按交互状态拆分。将待办编辑与聊天附件作为首选，先记录切换会话时的草稿行为|浏览器、键盘操作、切页、窄屏|
|保留|保留|db.ts 1641 行的迁移顺序、approvals/effects 冻结路径、importer 的路径检查与回滚、routines 的时区与错过调度、models 的请求防护、Watchdog 和 SDK 各自的 abort 生命周期|不能仅凭长度或相同片段合并。涉及边界、锁或解冻先走 ADR|
|保留|保留|版本化 API、SQLite 历史结构、Docker 恢复标识、独立测试入口及兼容夹具|外部协议与恢复依赖，不能按阶段名批删|

本轮实施 1–3。后续项须先建立行为基线再逐项裁决，避免同批改动投影和持久化。历史签收、私有资料与正式 Wiki 不在改动范围。

## 三批落地结果

在 codex/source-audit 上按顺序提交 ff2d607、b07184e、cde8dcb。每批可独立审阅，回退按逆序。与 dc99358 相比，源码与测试净减 66 行。新增 src/web/approval-view.ts、web/src/client/request.ts 和 web/src/client/radar.ts。只读展示保留入口差异，快照含任务与调用编号，列表含分级、自动签发、撤权计数与创建时间。

Windows，Node 22.23.5，npm 10.9.9，Docker Server 29.9.2。以下按对应批次执行，未将此前发布 CI 计入本轮。

|命令|退出码与结果|
|---|---|
|node tests/suites/regression.ts --check-foundation|0，基线与第三批分层、冻结和完整性通过|
|node tests/check.ts docker --run|首次 1，卷创建返回空状态。未改门禁，再跑 0，生命周期及隔离 2/2，控制资源保留、阻塞删除、重试与零残留通过。未确定首次失败根因|
|npm run build --prefix web|0，前两批各一次。第二批主 JS 905 kB，仍有大分块警告|
|npm run typecheck|0|
|node tests/governance/core.ts|0，含两视图撤权脱敏|
|npm run test:permissions|0，审批 CAS、外部副作用恢复通过，矩阵 25/25|

另用临时 Node + esbuild 脚本模拟 fetch 与窗口事件，验证纽约夏令时跳变、空值、登录 401 保留草稿、搜索 401 触发清理和事件、非 JSON 响应及取消信号传递。退出 0，仅作本地抽查。未跑 Linux、完整回归、浏览器视觉、真实模型或自然任务。

## 下一轮优先顺序

1. 先给会话读取补特征测试。16 个文件直接以 import type 引用 AegisHostRuntime。优先缩小读取方所需能力，复用 conversation-transcript。覆盖受限来源、会话消失、上下文估算和后台工具状态。保持导出接口，避免同时改观察者和持久化。
2. server.ts 仍有 133 处单行 app 路由注册匹配。下一组按只读查询拆出，逐路由对照 401、403、撤权与响应字段。写入路由和 SSE 留后。前端先分析主包依赖再决定延迟载入位置，单纯移文件不能减少首次下载。
3. 根与 Web 私有包版本仍为 2.0.0-week1 和 2.0.0-stage2，导致 npm 输出与产品版本混淆。另立 ADR 评估清单、锁、完整性记录同步更新，本轮保持原值。
