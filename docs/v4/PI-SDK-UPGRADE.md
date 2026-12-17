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
