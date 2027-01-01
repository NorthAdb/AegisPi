# AegisPi

**在自己电脑上运行的 AI 工作台**，用来接续学习、整理资料和修改代码。每个项目都可以保留进度、来源和操作回执。需要执行命令时，由你决定模型能看哪些内容、能用哪些工具。

**[AegisPi v5.1.0](https://github.com/NorthAdb/AegisPi/releases/tag/v5.1.0)** · [发行说明](docs/v5/CHANGELOG.md) · [试用示例](docs/v5.1/PREVIEW.md) · [快速启动](#双端快速启动) · [验证记录](docs/v5.1/RESULTS.md#delivery) · [已发行的 v5.0.0](https://github.com/NorthAdb/AegisPi/tree/v5.0.0)

## 这次提交会带上哪一处改动？

同一个文件里，免邮门槛从 100 改到 99，运费从 8 改到 6。现在执行普通的 `git commit`，**只有门槛变化会入库**。第一处已经暂存，第二处还在工作区。AegisPi 把两段差异分开显示。要查谁改了文件，还得看任务回执。

![Git 只读审阅。shipping.ts 的免邮门槛已暂存，运费改动未暂存。](docs/v5.1/assets/git-review.png)

*Windows 上的真实浏览器截图，使用合成订单项目。打开审阅和查看差异均未调用模型，查看前后 Git 索引字节一致。* [复查这个例子](docs/v5.1/PREVIEW.md#git) · [查看学习进度纠正](docs/v5.1/PREVIEW.md#study)

## 一次修复能证明什么

两个目录 A、B 共用一个 Python 脚本，读取各自的输入。两次检查都失败后，助手找到了同一行错误。如果直接把修改归给最近失败的 B，就无法证明 A 的问题已经解决。

在[这组可复现的测试](evals/v5-m6/projects.ts)里，宿主为每次检查保留原命令、参数和工作目录。助手在失败后另轮重读脚本，写入前选择 A。宿主核对修改和实际字节，再用原操作复验。

| 进程启动 | 实际结果 | 可以确认的事实 |
|---|---|---|
| 1 · A | 非零退出 | A 的检查失败 |
| 2 · B | 非零退出 | B 的检查也失败。此时不选目标或引用无效目标，编辑会被拒绝 |
| 3 · A | 零退出，读回 A 的输出 | 只有 A 取得有效复验。B 没有新的运行结果 |

脚本自己记录每次启动的目录。交换先后顺序和复验目标，记录应分别是 `ABA`、`ABB`、`BAA`、`BAB`。单目录只启动两次。工程用例使用脚本化模型和真实 Python 进程。[真实模型另行取样](docs/v5.1/RESULTS.md#s5)，还要独立检查输入、产物和用户实际收到的答复。

## 架构与数据归属

**TypeScript · React · Node.js 22 · SQLite · Pi SDK 1.12.0**。浏览器通过宿主 API 发出请求，Pi Durable 负责运行、工具队列和已提交的回答。AegisPi 复用 Pi 的文件工具、模型目录和退避计算，在执行前核对权限与预算，在执行后保留操作结果。

| 遇到的问题 | 处理方式 | 源码入口 |
|---|---|---|
| 首条消息已提交，页面没收到确认 | 保留原提交身份，按原键只读核对。受理、执行、交付分别记录 | [首次发送](web/src/views/FirstChat.tsx) · [回执](src/runtime/chat-receipt.ts) · [任务查询](src/governance/task-facts.ts) |
| 工具退出了，结果可信吗 | 核对进程退出、回收、文件版本和唯一复验关系。切窗后仍需原页面续期 | [前台租约](src/runtime/foreground/lease.ts) · [复验](src/runtime/foreground/verification.ts) · [本机操作](src/governance/local-operation.ts) |
| 模型请求中断了，还能再发吗 | 仅对能证明未发出且预留已释放的临时故障按上限重试。长度截断的纯文本另行判断 | [发送前恢复](src/runtime/unsent-recovery.ts) · [续写](src/runtime/pi-sdk/text-continuation.ts) |
| 进度记错了，文件又被改过 | 项目更正核对版本。直接编辑、命令期间观察和事后变化分开呈现 | [学习记录](src/governance/learning-note.ts) · [任务差异](src/runtime/foreground/task-review.ts) · [打包对象读取](src/capabilities/workspace/git-pack.ts) |

[Pi Durable](src/runtime/pi-sdk/) 独占 `pi-durable.sqlite` 中的执行轨迹。宿主用 `aegis-gov.sqlite` 保存项目、许可、审批和费用，用 Markdown 保存知识材料。两个数据库独立提交。崩溃后若无法核实外部效果，任务会保留待核对状态，打开页面不会重新执行。详见[架构决策](docs/adr/README.md#v51)。

## 双端快速启动

请检出 [v5.1.0](https://github.com/NorthAdb/AegisPi/tree/v5.1.0)，在仓库根目录运行以下命令。只使用新目录，保留原程序和原数据。**不支持原地升级**。不要沿用旧的 `.env`、凭据或实例目录。

核对 Node.js `22.23.5`、内置 SQLite `3.54.1`、npm `10.9.9`。安装两套锁定依赖，由宿主提供构建后的静态页面。演示时不要启动 Vite 开发服务器。[四项依赖风险仍保留](docs/v5.1/RESULTS.md#delivery-deps)。

```sh
node -p "process.version + ' / SQLite ' + process.versions.sqlite"
npm --version
npm ci
npm ci --prefix web
npm run typecheck
npm run build --prefix web
```

把 `<新目录>` 替换为仓库外的全新绝对路径。先单独执行第一条检查。仅当返回 `empty` 时才继续初始化，最后一条应返回 `current`。结果不符时先[核对安装身份](docs/v5/INSTALLATION.md#新建实例)。

```sh
node src/index.ts --data-dir "<新目录>" --check-installation
node src/index.ts --data-dir "<新目录>" --initialize-only
node src/index.ts --data-dir "<新目录>" --check-installation
```

**Windows**　确认端口 4310 空闲，指定一个已存在的快捷方式目录。运行后双击生成的 `AegisPi.lnk`，按[首次登记步骤](docs/v5/INSTALLATION.md#console)用本机控制台口令确认。日常从同一入口打开。

```powershell
node scripts/create-desktop.ts "<新目录>" "<快捷方式目录>" 4310
```

**Linux**　从本机终端打开，按[手工登录说明](docs/v5/INSTALLATION.md#linux)取得该实例的控制台口令。

```bash
export AEGISPI_DATA_DIR="<新目录>"
bash scripts/manage-local.sh open
```

### 使用前先确认权限

- 发送对话前，在设置里核对模型、接收地址、披露范围与预算。模型调用可能收费。项目资料、一般命令诊断和本机账户执行分别授权。
- [可信本机](docs/v5/INSTALLATION.md#local)默认关闭。启用后程序以当前系统账户运行，可能访问项目外的文件和网络。停止任务不会撤回已经发生的写入。
- 可选加密历史默认关闭。文件撤销和轻量保存未开放。[配对备份](docs/v5/INSTALLATION.md#普通重启和恢复)只用于同构建离线核对，工作区和 Vault 需要另行保护。

## 开发与验证

完成上面的依赖安装和构建后，可直接运行下面两项检查。它们使用临时数据，无需配置模型密钥或启动个人实例。

```sh
node tests/governance/task-facts.ts
node tests/runtime/first-chat-recovery.ts
```

第一项验证查询不写库，撤权后无法再读取。第二项在 Pi 创建会话和宿主保存回执之间强制中断子进程。预期看到 `PASS first-chat crash 73, replay 409, no new conversation or reservation`。子进程退出 73 是预设故障，测试本身应退出 0。

要复现前面的双目录案例，请在可写的独立检出中准备好 Python 3（Windows 用 `python`，Linux 用 `python3`）。运行下列命令可看到两个单目录和四个双目录用例。它们会创建临时项目并启动真实进程，模型由本机测试程序模拟。

```sh
node evals/v5-m6/projects.ts --checks-only
```

[工程测试指南](tests/README.md) · [GitHub Actions](https://github.com/NorthAdb/AegisPi/actions/workflows/ci.yml) · [候选验收及首败](docs/v5.1/RESULTS.md#delivery) · [文档中心](docs/README.md)

真实模型核心任务首轮通过 4/6。修复后按每题最近一次有效结果汇总为 6/6，样本来自不同构建，不能据此估算日常成功率。[最终学习接续取样](docs/v5.1/RESULTS.md#delivery-ui)收到四份正文和一张待选择卡，原脚本超时记录保留。自然跨周接续尚未实测。

## 历史安全基线与封存 Tag

| 版本 | 历史记录 |
| --- | --- |
| `v1-zero-trust-baseline` · `3a88b68` | 327/327 |
| `v2-zero-trust-runtime-baseline` · `6e5315c` | [Stage 1–3 与 R-14](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v2/stage3-audit/R14-ACCEPTANCE-REPORT.md) |
| `v3.0.0` · `73477cd` | [交付验收](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3-FINAL-ACCEPTANCE.md) · [含真实模型的三轴评测](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md) |
| `v3.1.1` · `ac333f0` | [v4 起点与跨平台记录](https://github.com/NorthAdb/AegisPi/blob/v4.0.1/docs/v3/audit/V3.1-ACCEPTANCE.md) |
| [v4.1.0](https://github.com/NorthAdb/AegisPi/tree/v4.1.0) · `57c41cf` | [版本说明与历史验收](docs/v4/CHANGELOG.md#v410) · [维护分支](https://github.com/NorthAdb/AegisPi/tree/v4) |
| [v5.0.0](https://github.com/NorthAdb/AegisPi/tree/v5.0.0) · `3f246d5` | [原版安装](https://github.com/NorthAdb/AegisPi/blob/v5.0.0/docs/planning/V5-INSTALLATION.md) · [工程验收](docs/v5/archive/V5-M8-RESULTS.md#release-checks) |
