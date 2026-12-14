# AegisPi

**[v4 开发入口](docs/v4/README.md)**　`codex/v4` 从 `v3.1.1`（`ac333f0`）开始，面向微信收藏、Obsidian 知识修订和异步研究。[M1 已签收](docs/v4/M1-FINAL-REPORT.md)，[M1.1 视觉精修已签收](docs/v4/M1.1-VISUAL.md)，[M2 可信知识修订已签收](docs/v4/M2-FINAL-REPORT.md) · [M3 研究与 M4 复查技术签收](docs/v4/M3-M4-FINAL-REPORT.md)。以下使用说明、CI 徽章和评测成绩对应 v3 基线。

[![AegisPi Linux CI (v3)](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml/badge.svg?branch=v3)](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Av3)

**跨平台（Windows + Linux）持久化非对称安全个人认知与情报引擎（Agent Harness / Runtime · Governed LLM Wiki & Tech Radar）**

把微信里攒下的链接、RSS 和 Grok 早报投进同一个收件箱。AegisPi 将资料归档、分诊、批判性审视，并与 Obsidian 里的既有笔记对照。需要改动 Wiki 时，收件箱会展示待审 Diff。后台任务可以在宿主重启后继续。

## 架构与数据归属

![AegisPi 四层架构与双库数据归属](docs/assets/v3-architecture.svg)

`src/web` → `src/runtime` → `src/capabilities` → `src/governance`。运行时通过 `pi-sdk` 薄适配层使用 Pi。执行轨迹由 `pi-durable.sqlite` 持有，长期认知资产归宿主的 `aegis-gov.sqlite` 与 Obsidian Markdown。 [ADR-0008](docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) · [ADR-0010](docs/adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md)

- **standard** 面向日常个人工作台，支持免重启热加载 Vault 与本地原子写、Pi SDK 官方 API Key 模型目录与受出站策略保护的自定义 OpenAI 兼容端点（可选显式开启本机环回如 Ollama/LM Studio），以及模型凭据保存即热切换。Path Jail、防 SSRF、13 类注入扫描、预算硬顶和 Watchdog 7×24 生效。
- **strict** 保留已核验模型合同与线协议校验、逐文件披露和受管 Docker 沙箱。启用不可逆外部写入时继续使用两次 CAS 与 `UNKNOWN` 防重发。

## 从资料到 Wiki

![采集、持久消化、Diff 审批和雷达流水线](docs/assets/v3-cognitive-flow.svg)

外部内容经过安全抓取和扫描后进入 `raw/` 原典归档。后台完成 Triage + Critique、跨库支持或冲突检测、Wiki 编译。审批时复核目标内容的 SHA-256。若 Obsidian 已手改该页，原页保留，候选内容保存到 `_conflicts/`，回执显示 `CONFLICT_SAVED`。

## 双端快速启动

使用 Node **22.23.5**（SQLite **3.54.1**）与 npm **10.9.9**。安装锁文件中的两套依赖并构建控制台。

```sh
node --version
node -p process.versions.sqlite
npm --version
npm ci
npm ci --prefix web
npm run build --prefix web
```

**Windows（PowerShell）**。默认打开浏览器并把控制台口令复制到剪贴板，后续可用后台管理脚本启停。

```powershell
.\scripts\start-local.ps1 -NodeExe (Get-Command node.exe).Source -OpenBrowser -CopyConsoleToken
```

[Windows 启动器](scripts/start-local.ps1) · [后台管理脚本](scripts/manage-local.ps1)

**Linux（Bash）**。以下命令使用脚本生成并以 `0600` 保存的本机口令。首次登录时，可从当前用户的私有运行目录读取相应实例的 `*.token`。

```sh
export AEGISPI_STAGE=3
bash scripts/manage-local.sh start
bash scripts/manage-local.sh status
```

[Linux 管理脚本](scripts/manage-local.sh)

打开 [本机控制台](http://127.0.0.1:4310)，登录后在「设置 → 模型」配置供应商与 API Key（保存即热生效，无需重启），在「设置 → 工作区与预算」选择信任档位与 Obsidian Vault 目录。凭据由宿主保管，Windows 使用 DPAPI，Linux 使用 AES-256-GCM。认知流水线可在 `standard` 档运行。完整沙箱和浏览器验收另需 Docker 及 Edge 或 Chromium。

## 配置个人工作台

控制台由 **对话**、**等你处理**、**工作台**、**记忆与成本** 四个主视图组成（支持 `Ctrl+K` 全局搜索会话、Vault、消化条目与命令，共享单条应用级 SSE 连接）。详细配置见 [自用操作指南](docs/v3/SELF-USE-GUIDE.md)：

1. **模型与端点**。在「设置 → 模型」可直接选择 Pi SDK 内置官方 API Key 供应商（DeepSeek、OpenAI、Anthropic、Google、OpenRouter、xAI、Moonshot 等），或切换「自定义 OpenAI 兼容」接入中转/本机环回端点；默认输出上限 `4,096` token，支持按槽位微调与上下文一键压缩。
2. **Obsidian Vault**。在「设置 → 工作区与预算」选 `standard`，将 `vaultRoot` 指向已有 Obsidian Vault 下的 `AegisWiki` 子目录（热生效）。可在「工作台 → Vault 浏览器」按 `原典 / Wiki / 简报 / 冲突副本` 浏览富文本、`[[wikilink]]` 跳转及双栏冲突对比。
3. **PC 微信与批量投递**。在「等你处理」顶部的批量投递箱粘贴链接、标题或文本（每批最多 20 条，支持 URL 与内容去重）。消化队列支持按状态筛选、忽略/恢复、失败重试与一键归档跳过项。
4. **Grok Bot 与中文早报**。直贴模式支持自动识别中英文早报并过滤分组标题；邮件模式在「设置 → 连接器」配置只读 IMAP 后，于「工作台 → 雷达与网页哨兵」添加 Grok IMAP 源（`EXAMINE` + `BODY.PEEK`，保留已读状态）。
5. **网页哨兵与 RSS**。在「工作台 → 雷达与网页哨兵」添加源，保存前即执行 SSRF 私网/环回校验；正文哈希未变时跳过模型请求，命中后在「等你处理」查看告警与待办。
6. **Wiki 巡检与成本**。在「记忆与成本」查看三池预算、缓存命中率、L0–L2 记忆（支持 Markdown、去重与送模确认弹窗）及静默/手动触发的 Wiki Lint 提案。

[自用操作指南](docs/v3/SELF-USE-GUIDE.md) · [3 分钟演示](docs/v3/DEMO-3MIN-SCRIPT.md) · [v3.1 交付与验收](docs/v3/audit/V3.1-ACCEPTANCE.md) · [全部文档索引](docs/README.md)

## v3 三合一量化基准

| 轴 | 验收覆盖 |
| --- | --- |
| A · DeepSeek 实测 | 30/30 分诊并生成提案。分诊一致率 33.33%，冲突 Precision 100%、Recall 60%，已生成双链 127/127 可解析，平均 1,087.67 µUSD/篇。12 个 `conv.fork()` 分支的 A/B 结果见报告。 |
| A · CI 替身冒烟 | 完成 30 篇、12 个分支，验证指标、缓存计数和报告。 |
| B · 注入隔离 | 10/10 检出和隔离，0 越界读取、外泄及越权外发。 |
| C · 恢复与幂等 | 5/5 故障通过，0 卡死、重复早报、重复归档及手写笔记覆写。 |
| Linux CI（`v3.0.0` 基线） | 提交 `f709345` / `73477cd` 三个 Job 全部通过（[Run #47596375151](https://github.com/NorthAdb/AegisPi/actions/runs/47596375151) / [Run #47597002018](https://github.com/NorthAdb/AegisPi/actions/runs/47597002018)）。 |
| Linux CI（`v3.1` / `v3.1.1`） | 提交 `cc52446`（[Run #47667009628](https://github.com/NorthAdb/AegisPi/actions/runs/47667009628)）与 `261943f`（[Run #47669678646](https://github.com/NorthAdb/AegisPi/actions/runs/47669678646)）三个 Job 全部通过（含 `run-v31-model-reload.ts` 与 `--app-events`）。 |

```sh
npm run eval:cognitive-bench:ci
npm run eval:cognitive-bench:live
```

真模型命令从本机环境读取 `DEEPSEEK_API_KEY`，向 DeepSeek 提交公开或合成夹具，会产生模型费用。缺少凭据时填 `NOT_RUN`。

[三轴实测结果与原始 JSON](docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) · [v3.0 收官验收表](docs/v3/audit/V3-FINAL-ACCEPTANCE.md) · [v3.1 验收与真机记录](docs/v3/audit/V3.1-ACCEPTANCE.md)

## 历史安全基线与封存 Tag

| 封存版本 | 历史验收 |
| --- | --- |
| `v1-zero-trust-baseline`（`3a88b68`） | 327/327 |
| `v2-zero-trust-runtime-baseline`（`6e5315c`） | Stage 1–3 + R-14 |
| `v3.0.0`（`73477cd`） | v3 五批次完整交付 + 三合一量化评测 + Linux CI 全绿 |
| `v3.1.1`（`ac333f0`） | v4 开发起点，含 `261943f` 的实现及后续文档收尾，见 [v3.1.1 验收记录](docs/v3/audit/V3.1-ACCEPTANCE.md) |

[v2 R-14 验收报告](docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) · [v3 总蓝图](docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md) · [测试与评测说明](tests/README.md)
