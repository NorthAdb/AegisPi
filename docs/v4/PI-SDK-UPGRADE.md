# Pi SDK 升级评估 · 2026-12-17

基线 b1c6a59 与 a6c67f9 的树一致。上游 [发布](https://github.com/earendil-works/pi/releases/tag/v1.10.0)、[Durable 变更记录](https://unpkg.com/@earendil-works/pi-durable@1.10.0/CHANGELOG.md)、[应用 SDK](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/docs/sdk.md) 与 npm 发布包 dist 一起核对。六包 latest 均 1.10.0，声明 Node >=22.19.0。收益以修复和维护成本衡量，未做吞吐量或常驻内存基准。

## 版本差异

- 1.6.1 已有破坏性接口变动。事务内 admit 保留检查点和投递的原子性，事务外 submit 不变。压缩拒绝改用 kind，模型披露拒绝和影子回放都要覆盖。SignalState 改用 kind，存储的 memo 仍按原结构验证。执行工具返回平铺的 sleep，beforeTool 审批门仍返回嵌套 sleep。逐项检查调用位置，禁止批量替换所有 sleep。
- 1.7 至 1.8 重点是 SQLite schema 3 对索引字符串的迁移，异常 NUL 或孤立代理项会阻止迁移。SQLite 扫描复用绑定参数，观察器释放首个 revision，修复代码模式截断。宿主使用 Node SQLite，无自定义 FileSystem 或 JSONL 远程存储需要补 flushDir。
- 1.9 至 1.10 重点是工具搜索、命名空间与延迟注册。工具可等待连接最长一分钟。pi.tool 5 的 migrate 对 v4 保留检查点。旧版读新文件不在支持范围。别名及连接期间撤权需按最终解析到的工具重新授权。现有宿主保持显式注册，未启用待连接命名空间。
- 解析差异包括 pi-schema 去重、pi-images 0.1.1、Google GenAI 2.32.0 → 3.6.1、cross-spawn 7.0.6 → 7.1.2 和 pi-ai 下 AWS credential-provider-node。检查包树与真实锁，官方模型目录价格版本随库更新，自定义定价不变。合成模型不证明真实云端兼容。

## 复用决策

|调用方|交给 Pi|继续由宿主负责及原因|
|---|---|---|
|harness、conversation-view、conversation-transcript|LiveDoc 即时快照、entries、context、长订阅|可见性、附件、来源撤回与流式叠加。执行根一次性观察器可换快照，必须保持输入序列、first、任务回退与 worker 缺失时拒绝|
|background-workers、watchdog、invocations|子会话归属、事务投递、结算信号、恢复|父任务预算、撤权和循环熔断。Pi 的完成状态不能证明外部系统完成写入|
|aegis-context、aegis-policy、shadow-replay|压缩、暂停、信号、分支|披露前置检查、跨库发件箱、独立影子授权和 UNKNOWN。不能以 SDK 重试替代防重发|
|models、telemetry、stream-pipeline|模型目录、流事件、阶段归属、用量|DNS Pin、密钥扫描、请求前预算预留及失败结算均早于或独立于最终 usage|
|code-mode、mcp-bridge、tool-images|运行沙箱、协议、工具搜索与标准消息|只读许可、定义哈希、嵌套调用授权、输出限长与图像入库约束。原生图像处理不能证明凭据隔离|
|trace-boundary、恢复与备份|SDK 打开及迁移、只读副本验证|配对、身份、WAL 和独占锁。现有计时查询仍依赖私有 entries 结构，留在 runtime，后续以公开 API 验证分页和时序后再替换|

应用 SDK 提供 CLI 同源的会话、工具、资源管理。现有宿主以 Harness 的持久任务、治理库和独立 Web 会话为核心，尚无证据表明增加第二套会话管理能删掉上述治理逻辑。暂不引入 pi-coding-agent、额外 Agent 循环或 Chord 应用层。保留 chord/context 的取消传播。优先减少手写状态读取，不合并各自有生命周期的中止控制器。

## 隔离试验

Windows Node 22.23.5、npm 10.9.9、SQLite 3.54.1、Docker 29.9.2。git archive a6c67f9 解包到临时目录，npm install --ignore-scripts --save-exact --no-audit --no-fund 加六个 1.10.0 包退出 0，npm run typecheck 退出 2，12 项同 SOURCE-AUDIT。以下为临时适配后结果，均为合成数据。

- node tests/runtime/<名称>.ts 的 sdk-streaming、sdk-durability、sdk-replay、code-mode、background-worker、shadow-replay 均退出 0。背景任务三处崩溃各一份报告。sdk-compat 首次 1，S4 在降级资源检查被拒，未查明瞬时原因，未放宽检查，复跑 0。mcp 首次 1，归档无 web/dist，补入基线构建后复跑 0，审批前和定义变化后均零调用。
- 临时拆分 sdk-streaming 的 BP1，node old/tests/runtime/seed.ts --data-dir seed 在旧版提交决策发件箱后关闭。复制两套目录，分别运行 node tests/runtime/resume.ts --data-dir upgrade2 与 node old/tests/runtime/resume.ts --data-dir rollback2。初版脚本漏带 BP2 辅助函数退出 1，补齐并从原备份重建后均 0。BP1 投递 delivered，BP2 重投 closed，两处消费次数均 1。简化治理表，BP2 在各自版本内创建。
- node pair.ts old 退出 0，使用真实宿主合成夹具，旧版生成配对备份，新版验签并连续启动两次，旧版验证原备份、成对恢复再启动，epoch 一致。复现脚本见 tests/migration/pi-upgrade.ts，参数为可信的独立旧版源码根目录，需已按旧锁安装。未试验生产数据库、真实模型或线上副作用。

## 落地与验证

### 模型目录与迁移前核对

使用两套独立 npm ci 的 src/runtime/models.ts 导出 listOperatorModelCatalog()，按 provider.id 与 model.id 比较，未读取用户配置或请求云端。两版各 43 个提供商，模型 1698 → 1689，apiKeySupported 项 1258 → 1277。全部新增 216、移除 225，其中支持 API Key 的新增 194、移除 175。保留的 API Key 项有 157 个 cost 字段变化、49 个最大输出变化、36 个上下文窗口变化、48 个思考档位变化，分类有重叠。保留项的 API 与默认地址没有变化。

切换前核对已选提供商和型号、预算预留及输出限制，尤其是旧版 openai/gpt-4、openai/gpt-4-turbo 等已离开内置目录的项。移除项在 standard 内置解析中均返回 null。宿主会提示重新选择，另有显式配置时仍应核对实际使用的配置。不能凭型号相似自动替换，不能绕过 strict 或把原密钥转到其他目的地。deepseek-flash 两个已核验端点按旧版合同逐项比较。自定义端点不跟随内置目录变价。

### 运行时与门禁

- 0aec4dc 至 3f748d3 用 LiveDoc 快照替换执行根的一次性观察器，保留长期事件订阅。工具暂停时排队消息不进入原 run 输入，快照与观察器一致。别名可读，写别名、未知工具与定义变化后均无额外 MCP 请求。1bed62e 将决策工具与持久信号移出 aegis-policy，保留信号名、版本、memo 键与审批门。取消及到期共用输出，恢复时核验决策编号与版本。
- Windows Node 22.23.5、npm 10.9.9、SQLite 3.54.1、Docker 29.9.2。npm ci --no-audit --no-fund、npm run typecheck、node tests/suites/regression.ts --check-foundation 退出 0。node tests/suites/regression.ts --evidence-dir <独立目录> 首轮 regression_32114d67 退出 0，静态 7/7、动态 59/59、权限矩阵 25/25。启动于 0aec4dc 加执行根快照改动，期间补交测试和 CI，决策工具拆分前。1bed62e 上类型、分层、node tests/runtime/stream-host.ts 和 node tests/migration/pi-upgrade.ts <旧源码根> 均退出 0。
- 复验时 git archive b1c6a5964a66796fd48dff4ef7be20b414747311 解包至独立旧目录，npm ci --prefix <旧源码根> --ignore-scripts，当前目录 npm ci。迁移测试只创建临时数据，在旧执行工具休眠后停机，旧治理代码提交回答，备份时发件箱为 PENDING。新版投递、再次启动、旧版成对回退后各检查 ACKED 和消费计数 1。累计替身请求应为 2、2、3。CI 使用固定旧提交，测试脚本参数只能指向可信源码。
- Linux node:22.23.5-bookworm-slim，a463aad 与旧归档分别 npm ci --ignore-scripts，当前另装 Web 锁。首次 --check-foundation 退出 1，归档缺 Git 历史，容器补装 Git 时软件源不可用。另跑 npm run typecheck、npm run build --prefix web、npm run test:sdk-compat、node tests/migration/pi-upgrade.ts /old、node tests/runtime/sdk-streaming.ts、node tests/runtime/code-mode.ts、node tests/runtime/posix-management.ts 均退出 0。容器成绩不含冻结路径门禁，须由完整检出的 CI 验证。

### G0–G4 · 运行时与工具治理

以 cffa58d 为基线，至 04fdc15，harness.ts 从 3973 行降至 3682 行，aegis-policy.ts 从 1711 行降至 399 行。git diff --shortstat cffa58d 04fdc15 -- src 为 1744 增、1697 删，净增 47 行。主要收益是缩小职责范围和修复失败清理。

- pi-sdk/signal-delivery.ts 负责投递和重放，复用审批键选择、载荷及重复校验。宿主保留单次排空、暂停、关闭等待和 epoch 来源。审批冲突隔离与业务决策消费仍由治理事务分别判定。决策消费本身可写 ACKED，验证消费次数和重启结果，不能假定回调阻塞时记录必为 PENDING。
- 正常启动与轮换后共用调度放行。首次排空故障曾留下 READY 宿主，新增注入测试先复现，再验证 STOPPED、拒绝接单与原目录重开。启动失败先停调度，执行服务按序尝试关闭，保留原始异常，不为未验证库对写检查点。
- 工具实现按外部写入、委派和读取、工作流、第三阶段与自定义 MCP 分组。策略入口保留注册顺序、阶段、授权、审批及输出扫描。SDK 金丝雀直接调用 submit 和 wait，删除仅测试使用的包装、无调用方的结构化摘要和简单 resume 转发。
- 锁定版的 readSignal 在任务与钩子中读取自身状态，包入口未导出按任意任务 memo 读取的内部函数。跨任务重复审批仍在适配层用单处键格式校验，保留 sdk-compat 探针。EntryQuery 支持 ID 范围，SqliteStorage.open 会执行迁移检查，Node 适配选项未提供只读打开。离线 CLI 保留 trace-boundary 的只读查询与身份校验，未对原库打开可写存储。未做分页性能对照。

Windows Node 22.23.5、npm 10.9.9、Docker 29.9.2，分步执行 npm run typecheck、node tests/suites/regression.ts --check-foundation、node tests/runtime/<名称>.ts（stream-host、code-mode、mcp、sdk-compat）均复验退出 0。32aef8b 对应改动另跑 node tests/migration/pi-upgrade.ts <旧源码根> 退出 0。stream-host 两次在降级资源检查失败，复跑通过，未放宽检查。MCP 一次点击后审批仍 PENDING，手动终止测试，增加 10 秒审批落库断言后复跑，写入一次，未重复点击。两处间歇现象尚未确认根因。

### H1–H4 · Web 服务和浏览器

从 3881a1b 到 ff6bbcd，server.ts 从 4399 行缩到 791 行，ChatView.tsx 从 1333 行缩到 1197 行。生产目录 src 和 web/src 合计净增 158 行，主要增加路由模块的导入、类型与注册。没有改动依赖或数据库。

- d54d570 提取 16 组路由。用 TypeScript AST 对比 3881a1b 的 143 处 Hono 注册调用，统一两处关闭状态的读取形式后，调用文本与顺序一致。循环展开的端点数另计。后续 46e6574 合并了来源授权检查和研究、追踪请求的解析，保留各自错误码与追踪异步返回前的登录复查。
- 注销时卸载整个控制台。合成浏览器延迟交付会话创建成功响应，修改前旧会话 ID 被重新写入导航。修改后检查导航、请求次数及重新登录后迟到的 401。快照请求与事件连接一同清理，去掉没有消费方的逐帧全文历史。审批、决策和规则列表只应用最近一次加载的结果。
- 审批、审计、研究和追踪按需加载。Windows Node 22.23.5、npm 10.9.9，npm run build --prefix web 和 node tests/browser/sidebar.ts 退出 0。Vite 入口从 G 的 733.53 kB（gzip 243.94）降至 639.12 kB（gzip 211.49），仍有 500 kB 提示。合成空聊天页通过 Resource Timing 统计 .js 请求，按需加载前的会话修复版和此版各 2 个脚本，解码后合计从 754585 降到 648760 字节。未计入其他视图首次打开时的额外请求，未测量真实网络延时。
- 浏览器点击助手在两次动画帧后复核目标和坐标，直接使用通过检查的位置，按下和抬起各发送一次。未证实 G 批 Edge 超时与点击位移存在因果关系。

### I · Pi 复用与历史代码清理

36bcac7、93c5db4、c8863a4。以两版独立安装的发布包和本仓库调用点为准。检查 src、web/src、tests、scripts 和 evals 内的导出引用，再核对仓库内字符串、动态调用与历史入口。相对 54fd99d，生产目录 9 文件增 37 行、删 170 行。相对 b1c6a59，整个专项生产目录 51 文件增 6086 行、删 6039 行，净增 47 行。拆分减少了单文件职责，整体代码量略有增加。

|范围|裁决和依据|回归|
|---|---|---|
|目录、思考档位、槽位|使用 pi-ai 的 getProvider、getModel 和 getProviders。注册表只读元数据，禁用环境与文件认证。SDK getModel 按 ID 查首项，原槽位 Map 取末项，故增加提供商和模型 ID 唯一性断言。保留宿主 strict 合同、端点和价格上限|model-reload、native-thinking、pi-upgrade|
|请求和认证|依据 [ADR-0020](../adr/0020-model-egress.md) 去掉通用反射转发。宿主为两种 Simple 请求预留并结算。SDK 的 calculateCost 基于返回用量，无法提供请求前准入。Code Mode 继续关闭 models。禁止直接取提供商、刷新认证和调用延迟、图像生成、分类接口|research/adapter 逐项拒绝 17 种调用，验证未发送。模型适配器按 LF 校验 SHA-256|
|SDK 边界|锁定已审查的 14 个公开导入路径。检查字面量导入、导出、类型和动态导入，不能识别运行期拼接。保留 signal-delivery 的跨任务 memo、trace-boundary 离线只读计时和阶段遥测探针|cli-boundary 的 Chord、私有路径和应用 SDK 反例，sdk-compat|
|历史兼容|删除 10 个无仓内消费者的导出，包括同步 Docker 写入者检查、旧 Stage 1 转发、单条决策读取、漂移记录辅助函数、附件包装及未使用类型和散列辅助。保留异步写入者检查、实际授权及漂移隔离路径。仍需读取旧 Watchdog 窗口、Vault 旧路径及历史迁移，保留这些兼容分支|权限、MCP、工作区、附件、旧库与历史套件|

### J · 跨版演练与合成性能

6f61f0b。Windows Node 22.23.5、npm 10.9.9、SQLite 3.54.1、Docker 29.9.2。node tests/migration/pi-upgrade.ts <独立旧版根目录> 退出 0。旧版休眠决策拒绝非所有者、过期版本及第二次改答，产生一条待投递记录。分别篡改副本清单的摘要和 epoch，恢复均被拒绝。新版、重开和旧版回退三次均验证运行中拒绝覆盖、八路并发排空后选择不变、消费一次，累计物理请求为 2、2、3。并发调用发生在宿主启动后，投递中阻塞由 stream-host 另测。

Windows 分项 node tests/architecture/cli-boundary.ts、node tests/research/adapter.ts、node tests/runtime/<名称>.ts（model-reload、native-thinking、code-mode）最终均退出 0。model-reload 两次等待合成宿主启动超过 20 秒，独立复验通过。未放宽限时，未定位到单一原因。额外运行 tsc --noEmit --noUnusedLocals 发现测试文件存在未用绑定，未将这一诊断模式计为正式门禁。

用 git archive 分别导出 b1c6a59 和 cffa58d，按各自锁 npm ci --ignore-scripts。每次以独立进程运行 node tests/performance/pi-host.ts <可信源码根目录>，在临时双库新建会话，提交一条消息并等待空闲，随后核对回复。每版每轮预热 3 次、计入 30 次，物理请求恰为 33 次。三轮依次轮换起始版本，各版合并后取第 45 和 86 项，单位毫秒。不含导入、启动和回复核对时间。

|版本|p50|p95|
|---|---:|---:|
|b1c6a59 · 1.6.0|49.07|63.38|
|cffa58d · 1.10.0|64.47|91.07|
|6f61f0b · 1.10.0|61.43|88.64|

与旧版相比，两组 1.10.0 在此轮回放均较慢。候选 p50 增加约 12 毫秒，p95 增加约 25 毫秒。这个测试涵盖宿主和环回模型，不能把全部差值归因于 SDK。ADR-0017 的 Watchdog 门禁单独测量开启与关闭的增量。未测真实模型、生产库或公网延时。

全量回归结束后加分段计时并按同样顺序再做三轮。每格为 p50 / p95 毫秒，分位数不可直接相加。

|版本|创建|提交|等待空闲|合计|
|---|---:|---:|---:|---:|
|b1c6a59|8.50 / 14.53|7.65 / 13.05|24.27 / 34.93|41.14 / 55.63|
|cffa58d|7.67 / 13.34|7.03 / 11.20|22.40 / 34.85|37.84 / 51.75|
|候选|7.86 / 14.43|6.85 / 12.48|22.14 / 32.22|38.41 / 49.63|

第二组中三版最耗时的阶段均为等待空闲，候选相对旧版的总耗时差值反向。两组各自串行，但未控制操作系统缓存、后台负载和 Docker 状态。保留两次观测，不能据此判断升级产生稳定加速或稳定退化。未调整计时阈值。

### K · 验收与上线边界

6f61f0b 在上述 Windows 环境执行 node tests/suites/regression.ts --evidence-dir <独立目录>，regression_9f19875b 退出 0。静态 7/7、动态 59/59、权限矩阵 25/25，Watchdog 增量 p50 1.18、p95 39.77 毫秒。按 aegispi-test 名称筛选的容器、网络、卷均为零。[GitHub Actions](https://github.com/NorthAdb/AegisPi/actions/runs/50061255279) 11/11。之后仅为独立计时脚本增加分段输出并补写文档。最终提交与合并结果见 [PR #6](https://github.com/NorthAdb/AegisPi/pull/6)。

合并不会迁移既有实例。正式切换按 [ADR-0019](../adr/0019-pi-sdk-upgrade.md) 先核对模型、预算和外部回执，再停机做旧版配对备份。旧版 API Key 目录变化、私有计时与信号格式、浏览器基线偶发超时、前端入口体积提示仍需留意。本专项不签收生产迁移、真实模型效果或 v4.0.1 功能。
