# AegisPi v4.1 部署与维护

> v5 候选使用[全新目录与同构建配对恢复](../planning/V5-INSTALLATION.md)。本页保留 v4.1 维护步骤和早期隔离演练记录。请勿对 v5 使用旧版升级命令或旧数据目录。

[首次安装](../../README.md#双端快速启动) · [Windows](#windows) · [Linux](#linux) · [备份](#backup) · [旧数据兼容](#upgrade) · [恢复](#restore) · [排障](#trouble) · [停用](#retire)

**先确认原数据目录，再启动。** 端口决定浏览器连向哪里，数据目录决定打开哪套账本、会话和配置。即使都在 `127.0.0.1:4310`，换了目录也可能出现空白工作台。新建实例使用空目录即可。只有沿用旧数据才需要[核对版本](#upgrade)。

| 位置 | 如何辨认 | 维护时保留什么 |
| --- | --- | --- |
| 程序目录 | 有 `package.json`、`scripts/`、`src/` 和 `web/` | 记录 `git rev-parse HEAD`，保留可运行的旧程序、锁文件及本地配置。Linux 默认数据可能就在这里 |
| 宿主数据目录 | 已初始化的实例通常有 `aegis-gov.sqlite` 和 `pi-durable.sqlite` | 整个目录，包括附属文件、附件、受保护的凭据和设置 |
| Vault | 「设置 → 工作区与预算」中绑定的知识库目录 | 整个绑定目录，包括 `raw/`、`wiki/`、`briefings/` 和 `_conflicts/`。沿用原路径，不因目录名不同再套一层 `AegisWiki` |
| 本机工作区 | 同一设置页中的项目目录 | 自行备份项目及未提交文件，逐项核对读写范围 |
| 备份目录 | 配对快照中有 `paired-backup-manifest.json` 及两份数据库 | 保留各次快照的完整目录，另留一份离线副本 |

以下命令从对应版本的仓库根目录执行。先核对 `node --version` 为 `v22.23.5`，npm 为 `10.9.9`。使用原系统账户。不要把本机控制台口令、模型密钥或备份发到聊天、仓库和问题报告中。

<a id="windows"></a>

## Windows 日常管理

[管理脚本](../../scripts/manage-local.ps1)默认使用 `%LOCALAPPDATA%\AegisPi`，v4.1 快速启动显式指定 `%LOCALAPPDATA%\AegisPi-v4.1`。先检查各目录是否有库。多处都有时，查看以前的启动命令或自启快捷方式参数，不能仅凭修改时间选库。

```powershell
foreach ($name in 'AegisPi-v4.1','AegisPi','AegisPi-v4') {
    $dir = Join-Path $env:LOCALAPPDATA $name
    [pscustomobject]@{
        Path = $dir
        Governance = Test-Path -LiteralPath (Join-Path $dir 'aegis-gov.sqlite')
        Execution = Test-Path -LiteralPath (Join-Path $dir 'pi-durable.sqlite')
    }
}
.\scripts\manage-local.ps1 -Action autostart-status
```

确认路径后，在每个新终端先设置这组参数。旧实例或自定义路径请替换为原来的目录和端口。显式传入 Node 路径可以避免依赖脚本内置的开发机路径。

```powershell
$instance = @{
    NodeExe = (Get-Command node.exe).Source
    DataDir = Join-Path $env:LOCALAPPDATA 'AegisPi-v4.1'
    Port = 4310
}
.\scripts\manage-local.ps1 @instance -Action status
```

下表每行是独立操作。`status` 只识别这个目录的受管进程。前台用 `start-local.ps1` 启动的实例应回到原终端按 Ctrl+C，等待退出。

| 目的 | PowerShell 命令 |
| --- | --- |
| 后台启动 | `.\scripts\manage-local.ps1 @instance -Action start` |
| 复制当前用户的登录口令 | `.\scripts\manage-local.ps1 @instance -Action copy-token` |
| 打开控制台，**未运行时会启动** | `.\scripts\manage-local.ps1 @instance -Action open` |
| 正常停机 | `.\scripts\manage-local.ps1 @instance -Action stop` |
| 登录 Windows 后自启 | `.\scripts\manage-local.ps1 @instance -Action install-autostart` |
| 取消自启，保留数据 | `.\scripts\manage-local.ps1 @instance -Action uninstall-autostart` |

登录 [本机控制台](http://127.0.0.1:4310) 后清理剪贴板。自启快捷方式记录脚本和实例参数，移动程序或更换版本后重新核对。建议手动启停成功后再启用。`autostart-status` 只查看快捷方式，`uninstall-autostart` 不会停止正在运行的进程。停机超时先核对进程和端口，强制结束无法确认 WAL 已写回。

<a id="linux"></a>

## Linux 日常管理

[管理脚本](../../scripts/manage-local.sh)读取环境变量及仓库根目录的 `.env`。未指定数据路径时使用仓库下的 `data/`，即使执行 `status` 也会创建缺失目录。以下路径对应 v4.1 快速启动，旧实例请改回原路径。新终端需重新设置变量，路径、系统用户和运行目录应与启动时一致。

```bash
export AEGISPI_STAGE=3 AEGISPI_PORT=4310
export AEGISPI_DATA_DIR="$HOME/.local/share/aegispi-v4.1"
test -d "$AEGISPI_DATA_DIR" && bash scripts/manage-local.sh status
```

启动用 `bash scripts/manage-local.sh start`，停止用 `bash scripts/manage-local.sh stop`，重启用 `bash scripts/manage-local.sh restart`。默认连接 [本机控制台](http://127.0.0.1:4310)。

v5 开发分支另支持 `bash scripts/manage-local.sh open`。先核准数据目录与端口，未运行时会启动。已运行时复用私有管理套接字核对目标和就绪状态。无桌面或缺少 xdg-open 时使用输出的本机地址。Windows 的受管 open 也要求就绪。首次登录、过期或注销后仍须手工输入口令。不同端口可共享浏览器 Cookie，多实例建议分别使用独立浏览器配置。

若未自行设置 `AEGISPI_CONSOLE_TOKEN`，脚本在私有运行目录生成口令。下方只显示文件路径，请在本机私下打开并复制到登录框，登录后清理剪贴板。运行目录清理后，原文件可能不再存在。

```bash
dir=$(cd -- "$AEGISPI_DATA_DIR" && pwd -P) &&
id16=$(printf '%s' "$dir" | sha256sum | cut -c1-16) &&
printf '%s/%s.token\n' "${XDG_RUNTIME_DIR:-/tmp}/aegis-pi-$(id -u)" "$id16"
```

同目录的 `.log` 可用于本地排障。状态不可达时先核对管理套接字、口令来源和监听进程。不要改用其他账户启动。

<a id="backup"></a>

## 停机备份与验证

**配对快照只覆盖两份数据库及配对清单。** 仅复制 Markdown 会漏掉授权、任务和费用，仅留双库会漏掉文档、配置和附件。

1. 暂停新任务和外发，核对在途研究、待审提案、未决审批、休眠任务、预算占用及外部回执。暂停同步工具和其他编辑器写入。记下当前版本、数据目录、Vault、工作区、端口和启动方式。
2. 正常停机，确认进程退出、自启不会拉起。将整个数据目录、Vault、工作区和必要的环境配置复制到仓库外的受限位置。保留 WAL、SHM 等附属文件。按文件数、大小和 SHA-256 核对副本。不要把明文口令写入清单。
3. 用**当前仍兼容原库的程序**执行下方一种配对备份。工具会做检查点，操作前先完成上一步原样复制。保留验证成功的快照及对应版本的程序。
4. 记录验证结果、时间和快照路径。Windows DPAPI 依赖原账户环境，Linux 要保护密钥文件和权限。换机前确认有重新配置凭据的办法。仅复制受保护文件不能保证异机可解密。

### Windows 配对快照

沿用上面的 `$instance`。每个实例使用单独的备份根目录。脚本会停止受管实例、创建快照并校验。默认保留最近 7 份匹配命名的快照，可能清理更早的快照。升级用的回退副本应另存到轮换目录之外。

```powershell
$backupRoot = Join-Path $env:LOCALAPPDATA 'AegisPi-backups\primary'
$result = .\scripts\manage-local.ps1 @instance -Action backup -BackupDir $backupRoot
$result | Select-Object Snapshot, Verified, Retained, Pruned, HostState
```

确认 `Verified` 为真且 `HostState` 为 `Stopped`。升级时不要添加 `-RestartAfterBackup`。要单独复查刚才的快照，确认 `$result.Snapshot` 有值后执行 `& $instance.NodeExe src/index.ts --verify-paired-backup $result.Snapshot`，检查 `$LASTEXITCODE` 为 0。

### Linux 配对快照

确认 `AEGISPI_DATA_DIR` 指向实际数据目录，并使用与启动时相同的 Node。选取未使用的快照路径。任一环节失败都先停下排查。

```bash
umask 077
backup_root="$HOME/.local/share/aegispi-backups"
snapshot="$backup_root/snap-$(date +%Y%m%d-%H%M%S)"
test -f "$AEGISPI_DATA_DIR/aegis-gov.sqlite" &&
test -f "$AEGISPI_DATA_DIR/pi-durable.sqlite" &&
mkdir -p -- "$backup_root" &&
node src/index.ts --data-dir "$AEGISPI_DATA_DIR" --paired-backup "$snapshot" &&
node src/index.ts --verify-paired-backup "$snapshot"
```

最后一条验证命令应退出 0。清单校验能发现摘要与身份不符，仍需单独验证恢复和启动。

<a id="upgrade"></a>

## 仅沿用旧数据时核对版本

**v5 开发分支的隔离演练。** [ADR-0027](../adr/0027-pi-sdk-and-execution-environment.md) 要求新旧程序、依赖、快捷方式、数据目录相互隔离。以下命令只适用于 1.10.0 / v25 旧程序在停机后已验过的合成备份。核对旧锁 SHA-256 为 `f3a4f7e06b22afe1c53c9cfdb31c7574d8f032468106eb60d5c415aeb2a86006`，用原程序执行 `--verify-paired-backup` 成功后，从可信现场单独保存 `paired-backup-manifest.json` 的 SHA-256（小写）。摘要用于确认操作员已核实的来源，不能证明未知备份来自旧程序。封存原件，新程序只对复制出来的独立副本操作。

```text
node src/index.ts --verify-paired-backup "<旧快照副本>" --import-v25-sha256 "<留存摘要>"
node src/index.ts --data-dir "<新空目录>" --restore-paired-backup "<旧快照副本>" --import-v25-sha256 "<留存摘要>"
```

验备成功后再恢复。另行恢复同一时点的配置与库外文件。旧备份须为 v25，治理升级在安装前的临时副本中完成。新程序只接受 1.12.0 / v26 的当前现场，M1、M2 的 1.12.0 / v25 样本须用原检出隔离读回。首次启动完成配对和恢复核对后才在释放调度前切换代次。正常重启保留持续选择，使用时仍须核验。恢复备份会使快照中的持续选择失效，按返回的 `reconfirmContinuity` 数量重新确认，不能由恢复自动补授或重发命令。中断时保留目录，重新从封存副本开始。不要手改标记、原地降级或复制单库。同版新备份使用格式 2 和实际锁摘要，按下方普通命令处理。换根须走配对恢复。旧程序绕开新入口不会受到保护。未开放写入时退回完整旧程序、原锁和原配对备份，新增业务按下方对账。

**以下为 v4 原版行为。**

v4.1.0 新库为 v25。首次打开 v4.0.1 的 v24 治理库会自动迁移。**禁止旧程序打开迁移后的任一库**，即使能启动也不能证明兼容。更早的 v4.0.0 还涉及 [Pi 执行库迁移](../adr/0019-pi-sdk-upgrade.md)。

1. 用原版本[停机并验证配对备份](#backup)，另存旧程序、数据目录及库外文件。清单的 `version` 是清单格式。用下方命令查治理库版本，来源或版本不明时停止。
2. 先在隔离环境用合成数据验证迁移、重启和[恢复](#restore)。开发仓库可运行 `node tests/migration/v41-restore.ts`。不要拿原库试开。保留升级前后的两套快照，分别配合原版本和新版本使用。
3. 确定沿用旧数据时，只运行一个宿主，核对目录与端口。重载网页后检查登录、会话、项目、权限、待审任务、Wiki 原文、费用与未决回执。遇到空库、权限或费用异常立即停止，复核后再恢复调度、外发和自启。

将参数替换为快照或已停机恢复目录中的治理库文件绝对路径。不要对执行库运行此命令。

```text
node -e "const db = new (require('node:sqlite').DatabaseSync)(process.argv[1], {readOnly:true}); console.log(db.prepare('PRAGMA user_version').get().user_version); db.close()" "<目录>/aegis-gov.sqlite"
```

<a id="restore"></a>

## 恢复配对备份

先停止宿主，隔离外发，另存失败现场。若已经开放使用并产生新记录，先核对新增文档、授权、账本与外部回执。无法确认的外部写入保持 `UNKNOWN`，不要重发。**禁止旧程序直接打开迁移后的任一数据库。**

回退时，在保留的旧程序目录中验证升级前的完整快照。同版本恢复时，两条命令均使用快照对应的程序和路径。以下是命令格式，两个路径必须替换为实际绝对路径。先用合成数据演练，使用独立空目标，不能指向现用目录或备份目录。

```text
node src/index.ts --verify-paired-backup "<配对快照目录>"
node src/index.ts --data-dir "<独立恢复目录>" --restore-paired-backup "<配对快照目录>"
```

第一条验证命令退出 0 后才执行第二条恢复命令。恢复会替换目标双库，保留返回的回滚目录。v24 和 v25 恢复到空目录时都会阻断 Vault 授权，快照中仍有效的 Vault 模型许可也会撤销。核对双库配对检查、原会话与附件权限、Vault 绑定及撤权记录。未能确认权限时保持隔离。

**空目录恢复不会补入快照之后的业务记录。** 对照保留的新版现场逐项核查此后发生的撤权、费用和外部操作。旧库里查不到某次操作也不能据此重发。对账前保持外发和调度关闭，无法确认的回执保留为 `UNKNOWN`。演练成功后，正式回退也要用匹配的程序和整对快照，并协调恢复同一时点的配置、附件、Vault 与工作区。重新核对上面的验收项。不要手工拼接数据库、删 WAL、移除恢复标志或复制演练库覆盖原库。

<a id="trouble"></a>

## 常见故障

**v4.1 候选版切换目录后项目提示暂停。** 宿主校验目录路径及文件系统身份，同名重建或复制到另一目录不保证匹配。优先切回仍存在的原目录，核对提示开关并手动重新关联。原目录无法恢复时，保留旧项目，在新目录另建项目。不要修改项目绑定、回填已解除的来源或删除历史外键。双库回退仍按上节执行。

| 现象 | 优先检查 |
| --- | --- |
| 端口被占用或提示实例已运行 | 查本机监听进程和原启动方式。不同端口也不能同时使用同一数据目录。不要结束无关进程 |
| 登录后没有历史记录 | 比对数据路径、系统账户、端口和自启参数。不要向空实例重新导入、混合两套数据库或重新绑定 Vault |
| 控制台登录失败 | 核对当前实例的口令和端口。模型 API Key 不能用于控制台登录 |
| 升级后页面空白或加载分块失败 | 先保存输入草稿，确认已构建新版 Web，再重载页面。先查任务是否已受理 |
| 管理脚本超时 | 先查状态和真实监听进程。Windows 可用 `Get-NetTCPConnection -State Listen -LocalPort 4310`，Linux 可用 `ss -ltnp`。未确认停机时不要复制运行中的库作为一致备份 |
| 需要 Docker 或出现沙箱残留 | 普通 Standard 笔记操作无需启动沙箱。检查具体任务和[生命周期约束](../adr/0009-week2-docker-test-lifecycle.md)，只处理已确认归属的资源，避免全局清理 |

<a id="retire"></a>

## 停用和卸载

仅暂停使用时正常停机并取消自启即可。准备移除程序时，先确认备份可恢复，核对计划任务、第三方授权和设备上的同步副本。确认数据目录不在程序目录内，再移除该版本的代码和依赖。Linux 尤其要检查 `data/` 和 `.env`。不再使用的服务凭据应在供应商处撤销。

**卸载程序不会替你决定个人资料的去留。** 对宿主数据、Vault、工作区和备份分别决定保留期限。共享的 Node、Docker、WSL、Obsidian 及其他项目资源无需卸载。
