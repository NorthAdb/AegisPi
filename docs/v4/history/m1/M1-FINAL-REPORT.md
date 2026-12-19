# AegisPi v4 · M1 正式签收

**2026-12-13 · PASS**　签收 `codex/v4` 的 [869eca8](https://github.com/NorthAdb/AegisPi/commit/869eca88576a1150dee2c82d435f211e55cefe0c)。治理库 v21。按用户授权作出工程签收决定，解除对 `218a94e` 的暂缓。允许下一轮按 [M2 交接单](../m2/M2-HANDOFF.md) 开始可信知识修订。本次不发布版本，不包含 M2 实现。

## 裁定依据

| 范围 | 结论 | 复核要点 |
|---|---|---|
| C1、K05、G01 | 通过 | A01 恢复 FTS 匹配后重读，五种中途失效场景通过。披露替身 9 次请求、13 类禁发标记零泄露。读权和披露权分别核验 |
| C2、K01～K04 | 通过 | HTTP 114 次，失效引用接受数 0。查询零写入。A02 清理旧命中并拒绝跨搜索批次的迟到定位 |
| K06 | 通过 | B02 的 46 问按原规则复测。两端两种预算 Recall@5 为 0.9875、MRR@5 为 1.0000、窗口覆盖和首条支持均为 39/40，保留集 17/17，无答案误报 0/6 |
| G02～G04、G06 | 通过 | [Windows 整改复跑 51 项](../../evidence/M1/audit-windows.json)均退出 0。[签收提交 Linux CI](https://github.com/NorthAdb/AegisPi/actions/runs/49080283881) 历史 M0、构建、核心回归、Docker 与浏览器共 4/4 成功。未更改冻结基线或锁文件 |
| G05 | 通过 | A03 改为记录实际激活顺序和指针事件，补测触控、缩放、撤权拒绝、丢回执和焦点恢复。预览计数不再遮挡投递未确认提示 |

<a id="g05-evidence"></a>

## UI 评审

[石墨方向稿](../../assets/workbench-direction.png) · [冷白方向稿](../../assets/workbench-light.png) · [旧版收件箱](../../evidence/M1/before/05-approvals-1280x800-dark.png) · [当前深色](../../evidence/M1/after/05-approvals-1280x800-dark.png) · [当前浅色](../../evidence/M1/after/05-approvals-1280x800-light.png) · [窄屏](../../evidence/M1/after/05-approvals-390x844-dark.png) · [工作台](../../evidence/M1/after/06-workspace-1280x800-light.png)

按 [ADR-0005 补遗](../../../adr/0005-web-elanor-native-ui.md#v4-g05) 和 [G05](../../DEVELOPMENT.md#ui) 验收。实装保留石墨深色、冷白浅色、斜切标志、钴蓝选中态、四视图和桌面导航／队列／阅读三区。能直接投递，查看要点、归档原文与关联，提案仍须审阅。工作台正文检索与 Ctrl+K 分开。窄屏以列表和详情替换并排布局。

**与方向稿的差异**　实装的未选中条目也有卡片边框。阅读区增加评分、三块批判信息与提案提示，正文视觉权重偏小。方向稿的轻分隔和留白更适合连续阅读。工作台出现 C2、UTF-8 等实现术语。建议后续减少次要卡片边框，将评分和批判细节按需展开，搜索先解释能查什么。M2 应让 1.0 的测试和 2.0 的声明分开显示，关联标签“支持”不能充当项目已验证的依据。

**本次签收复跑**　Windows x64，Node 22.23.5、npm 10.9.9、SQLite 3.54.1、Edge 158.0.4370.61。以下命令均退出 0。截图使用新目录，保留原证据。

~~~powershell
npm.cmd run build --prefix web
node tests/v4/capture-g05-evidence.ts --label after --strict --out D:\AegisPi\M1-869eca8-UI-review
node tests/v4/run-g05-browser-e2e.ts
node tests/stage3/run-all.ts --check-foundation
node tests/v4/run-wiki-index.ts
~~~

新构建 [34 张截图检查和 SHA-256](../../evidence/M1/ui-signoff.json) 均无检测到的横滚或浏览器异常。18 张与[改版后的归档截图](../../evidence/M1/after/manifest.json)完全一致，含上方收件箱和工作台的全部 8 张。其余 16 张未作像素一致性声明。抽看了收件箱、工作台、对话、登录、设置和记忆页。键盘 6 次预期激活，指针按下 0 次。20 条队列打开第 12 条后返回，焦点和滚动位置恢复。真人可用性观察、真机、真实模型及私人 Vault 均为 NOT_RUN。

## 保留风险和回退

- Windows 200 页合成库查询 p50 在并行回归中为 7.61 秒，[单独执行 `node evals/v4-m1/bench-scale.ts`](../../evidence/M1/scale-signoff-windows.json) 为 6.44 秒，p95 为 7.27 秒，退出 0。Linux p50 为 132 毫秒。同步检索存在明显等待。原契约未设绝对耗时门槛，保留为性能问题，不能以取消重读换取速度。
- q37 跨语言漏覆盖和 14 问次位困难负例见[审计复验](M1-AUDIT-RETEST.md)。真实资料质量未评估。B03 错误草稿可进入待审属于 M2 待解决问题。
- 视觉回退仅按文件恢复旧界面，保留 C1、C2、v21、撤权与 A01。禁止整仓回退至 `408cf64` 后继续使用升级库。

[实施契约](M1-HANDOFF.md) · [分段记录](M1-RESULTS.md) · [原交付报告](DELIVERY.md) · [双端浏览器证据](../../evidence/M1/g05-audit.json) · [原始 K06](../../M1-K06.json)
