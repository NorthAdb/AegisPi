<p align="center">
  <img src="docs/v4/assets/mark.svg" width="76" alt="">
</p>

<h1 align="center">AegisPi</h1>

<p align="center"><strong>把收藏变成有出处、能修订、可复查的 Obsidian 笔记。</strong></p>

<p align="center">
  <a href="#双端快速启动">快速启动</a> ·
  <a href="docs/v4/GUIDE.md">使用指南</a> ·
  <a href="#架构与数据归属">系统架构</a> ·
  <a href="docs/v4/FINAL-REVIEW.md">v4 终审</a> ·
  <a href="docs/README.md">文档中心</a>
</p>

<p align="center">
  <a href="https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml?query=branch%3Acodex%2Fv4"><img alt="codex/v4 CI" src="https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml/badge.svg?branch=codex%2Fv4"></a>
  <img alt="Node.js 22.23.5" src="https://img.shields.io/badge/Node.js-22.23.5-276749">
  <img alt="Windows 和 Linux" src="https://img.shields.io/badge/Windows_%C2%B7_Linux-3154AB">
</p>

AegisPi 是运行在自己电脑上的个人知识工作台。把微信收藏的链接、网页或文本贴进收件箱，也可以接入 RSS。读到值得保留的内容时，回到原文核对，决定要不要更新笔记。遇到需要持续跟进的问题，再委托研究或设置关注。

**举个例子**　新版本公告写着“支持 Linux”，项目里却只测过旧版。能删掉兼容性提醒吗？打开研究报告，可以分别看到公告原句、项目实测记录和当时保留提醒的理由。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/v4/assets/report-dark.png">
  <img alt="工作台中的只读研究报告，分别列出 Quartz 2.0 公告、1.0 项目实测和个人判断" src="docs/v4/assets/report-light.png" width="100%">
</picture>

*生产构建截图，使用合成资料和替身模型。这里仍缺少新版的项目实测。*

> [!IMPORTANT]
> **v4.0.0-rc.1 候选版** 位于 `codex/v4`，尚未发布正式标签。已有数据请先看[升级与恢复](docs/v4/GUIDE.md#升级与恢复)。启用远程模型会发送获准的资料并可能产生费用。

## 从收藏到复查

[查看完整流程图](docs/v4/GUIDE.md#从阅读到决定) · [了解哪些资料能送给模型](docs/adr/0011-v4-vault-disclosure.md)

| 你想做什么 | 从这里开始 | 得到什么 |
| --- | --- | --- |
| 读完一批收藏 | **等你处理 → 投递资料** | 查看去重、隔离、阅读要点和原文。只归档也可以。 |
| 找回一句话 | **工作台 → 检索知识库正文** | 中英文短词、版本号与命中上下文。定位时重新核对版本和权限。 |
| 修订一条旧结论 | **等你处理 → 提案** | 对照新旧依据和局部 Diff。你批准后才写入，检测到手改冲突会保留副本。 |
| 弄清一个问题 | **对话**或**归档详情 → 委托研究** | 自选资料、工具、费用与截止时间。[只读报告](docs/v4/M3-USER-GUIDE.md)列出依据、缺口和下一步。 |
| 跟进一个变化 | **已采纳结论**或**研究待复验项** | [主动建立关注](docs/v4/M4-USER-GUIDE.md)，对照最早和最近的记录，随时取消。 |

<details>
<summary><strong>看一次变化复查</strong> · 什么时候需要重新考虑旧决定？</summary>

网页最初给出的配置是 2 核，后来变成了 4 核。下面的例子只在满足用户选定的条件时创建提醒。是否改笔记仍由用户决定。

![深色工作台显示同一条规则下最早与最近的 CPU 核数以及四次检查历史，使用合成数据](docs/v4/assets/watch.png)

</details>

## 双端快速启动

准备 Git、Node.js **22.23.5**（内置 SQLite **3.54.1**）与 npm **10.9.9**。首次体验建议用独立数据目录和空的 `AegisWiki` 文件夹。完整沙箱与浏览器测试另需 Docker 和 Edge 或 Chromium。

```sh
git clone --branch codex/v4 https://github.com/NorthAdb/AegisPi.git
cd AegisPi
node -p "process.versions.node + ' / SQLite ' + process.versions.sqlite"
npm --version
npm ci
npm ci --prefix web
npm run build --prefix web
```

**Windows · PowerShell**　前台启动，打开浏览器并将登录口令复制到剪贴板。

```powershell
.\scripts\start-local.ps1 -NodeExe (Get-Command node.exe).Source -DataDir "$env:LOCALAPPDATA\AegisPi-v4" -OpenBrowser -CopyConsoleToken
```

**Linux · Bash**　后台启动，默认生成的登录口令保存在当前用户的[私有运行目录](docs/v4/GUIDE.md#登录与启停)。

```bash
export AEGISPI_STAGE=3
export AEGISPI_DATA_DIR="$HOME/.local/share/aegispi-v4"
bash scripts/manage-local.sh start
bash scripts/manage-local.sh status
```

打开 [本机控制台](http://127.0.0.1:4310)。在「设置 → 工作区与预算」选择 **Standard**，绑定已创建的 `AegisWiki` 目录，设置预算。再到「设置 → 模型」选择供应商并配置凭据。按[第一次投递](docs/v4/GUIDE.md#第一次投递)验证归档与阅读。

## 架构与数据归属

![浏览器通过同源接口调用宿主。知识库通过治理层登记提案，核准后修订 Markdown。Pi SDK 单独管理执行轨迹。](docs/v4/assets/host-ownership.png)

从一次查询看四层分工。[同源接口](src/web/server.ts)校验会话，[运行时](src/runtime/wiki-http.ts)签发短期引用，[知识库](src/capabilities/cognitive/wiki-index.ts)读取获准的原文，[治理层](src/governance/vault-ledger.ts)记录授权与撤权。模型接入由宿主控制。

| 存储位置 | 保存内容 |
| --- | --- |
| `AegisWiki/` | `raw/` 原典、`wiki/` 笔记、`briefings/` 简报与 `_conflicts/` 冲突副本 |
| `aegis-gov.sqlite` | 宿主的授权、费用、提案、研究与关注记录 |
| `pi-durable.sqlite` | Pi 管理的执行轨迹 |

本地阅读和对外披露分开授权。仅限本地的资料不能送模。**Standard** 支持个人工作台与本地原子写入。**Strict** 保留受管沙箱和已核验模型合同。详见[披露规则](docs/adr/0011-v4-vault-disclosure.md)与[运行时边界](docs/adr/0008-v3-runtime-boundary-and-cross-platform-governance.md)。

## 开发与验证

- [工程约束](AGENTS.md) · [开发手册](docs/v4/DEVELOPMENT.md) · [测试命令](tests/README.md) · [阶段签收](docs/v4/README.md)
- [v4 终审及未覆盖项](docs/v4/FINAL-REVIEW.md) · [真实使用对照方法](evals/v4-m4/README.md)。合成回归可以验证行为，个人使用收益尚无证据。

## 历史安全基线与封存 Tag

| 版本 | 历史记录 |
| --- | --- |
| `v1-zero-trust-baseline` · `3a88b68` | 327/327 |
| `v2-zero-trust-runtime-baseline` · `6e5315c` | [Stage 1–3 与 R-14](docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) |
| `v3.0.0` · `73477cd` | [交付验收](docs/v3/audit/V3-FINAL-ACCEPTANCE.md) · [含真实模型的三轴评测](docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) |
| `v3.1.1` · `ac333f0` | [v4 起点与跨平台记录](docs/v3/audit/V3.1-ACCEPTANCE.md) |
