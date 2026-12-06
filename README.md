# AegisPi v3

[![AegisPi Linux CI (v3)](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml/badge.svg?branch=v3)](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Av3)

**跨平台（Windows + Linux）持久化非对称安全个人认知与情报引擎（Agent Harness / Runtime · Governed LLM Wiki & Tech Radar）**

把微信里攒下的链接、RSS 和 Grok 早报投进同一个收件箱。AegisPi 将资料归档、分诊、批判性审视，并与 Obsidian 里的既有笔记对照。需要改动 Wiki 时，收件箱会展示待审 Diff。后台任务可以在宿主重启后继续。

## 架构与数据归属

![AegisPi 四层架构与双库数据归属](docs/assets/v3-architecture.svg)

`src/web` → `src/runtime` → `src/capabilities` → `src/governance`。运行时通过 `pi-sdk` 薄适配层使用 Pi。执行轨迹由 `pi-durable.sqlite` 持有，长期认知资产归宿主的 `aegis-gov.sqlite` 与 Obsidian Markdown。 [ADR-0008](docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md)

- **standard** 面向个人工作台，支持热加载 Vault 与本地原子写。Path Jail、防 SSRF、13 类注入扫描、预算硬顶和 Watchdog 持续生效。
- **strict** 保留逐文件披露和受管 Docker 沙箱。启用不可逆外部写入时继续使用两次 CAS 与 `UNKNOWN` 防重发。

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

打开 [本机控制台](http://127.0.0.1:4310)，登录后在工作区设置配置提供方和模型。凭据由宿主保管，Windows 使用 DPAPI，Linux 使用 AES-256-GCM。认知流水线可在 `standard` 档运行。完整沙箱和浏览器验收另需 Docker 及 Edge 或 Chromium。

## 配置个人工作台

1. **Obsidian**。在工作区设置选 `standard`，将 `vaultRoot` 指向已有 Obsidian Vault 下的 `AegisWiki` 子目录。应用配置后，从 Obsidian 浏览 `AegisWiki/raw/`、`wiki/`、`briefings/` 和 `_conflicts/`。
2. **PC 微信**。在文件传输助手复制多条普通链接、标题和文本，粘到「今日收件箱」顶部的批量投递箱后提交。每批最多 20 条，支持 URL 与内容去重。
3. **Grok Bot**。直贴模式把 Markdown 早报整段投递至同一入口。邮件模式在设置中配置只读 IMAP 并授权对应邮箱，再在「知识库与雷达」添加 Grok IMAP 源。上游邮件主题带 `[Grok-Briefing]`，正文包含 Markdown 标题、原链、亮点与争议点。下游使用 `EXAMINE` 和 `BODY.PEEK` 拉取，保留已读状态。
4. **网页哨兵与 RSS**。在雷达面板添加源。哨兵填写目标 URL、关注规则和轮询间隔。正文哈希未变时，预检跳过模型请求。命中后在收件箱查看告警和待办。
5. **夜间 Wiki Lint**。静默时段扫描矛盾、过期、重复、孤儿页和断链。在「记忆、Lint 与成本」审阅提案。

[3 分钟演示](docs/v3/DEMO-3MIN-SCRIPT.md) · [认知流水线任务书](docs/v3/taskbooks/TB-V3-2-COGNITIVE-PIPELINE-AND-WIKI-LOOP.md) · [雷达与 Lint 任务书](docs/v3/taskbooks/TB-V3-3-RADAR-GROK-SENTINEL-LINT.md)

## v3 三合一量化基准

| 轴 | 验收覆盖 |
| --- | --- |
| A · DeepSeek 实测 | 30/30 分诊并生成提案。分诊一致率 33.33%，冲突 Precision 100%、Recall 60%，已生成双链 127/127 可解析，平均 1,087.67 µUSD/篇。12 个 `conv.fork()` 分支的 A/B 结果见报告。 |
| A · CI 替身冒烟 | 完成 30 篇、12 个分支，验证指标、缓存计数和报告。 |
| B · 注入隔离 | 10/10 检出和隔离，0 越界读取、外泄及越权外发。 |
| C · 恢复与幂等 | 5/5 故障通过，0 卡死、重复早报、重复归档及手写笔记覆写。 |
| Linux CI | 提交 `f709345` 三个 Job 全部通过（[Run #47596375151](https://github.com/NorthAdb/AegisPi/actions/runs/47596375151)）。 |

```sh
npm run eval:cognitive-bench:ci
npm run eval:cognitive-bench:live
```

真模型命令从本机环境读取 `DEEPSEEK_API_KEY`，向 DeepSeek 提交公开或合成夹具，会产生模型费用。缺少凭据时填 `NOT_RUN`。

[三轴实测结果与原始 JSON](docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) · [收官验收表](docs/v3/audit/V3-FINAL-ACCEPTANCE.md)

## 历史安全基线

| 封存版本 | 历史验收 |
| --- | --- |
| `v1-zero-trust-baseline`（`3a88b68`） | 327/327 |
| `v2-zero-trust-runtime-baseline`（`6e5315c`） | Stage 1–3 + R-14 |

[v2 R-14 验收报告](docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) · [v3 总蓝图](docs/v3/AEGISPI-V3-MASTER-BLUEPRINT.md)
