# v5 开发分支的安装和配对恢复

适用于 M7.5 批 4 之后的隔离验证。发行基线仍是 v4.1.0，[M7.5 V30](V5-M75-CLOSURE.md#v30) 已按本地范围签收，M8 未开始。当前检出的 package 版本号不能证明构建相同。参见 [ADR-0032](../adr/0032-v5-product-retirement.md)、[0033](../adr/0033-v5-fresh-install.md)、[0034](../adr/0034-v5-model-retirement.md)。

## 新建实例

使用 Node 22.23.5、SQLite 3.54.1、npm 10.9.9。选择没有旧配置、凭据、.env 或真实外部服务的独立检出。准备一个归本人所有的新父目录，以下路径均为占位符。请保持实例、备份和还原目标互相独立。避免通过链接访问它们。

```sh
npm ci
npm ci --prefix web
npm run typecheck
npm run build --prefix web
node src/index.ts --data-dir "<新目录>" --check-installation
node src/index.ts --data-dir "<新目录>" --initialize-only
node src/index.ts --data-dir "<新目录>" --check-installation
```

检查首次应返回 `empty`，初始化成功后应返回 `current`。该值只确认安装身份，不能证明任务已获准调度。初始化不启动控制台。Windows 可用 `scripts/manage-local.ps1 -Action start -DataDir "<新目录>"`。Linux 在隔离检出设置 `AEGISPI_DATA_DIR` 后运行 `bash scripts/manage-local.sh start`。只使用当前实例的控制台令牌。无配置时保持受限，可信本机委托默认关闭。[M7.6 通用前台命令](V5-IMPLEMENTATION.md#m76)仍是方案，不提供手工改库启用方式。新装、登录和目录授权本身均不开放命令。数字阶段、双档、旧页面、技能脚本、影子回放及免审 GitHub 写入已退出。旧配置与数据库均无升级入口。重新选择外部目录须重新授权。

## 普通重启和恢复

正常停止后使用同一份代码、锁、依赖和原目录重启。安装标记绑定目录与两个数据库的文件身份。治理库格式为 5000。代码或锁发生变化、复制整个旧目录、替换单库、缺标记、安装中断或只有边车时，保全现场并选择新目录或匹配的环境。不要编辑标记、补表或删除 WAL。合法崩溃留下的 WAL 需要与原实例一起核验。

停止源实例，在相同构建中执行以下命令。备份路径必须尚不存在，还原目标须为空或尚不存在。

```sh
node src/index.ts --data-dir "<源目录>" --paired-backup "<新备份>"
node src/index.ts --verify-paired-backup "<新备份>"
node src/index.ts --data-dir "<独立空目标>" --restore-paired-backup "<新备份>"
```

备份应包含两库和 `paired-backup-manifest.json`，清单版本为 3。自行保护备份目录及来源，摘要不能证明制作者身份。Windows 管理备份会重新验备，不再按名称自动清理兄弟目录，`-KeepBackups` 已移除。请单独管理容量、凭据、配置、项目、Markdown 和 Vault。双库备份不包含这些外部文件。

**快照还原后仅供离线核对。** 还原返回 `scheduling: restricted`，直接宿主报告 `NEEDS_ATTENTION`，服务入口拒绝启动。旧会话和持续许可撤销，目录脱离，Vault 阻断，待发信号隔离，待提交效果隔离，提交中的结果记为 `UNKNOWN`。还原会写入 `snapshot_restricted` 审计事件。先对照费用、审批、实际投递回执、来源、文件版本以及快照后的撤权。没有自动解封、自动重发或原地覆盖通道。需要继续工作时选择已核实的原实例或另行初始化，避免两个实例同时操作同一资产。遇还原中断须保留目标，另选空目录重试。
