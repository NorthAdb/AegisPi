# v4.0.1 · 知识库、研究与持续关注联测

> 历史记录，保留当时的版本、结论和未验证项。当前状态见 [v4.0.1 发布说明](RELEASE-NOTES-4.0.1.md)。

接续[首轮审计](QUALITY-AUDIT-4.0.1.md)的 27baf1c，功能提交截至 1f7777b。C 与 D 一起验证，从收录到关注变化串联检查。结论限于 Windows 隔离环境、合成内容和脚本模型。未使用真实凭据、日常实例、私人评审材料或正式 Vault，未改 SDK、锁文件或授权边界。

## 从失败样本到处理结果

|问题|复现与影响|本轮处理与边界|
|---|---|---|
|Q01、F019、F040|同一文档同时写 Requires Engine 24.21.0+. 和 Minimum Engine version: 20.0.0. 时，原先只采纳前一种句式。交换数值就能翻转判断。普通 HTML 提取还会压平标题和各段，明确要求也读不出来。|先按主体和范围收集最低版本，冲突保留 unknown。仅在重组后与冻结正文完全一致时使用 HTML 主标题和段落边界。研究转关注可以核对和补充文档主体，原依赖、指标、版本阈值类型和平台仍受校验。推荐或区间本身不足以证明唯一最低版本。历史页区分基线、最近结论和需要复查的原因。|
|Q04、F039|隔离库已有 Quill，Atlas 2.0 的说明写着 Atlas exports reports using Quill.，原实现选中 Quill.md。初改又漏掉 Trellis and Clay 并列主语。|明确标题和正文主语共同指向产品时才排除顺带提及的工具。单独陈述、并列主题、显式链接和同名冲突保留歧义。简单别名可阻止错误归属，不靠近义猜测自动合并。|
|F017|同一说明再次收录时，旧简介与新要求混在一起，可能重复或丢失旧条件。|支持同标题、可识别的资料摘录页追加新原句。3.10 到 3.11 保留两条记录与原有手写内容，简介不重复。指定引文必须唯一对应新增事实。更正、截断和任意手写页不强行套用。采纳仍经差异审阅和写前复核。|
|F037、F018、Q03|多段笔记标题难辨，翻页找资料成本高，混合引号和句号会把链接识别成笔记。|独立笔记使用短标题和内容摘要值，不迁移旧页。预览与收录共用边界并显示网页数，保留路径括号和混排正文。归档按授权范围先筛标题或路径再分页，查询串放 POST 正文。45 条夹具验证跨页查找。|
|F005、F041 部分|390px 截图中 Linux 替代判断文字正确，第二个编号却指向 Cedar 的 Android 声明。原测试只检查摘要文字和首个按钮。|同快照重复原句去重，按问题中的明确版本筛选。分开能力、限制、个人判断和实测。只有线索时不建议试跑。平台结论使用同组声明生成引用，冲突先核对，支持同一平台也不等于可替代。保留完整报告和历史内容。逐个点击两个编号，核对焦点、Quartz 和 Maple，另在窄屏读取冻结原句。|
|Q06 部分|编译请求结束后再次提交可能重新排队。|待审稿仍可采纳或已采纳页内容完全一致时复用，显式重建保留。联测检查两次重复请求均未重新置位、物理调用数不变、落盘内容不变。尚未核对真实账单。|

## 分开看候选、写入与通知

- 复跑首轮探针并逐行比对，链接由 4/7 改为 7/7，路径内括号保留。三组原先错误确定的矛盾版本在两条路径上均返回 unknown。三种漏识别的明确最低要求恢复为 met，推荐和平台限定仍为 unknown。
- 候选匹配 240/240 符合预期。5 对名称 × 3 种干扰页数量 × 正逆两种顺序 × 8 种表述。60 例应保留唯一目标，180 例应保留两个候选。这里替换了标题枚举，不能折算为写入成功率。测试由开发时构造，缺少独立盲标。
- 临时 Vault 提案评测中，错误稿 2 份，进入待审 0、批准 0、覆盖旧页 0。有效新增 2 份，接受 2、拒绝 0。冲突 TP 1、FP 0、FN 0。两套评测有共用样本，未相加。检索开发集 23 个有答案问题、3 个无答案问题，召回 0.9783、MRR 1，仍有 8 个干扰项。
- 最低版本冲突按两组各 6 种表述、两种段序、有无建议引文交叉，共 144 次判断。隔离 HTTP 页面按 3.9、矛盾要求、3.10、3.10.0、仅推荐顺序变化，预期分别为未满足、未知、满足、满足、未知。首次达标生成一次通知，等值版本没有重复提醒。
- Edge 串联流程记录收录 4、重复 1、定位 4、中断 1、重开 2、批准写入 1、冲突 1、历史事件 2、提醒 1。脚本模型只能验证宿主处理和证据流。自然任务 H05、真实研究综合质量、跨语言自由表述和历史私有样本的改善幅度仍未知。

## Q09 · 规模增大后普通检索等待过长

建议列为 P2 单独跟踪。i5-8400，合成短页，每档 15 次查询。首轮与其他工作并行时 200 页 P95 为 8788.02 ms。以下为独立复跑，单位 ms。

|页数|查询中位数|查询 P95|无变更时核对索引|
|---:|---:|---:|---:|
|21|625.95|723.87|335.45|
|50|1465.56|1488.13|752.57|
|100|2924.93|3155.12|1465.48|
|200|5858.37|6378.34|3138.56|

200 页共 59960 字节，未变化时仍读 200 页，查询期间 FTS 写入为 0。证据指向随页数增长的读取和校验成本，尚未分离文件系统与权限检查各自占比，也未证明由升级引入。独立多段笔记无需匹配旧页时已省去编译选页的全库搜索。普通检索延迟仍在。下一步分段计时，复测中途撤权、手改、删除及并发换页，保持逐页授权和候选复读。

## 复现与退出码

Windows x64，Node 22.23.5、npm 10.9.9、SQLite 3.54.1。使用隔离临时库和浏览器配置。下列命令在开发分段复测中各自退出 0，花括号内每个名称分别执行一次。未在最终提交重跑完整发布门禁。

```text
npm.cmd run typecheck
npm.cmd run typecheck --prefix web
npm.cmd run build --prefix web
node tests/suites/regression.ts --check-foundation
node tests/check-infrastructure.ts
node tests/suites/quality-audit.ts
node tests/follow/{conditions,evidence,store,runtime,recovery,projection,document-and-watch,provenance}.ts
node tests/wiki/{evidence,approval,provenance,publish-recovery,compile-recovery,revisions,proposal-http}.ts
node tests/inbox/{capture-batch,cognitive-pipeline,long-text-retry}.ts
node tests/search/{wiki-index,wiki-refresh,wiki-references}.ts
node tests/vault/cognitive-disclosure.ts
node tests/research/{citations-and-sources,evidence,runtime,recovery,storage,isolation,adapter}.ts
node tests/{inbox/delivery-browser,wiki/review-browser,research/browser,research/comparison-browser,follow/browser}.ts
node tests/suites/knowledge-workflows.ts --views
node evals/wiki/{proposal-core,proposal-review}.ts
node evals/inbox/{document-scanner,intake}.ts
node evals/retrieval/{development,scale}.ts
node evals/follow/value.ts
npm.cmd run eval:cognition:ci
```

浏览器使用 Edge 159.0.4402.55，Chrome 159.0.8154.59 通过 AEGISPI_BROWSER_EXE 指定。两者分轮跑过五组浏览器用例和串联流程。最后一次摘要防误判调整另跑 Edge。认知 CI 为 dry-run。原始日志与截图只保留在本机临时目录。

保留首败记录。首轮 PowerShell 包装器混用了日志名和脚本名，导致 8 个入口找不到模块，该轮作废。Chrome 新用例首次退出 1，默认视口下等待桌面导航超时，改为明确 1280px 登录后切换 390px 验证报告。新增候选夹具的默认标题类型过窄，类型检查退出 2，明确字符串类型后退出 0。产品反例见上表。

E 继续处理 Q02、Q06 其余交互与 Q08，尤其是无 Vault、失败阶段提示和刷新后的摘录。F 仍需最终提交的 Windows 全量、Linux CI、Docker 与恢复门禁。真实模型及费用核验等待单独授权和预算。本轮未作发布裁决。
