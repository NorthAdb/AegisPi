# AegisPi

**v5.0.0 · 运行在自己电脑上的个人 AI 工作台**

> 本页介绍[已发布的 v5.0.0](https://github.com/NorthAdb/AegisPi/tree/v5.0.0)。当前分支为尚未发布的 v5.1.0 候选，请使用全新隔离目录。见[试用说明](docs/v5.1/PREVIEW.md)、[候选验收与限制](docs/v5.1/RESULTS.md#delivery)及[任务书](docs/v5.1/archive/V5.1-IMPLEMENTATION.md#s0)。

[快速启动](#双端快速启动) · [安装与恢复](docs/v5/INSTALLATION.md) · [版本变化](docs/v5/CHANGELOG.md) · [验证与限制](#开发与验证) · [文档中心](docs/README.md) · [v4 维护分支](https://github.com/NorthAdb/AegisPi/tree/v4)

AegisPi 把对话、资料和执行结果放在项目里。学到一半的课程，换个对话还能从上次确认过的进度继续。整理一批资料，可以追到原文再决定是否更新知识页。修复一段程序，可以核对它读了什么、改了哪里、检查有没有真的跑过。

> **从 v4 或开发版过来？** 请保留原程序、原实例和备份，用新目录初始化 v5。没有原地升级通道。请勿把旧数据目录、数据库或旧配置交给新版本打开。

## 可以先试这三件事

| 场景 | 试着这样说 | 怎样核对结果 |
| --- | --- | --- |
| 接着学 | 「我已经学完 MySQL 锁，下一步学慢 SQL。只用合成数据。」 | 在项目中确认进度、限制和下一步，设置通用讲解偏好。新对话选回该项目，试着只说「接着上次继续」。改变计划后记得确认保存 |
| 整理资料 | 「核对这四份清单，保留原件，把不一致的行和来源整理成一份报告。」 | 先选只放练习资料的目录，按需授权。抽查原始行和引用。更新正式知识页前查看差异 |
| 修复程序 | 「找出金额边界错误并修复，保留输入数据和原有改动，最后核对测试结果。」 | 在可丢弃的可信项目副本中单独授予所需权限。比较失败与复验的退出状态、文件差异和实际产物 |

### 从收藏到复查

保存原始材料，在知识页提案中对照来源和修订。需要进一步核实时，用研究任务整理证据。对仍可能变化的来源建立关注，在出现变化时核实它影响了哪项判断。待办和例程分别处理一次性工作与重复安排。

## 双端快速启动

使用 **Node.js 22.23.5、内置 SQLite 3.54.1 和 npm 10.9.9**。在独立检出中操作，确认没有沿用旧的环境变量、凭据或 `.env`。默认端口为 4310，先确认没有其他实例占用。

```sh
git clone --branch v5.0.0 https://github.com/NorthAdb/AegisPi.git aegis-pi-5
cd aegis-pi-5
node -p "process.version + ' / SQLite ' + process.versions.sqlite"
npm --version
npm ci
npm ci --prefix web
npm run typecheck
npm run build --prefix web
```

把下文的 `<新目录>` 换成属于自己的全新绝对路径，放在仓库外。两次检查应分别返回 `empty` 和 `current`。若不符合预期，先看[安装身份和恢复限制](docs/v5/INSTALLATION.md#普通重启和恢复)，保留现场。

```sh
node src/index.ts --data-dir "<新目录>" --check-installation
node src/index.ts --data-dir "<新目录>" --initialize-only
node src/index.ts --data-dir "<新目录>" --check-installation
```

**Windows PowerShell**

```powershell
.\scripts\manage-local.ps1 -Action open -DataDir "<新目录>"
```

**Linux Bash**

```bash
export AEGISPI_DATA_DIR="<新目录>"
bash scripts/manage-local.sh open
```

[取得本机登录口令、检查状态和停机](docs/v5/INSTALLATION.md#console) · [配对备份与离线核对](docs/v5/INSTALLATION.md#普通重启和恢复)

首次登录后，在设置中选择供应商、模型和接收地址，填入专用 API Key 并核对授权范围。搜索框可留空。根据模型支持的能力在对话中选择思考档。调用供应商可能产生费用。

## 架构与数据归属

| 数据或操作 | 归属与限制 |
| --- | --- |
| 对话与执行轨迹 | Pi Durable 1.12.0 管理执行轨迹。AegisPi 管理任务接纳、权限、费用、审批和恢复 |
| 项目与个人知识 | 项目决定、来源和回执由宿主管理。原始材料只读，正式 Wiki 修订须审阅差异 |
| 备份 | 两库配对备份。配置、凭据、项目文件、Markdown 和 Vault 另行保护。快照只支持同构建离线核对，不能直接恢复调度 |
| 可信本机前台 | 默认关闭。命令按当前账户权限运行，可能影响项目外的文件和程序。进程监督不能隔离账户权限 |

### 哪些内容会离开电脑

供应商会收到经授权的对话与资料。可以本地读取的内容仍需单独核对模型披露许可。可信本机的项目资料、账户执行委托和一般命令诊断分开授权。只对自己信任的代码和脚本开放执行权限。

停止任务不会回滚已发生的效果。一笔已经开始的文件写入可能完成。若显示未决，先核实实际文件、命令回执或外部记录，再决定如何处理。详见[可信前台的限制](docs/v5/INSTALLATION.md#local)。

## 开发与验证

[工程测试入口](tests/README.md) · [架构决策](docs/README.md#v5-adrs) · [M8 验收记录](docs/v5/archive/V5-M8-RESULTS.md#release-checks) · [GitHub Actions](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml)

v5.0.0 的工程验收覆盖 Windows、原生 Linux、真实浏览器和容器。短时冷启动、纠正项目进度和切换项目已用真实模型取样。**自然跨周尚未实测**。v5.0.0 的 Python 验收限于工程正反例。真实模型自主诊断、修复、按原参数复验与产物交付的成绩见 [v5.1 候选记录](docs/v5.1/RESULTS.md#s5)。

## 历史安全基线与封存 Tag

| 版本 | 历史记录 |
| --- | --- |
| `v1-zero-trust-baseline` · `3a88b68` | 327/327 |
| `v2-zero-trust-runtime-baseline` · `6e5315c` | [Stage 1–3 与 R-14](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) |
| `v3.0.0` · `73477cd` | [交付验收](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3-FINAL-ACCEPTANCE.md) · [含真实模型的三轴评测](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) |
| `v3.1.1` · `ac333f0` | [v4 起点与跨平台记录](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3.1-ACCEPTANCE.md) |
| [v4.1.0](https://github.com/NorthAdb/AegisPi/tree/v4.1.0) · `57c41cf` | [版本说明与历史验收](docs/v4/CHANGELOG.md#v410) · [维护分支](https://github.com/NorthAdb/AegisPi/tree/v4) |
