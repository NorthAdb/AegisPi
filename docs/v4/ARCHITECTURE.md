# AegisPi v4.1 系统架构

> 以下为 v4 记录。v5.1 查[交付审查](../v5.1/RESULTS.md#delivery)，v5.0 使用查[该版指南](https://github.com/NorthAdb/AegisPi/blob/v5.0.0/docs/planning/V5-INSTALLATION.md)。

[项目首页](../../README.md) · [使用指南](GUIDE.md) · [设计决议](../README.md#架构决策) · [测试入口](../../tests/README.md)

本文按 [v4.1.0](CHANGELOG.md#v410) 的实现说明。设计取舍见[产品设计与取舍](AEGISPI-V4-MASTER-BLUEPRINT.md)，需要修改代码时查[开发手册](DEVELOPMENT.md)。

假设你在 Obsidian 里手改了一页笔记，同时，浏览器里还开着一份基于旧内容的提案。现在点击批准，谁知道文件已经变了？如果模型已经读过旧稿，撤销许可还能阻止什么？理解 AegisPi，可以先看**谁持有原文、谁有权发出请求、谁决定写入**。

## 会话与撤权

**v5 分支的受管目录。** 在标准档 Stage 3 空白对话中关联普通项目，展开「受管目录」，输入独立资料目录的绝对路径，核对版本范围、是否允许另存和前台模型目标。确认后仅本会话有效，最多七天。重新为同一项目绑定目录会替换原许可。默认仅当前版本，目录变化后需重新核对。勾选包含新增和修改后，才可选择新建与另存。旧文件保留，可在「查看文件和产物」引用版本。已读取的文件失效会限制原对话。默认不授予索引、命令、后台处理、压缩或摘要。严格档不开放此入口。

**纯计算。** 标准前台在范围允许时默认使用 QuickJS。配置 `codeModeEnabled: false` 关闭，只有显式 true 才可按原合同使用只读桥接。计算不提供宿主文件、命令、网络或持久存储。受管直接工具负责读取和落盘。具体限制见 [M5 记录](../v5/archive/V5-IMPLEMENTATION.md#m5-evidence)。

**v5 分支差异。** [工具判断](../../src/runtime/tool-access.ts)按现行配置、范围与会话限制过滤 Pi 提供的工具，发现、脚本和直接调用各取允许的集合。授权与效果提交仍在执行点复核。按 [ADR-0030](../adr/0030-project-continuity-and-grants.md)，标准档普通项目可另选持续许可，绑定当前项目、事实版本、确切目标和用途。新对话从当前关联重建，按需另授必要压缩。独立摘要、导出与单次原句核对仍各自确认。下文的进程内确认对应 v4.1 及 v5 保留的临时路径。

[交互资格](../../src/governance/conversation-authority.ts)按持久任务绑定及影子身份判定。后台任务可经专用适配器执行和独立结算，普通认知任务仅在显式管理列表中显示元数据。[会话快照与事件流](../../src/web/conversation-sources.ts)复核本会话、同任务关联会话及来源父链。无权记录集合变化时，事件流停止旧帧投递并要求重取快照。[对话页](../../web/src/views/ChatView.tsx)重开时只用当前会话快照的 `revokedSourceCount` 显示通用提示，无需探测失效项目。原句核对另按 [ADR-0025](../adr/0025-project-quote-check.md) 绑定登录会话，换档清除确认并中止等待。

按 [ADR-0024](../adr/0024-project-context-and-usage.md)，治理库保留项目来源及摘要，[背景确认](../../src/governance/project-disclosure.ts)仅驻留宿主进程。重启、注销、撤权、换模型、解除关联或修改决定后，旧记录仍限制发送。历史无法安全拆分时阻断旧会话，另开对话核对最新背景。

[手动交接](../../src/runtime/project-handoff.ts)独立于模型背景确认。只处理用户勾选并通过检查的当前项目条目，待核实事项用「待决」交接，未确认的「决定」、关联摘录和外部声明不进入交接。复制前重建文本并核对预览版本与登录会话。

## 一台电脑上的分工

<picture>
  <source media="(max-width: 640px)" srcset="assets/tour/architecture-mobile.svg">
  <img src="assets/tour/architecture.svg" alt="控制台向宿主发请求。运行时编排任务并接入 Pi，能力层操作资料，治理层保存业务状态。" width="100%">
</picture>

纵向箭头表示代码的依赖方向，右侧列出主要接入点和存储归属。图中各层在同一个应用中协作，无需为每层单独启动服务。**浏览器和服务端 Web 层有不同职责**。浏览器展示状态，服务端验证会话和请求。只有运行时导入 Pi SDK。

| 你在界面上做的事 | 可以从哪里开始读代码 | 这一步不能决定什么 |
| --- | --- | --- |
| 在浏览器搜索、确认或取消 | [前端视图](../../web/src/views/) → [服务端入口](../../src/web/server.ts) | 浏览器缓存或一个可见的按钮不能授予权限 |
| 委托研究，稍后回来查看 | [研究运行时](../../src/runtime/research-runtime.ts) → [步骤循环](../../src/runtime/research-loop.ts) · [Pi 适配器](../../src/runtime/pi-sdk/) | 模型不能自行增加材料、预算或工具权限 |
| 读取原句或更新文件 | [原文窗口](../../src/capabilities/cognitive/wiki-window.ts) · [写入器](../../src/capabilities/cognitive/vault-writer.ts) | 网页和文件中的文字不能改变宿主策略 |
| 确认授权和费用 | [来源账本](../../src/governance/vault-ledger.ts) · [预算](../../src/governance/budget.ts) · [研究账本](../../src/governance/research.ts) | 一次许可不能替另一版本、用途或接收方授权 |

[服务端入口](../../src/web/server.ts)先注册 Host、Origin 和会话校验，再依次注册各组受保护路由。每组通过 [RouteServices](../../src/web/route-services.ts) 声明所需的服务。研究、追踪和 Wiki 请求进入[认知路由](../../src/web/cognitive-routes.ts)，设置和工作区文件另有[操作员权限检查](../../src/web/settings-routes.ts)。

[会话快照和审批](../../src/web/conversation-sources.ts)会复查同一任务下关联会话的来源授权。关联会话的撤权会影响展示，来源列表只列当前会话的授权记录。[会话事件流](../../src/web/conversation-events-routes.ts)在发送前继续检查会话、权限和撤权状态。浏览器的[对话订阅](../../web/src/views/useConversationStream.ts)在切换会话时取消旧快照请求、关闭旧连接，发现序号跳跃或流实例变更时重新取快照。

## 对话、后台任务与记忆

用户可以在一个对话里提问、交给后台处理，再回来查看结果。排查时先区分三类记录。

| 要查什么 | 代码入口 | 判断依据 |
|---|---|---|
| 本轮收到了什么，界面能否继续展示 | [会话事件](../../src/web/conversation-events-routes.ts) · [运行记录](../../src/governance/runs.ts) | 断线后核对已保存正文和当前读权。收到推理事件不能证明用户已经看到正文 |
| 委托执行到了哪一步 | [后台任务](../../src/runtime/background-workers.ts) · [研究循环](../../src/runtime/research-loop.ts) | 分开核对执行状态、回执和结果送达。未核实的请求不能靠重试消除不确定性 |
| 下一轮依据什么回答 | [对话交接](../../src/runtime/conversation-handoff.ts) · [上下文装配](../../src/runtime/extensions/aegis-context.ts) · [记忆召回](../../src/capabilities/memory/store.ts) | 交接提供上下文，来源权限与当前版本仍须复查。指定记忆域约束种子和每跳关联。中文混排先排除词面不匹配的记录，命中项在排序前核验派生来源、扫描和适用的披露许可。保存一条记忆不等于批准改写 Wiki |

## 从一次搜索看到原文

假设在「工作台」搜索 `Quartz 2.0`。这里有两次请求，中间可能发生手改、撤权或退出登录。

```mermaid
sequenceDiagram
    actor User as 读者
    participant UI as 工作台
    participant Host as 同源接口与运行时
    participant Index as 宿主索引
    participant File as Wiki 原文
    User->>UI: 输入关键词
    UI->>Host: POST /api/v3/wiki/search
    Host->>Index: 按用户、项目和 Vault 查候选
    Index->>File: 核对当前可读内容与版本
    File-->>Index: 可用原文
    Index-->>Host: 命中窗口及定位信息
    Host-->>UI: 标题、片段、短期引用
    User->>UI: 打开命中
    UI->>Host: POST /api/v3/wiki/locate
    alt 会话、引用和授权仍有效
        Host->>File: 重新检查原文和版本
        File-->>Host: 当前内容或版本变化
        Host-->>UI: 返回核准的原文窗口或提示重新检索
    else 引用失效或不可见
        Host-->>UI: 不返回原文或替代路径
    end
```

1. **先缩小范围。** [检索索引](../../src/capabilities/cognitive/wiki-index.ts)按用户、项目和 Vault 隔离。手动正文搜索覆盖 `wiki/topics/*.md`。用[词项规则](../../src/capabilities/cognitive/wiki-terms.ts)处理中文短词、英文和版本号。归档原典另按来源读取。
2. **再回文件核对。** 排在最前面的页面也可能只命中标题。检查返回的覆盖信息和前后文。每页最多返回一个 3,600 字节的 UTF-8 片段，字节数与字符数不同。增量对账负责更新索引，普通查询不重写全文索引。
3. **点击时重新判定。** [运行时](../../src/runtime/wiki-http.ts)把定位信息保存在服务端，给浏览器一个绑定会话的随机引用。有效期上限 15 分钟，容量淘汰、注销、策略变化或宿主重启都可能让它提前失效。[客户端](../../web/src/client/wiki-search.ts)凭引用定位，不能拿旧路径绕过复核。

可验证的反例见[引用失效](../../tests/search/wiki-references.ts)、[手改与对账](../../tests/search/wiki-refresh.ts)和[真实同源请求](../../tests/search/wiki-http.ts)。

## 内容怎样变成依据

同一句“支持 Linux”，出现在公告、项目记录和个人笔记中，能支持的判断不同。AegisPi 在材料进入提案或报告时保留出处和适用范围。回看时要先区分材料的性质。

| 拿到的材料 | 能说什么 | 还缺什么 |
| --- | --- | --- |
| 发布公告 | 发布方声称该版本支持 Linux | 本项目的运行结果 |
| 旧版实测记录 | 给定提交、环境和输入下有对应记录 | 新版本在相同条件下的证据 |
| 个人备忘录 | 当时为何保留提醒 | 对技术事实的独立验证 |
| 找不到明确原句或来源不完整 | 仍需核对 | 补原始材料，不能仅靠另一段摘要 |

[项目记录核验](../../src/capabilities/cognitive/project-observation.ts)会检查记录时间和实际结果。日期不存在、记录来自未来或测试被跳过，均不能据此确认项目实测。核验已有记录不代表 AegisPi 运行了命令。语言分析有明确范围，涉及多个版本或平台时，可以拆开问题并逐句检查[研究中的声明](../../src/capabilities/cognitive/research-claims.ts)。

## 写入前还会发生什么

从[资料处理](../../src/runtime/cognitive-pipeline.ts)到[编译提案](../../src/runtime/wiki-compiler.ts)，系统分别记录原典、旧页快照和拟议内容。打开[核对依据](../../web/src/views/WikiEvidence.tsx)时能看到原句和差异。批准之后，[发布模块](../../src/runtime/wiki-publication.ts)还要重验来源、当前目标和草稿。

| 写前看到的情况 | 处理结果 |
| --- | --- |
| 来源链完整、授权有效、目标未变且提案通过复核 | 写入核准的内容并记录结果 |
| 普通笔记在审阅期间被手改，仍满足冲突副本的写入条件 | 保留手改，候选内容进入 `_conflicts/`，可在 Vault 浏览器对比 |
| 来源失效、权限改变或目标缺失等使复核失败 | 旧批准不能继续执行，需要重新检查 |
| 操作中断，写入结果尚不确定 | 先核对回执和目标文件，不要再次提交来猜测结果 |

外部编辑器与 AegisPi 没有共用一把写锁。检查和替换之间仍有短暂竞争窗口，确认落盘时避免同时保存。参见[修订恢复测试](../../tests/wiki/publish-recovery.ts)和[决策测试](../../tests/wiki/approval.ts)。

## 模型请求如何计费

[模型适配器](../../src/runtime/models.ts) 用独立目录查询内置模型。运行时只允许查询已配置的模型元数据，并通过受控的 streamSimple 和 completeSimple 发送请求。认证、延迟请求与其他执行接口见 [ADR-0020](../adr/0020-model-egress.md)。

研究开始时，宿主固定本次选材和可选工具。允许补查的 Wiki 页也受版本和权限约束。网页默认不启用，获准后仅能访问选定地址。研究工具没有通用命令执行或改写 Wiki 的权限。

每次送出之前，宿主核对材料能否发给当前目标，再检查任务、角色及适用的当日预算。凭据由宿主管理，控制台登录口令和供应商密钥用途不同。自定义模型端点和环回地址也受出站规则约束。

<picture>
  <source media="(max-width: 640px)" srcset="assets/tour/privacy-mobile.svg">
  <img src="assets/tour/privacy.svg" alt="本机可读与可送模分别判断。派生材料继承所有来源的限制。" width="100%">
</picture>

**一个简化的账单例子**　研究上限为 20,000 微美元，某次调用预留 500 微美元。若可信账单显示实际用了 60 微美元，结算后释放其余 440 微美元。在没有其他开销或约束时，本次研究剩余 19,940 微美元。若回执丢失，界面可能保留预留或按上界保守计费。暂停、取消和刷新都不能抹掉已经发送的请求。

[项目模型适配](../../src/runtime/project-models.ts)仅对已授权请求复制消息列表。保留开头的系统消息，把项目背景与紧随的连续用户消息按顺序分隔合并，遇助手或工具即停止。既有历史、工具结果和普通请求不重写。

[用量汇总](../../src/governance/usage.ts)在独立的治理库只读连接上分段读取同一 WAL 快照。旧记录按代次、会话和任务在请求内查证归属，影子回放按实际分叉和任务绑定独立计量。返回前复核登录会话及指定对话权限。单笔四项之和超出安全整数范围时按发送证据列缺口，可信记录累计无法精确表示时返回 `422 usage_total_overflow`。金额接口和池上限不变。

[研究预算关联](../../src/governance/research-budget.ts) · [研究任务状态与收费](GUIDE.md#状态与费用) · [披露矩阵](../adr/0011-v4-vault-disclosure.md#权限决策) · [模型端点](../adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md)

## 关注怎样跨过多次检查

[来源绑定](../../src/capabilities/cognitive/watch-origins.ts)把关注绑定到已采纳结论或可复验项。[调度器](../../src/runtime/radar-scheduler.ts)在宿主运行时检查到期项，[复查运行时](../../src/runtime/watch-runtime.ts)核对版本和范围，再按[条件规则](../../src/capabilities/cognitive/watch-condition.ts)比较有明确单位的观测。你可以从[历史记录](../../src/governance/watch-history.ts)理解当时为什么提醒。

同一页面上“有更新”和“改变判断”是两件事。只改页脚、信息缺失、从未满足变为满足，处理各不相同。取消后，迟到的结果不能重新启动这条关注。[对照具体输入与结果](GUIDE.md#一条可复核的例子)

[项目提示](../../src/governance/project-impacts.ts)只比较入队时已存在且当前仍有效的决定版本。项目回执用于判断期间是否归档或停用提示。改目标、补进展不丢事件。[关注来源](../../src/runtime/project-sources.ts)按同规则的检查顺序和正文版本链回查上一次有效判断，遇断链停止。资料先报时，只有能核实同一关注从原状态离开并返回，才另建复发卡片。

## 换机器前要带走什么

- **知识文件**保存在独立的 `AegisWiki/`。只带走 Markdown 可以阅读旧稿，无法完整恢复授权、任务或费用。
- **治理库** `aegis-gov.sqlite` 保存业务记录，使用 WAL、FULL 和外键检查。检索索引可以重建，来源、授权和账务需要保留。
- **执行库** `pi-durable.sqlite` 使用 WAL 和 NORMAL，由 Pi 持有。运行时通过适配器接入，业务模块不直接读取私有表。

先停机，再备份整个数据目录、Vault 和恢复凭据所需的材料。按[升级与恢复](OPERATIONS.md#upgrade)在隔离副本中核对两库配对、恢复权限和未决账务。首次打开 v24 治理库时[迁移到 v25](https://github.com/NorthAdb/AegisPi/blob/5318c4136f1f5e25889cb20676c161edd94779f3/src/governance/project-schema.ts)。旧版可能不拒绝高版本，禁止用旧程序打开升级后的双库。

[双库配对决议](../adr/0003-week1-budget-attribution-and-paired-recovery.md) · [运行时边界](../adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) · [存储和迁移契约](DEVELOPMENT.md#storage) · [本版验收范围](CHANGELOG.md#v410)
