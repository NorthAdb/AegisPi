# AegisPi v2 自用目录结构与工作区机制指南

本文说明 AegisPi v2 在单机自托管（Windows 为主）下的目录分工、运行数据文件用途，以及绑定与使用受管工作区时的文件写入规则，方便日常维护、备份与清理。

---

## 一、三个核心目录分工（代码、工具链、运行数据彻底分离）

日常运行 AegisPi v2 时，系统严格区分**程序代码**、**运行数据**与**用户工作区**，三者互不混放：

| 角色 | 典型路径（Windows） | 是否含敏感数据 | 说明 |
| --- | --- | --- | --- |
| **1. 主程序代码仓** | `<repo>`（如 `D:\AegisPi\aegis-pi`） | 否 | Git `v2` 分支源码、前端 `web/`、验收测试与启动脚本 `scripts/`。正常启动后不会向代码仓写入个人运行数据。 |
| **2. 锁定工具链** | `<tools>\node-v22.23.5` | 否 | 精确锁定的 Node `22.23.5`（内置 SQLite `3.54.1`）与 npm `10.9.9`，供 `scripts/start-local.ps1` 与 `scripts/manage-local.ps1` 调用。 |
| **3. 正式运行数据目录** | 默认 `%LOCALAPPDATA%\AegisPi`（可用 `--data-dir` 指定，**建议放 SSD**） | **是** | 存放全部双库状态、偏好设置、加密凭据与受管附件；**严禁提交进 Git，也禁止设为工作区根目录**。 |

此外，日常维护通常会配套两类辅助目录：

- **配对备份目录**（如 `%LOCALAPPDATA%\AegisPi-backups\<snapshot-name>`）：由 `--paired-backup` 在停机后生成的双库一致快照，供升级失败时通过 `--restore-paired-backup` 一键回退。
- **系统临时目录**（`%TEMP%\aegis*`）：自动化测试套件、Docker 沙箱只读快照及临时验收截图使用系统临时目录；正式宿主停机且无测试运行时，可安全清理。

---

## 二、正式运行数据目录内部文件说明

在默认数据目录（`%LOCALAPPDATA%\AegisPi`）中，各文件与子目录职责如下：

```text
%LOCALAPPDATA%\AegisPi\
├── aegis-gov.sqlite            # 宿主治理库（WAL + FULL）：审批、预算三池、记忆、会话标题/FTS5、附件索引、MCP Pin、审计
├── aegis-gov.sqlite-wal / -shm # SQLite WAL 旁车文件（经 manage-local.ps1 优雅停机或备份前自动 checkpoint 归零）
├── pi-durable.sqlite           # Pi 持久轨迹库（WAL + NORMAL）：会话消息与状态机检查点
├── pi-durable.sqlite-wal / -shm
├── console-token.dpapi         # 控制台登录口令（Windows DPAPI CurrentUser 加密）
├── operator-credentials\       # 模型、邮件、GitHub、网络检索及自定义 MCP 的 DPAPI 加密凭据（按 UUID 存放）
├── operator-settings.json      # 操作员偏好：模型槽位、思考档位、预算上限、工作区绑定路径与读写白名单
├── operator-connections.json   # 外部账号连接元数据（仅记录 credentialRef UUID，不含明文密钥）
├── attachments\                # 受管聊天图片与文档附件落盘目录（首次上传附件时自动创建，不进 SQLite BLOB）
└── .aegispi-instance.json      # 运行实例记录（端口、进程标识与命名管道优雅停机校验信息）
```

> **备份与迁移铁律**：备份双库请始终在宿主停机后使用 `--paired-backup` / `--verify-paired-backup` / `--restore-paired-backup`（见 [README.md](../../README.md#启动本地控制台网页首次接入与配对备份)），不要在运行中直接手工复制单个 `.sqlite` 文件。

---

## 三、在某个目录下绑定 / 使用工作区时，会创建哪些文件？

**核心结论：绑定工作区本身是零侵入的，不会在目标工作区目录内创建任何配置文件、隐藏目录或数据库。**

按实际使用阶段拆分如下：

### 1. 绑定工作区时（零写入）

- 在控制台「设置 -> 工作区与预算」或顶栏「工作区设置」选定目录（例如 `D:\MyWorkspace`）并配置 `readPaths` / `writePaths` 后：
  - **目标工作区目录内**：**不创建任何文件**（0 侵入）。
  - **绑定关系存储位置**：全部保存在数据目录的 `operator-settings.json` 与 `aegis-gov.sqlite`（`source_read_grants`）中。
- 目录浏览辅助会自动屏蔽运行数据目录（`%LOCALAPPDATA%\AegisPi` 及当前 `--data-dir`），防止工作区与敏感数据目录重叠。
- 若后续该工作区目录在系统里被移动或删除，宿主重启不会崩溃，而是安全降级为“工作区未绑定”并在界面顶部提示重新选择。

### 2. 读取文件或运行本地 Docker 沙箱时（零写入）

- Agent 调用只读工具浏览/读取白名单文件时，不会在工作区内产生任何缓存或元数据文件。
- 运行本地脚本沙箱时，宿主不会把工作区以可写方式挂入容器，而是在系统临时目录生成一份**只读冻结快照**挂载给 `--network none` 容器，运行结束后立即回收容器与临时快照。

### 3. 发生显式写入、网页上传或沙箱产出导回时

只有在你明确配置的 `writePaths` 白名单范围内触发写操作时，目标工作区才会出现新文件：

1. **网页工作台拖拽/选择上传文件**（`src/capabilities/workspace/console-files.ts`）
   - 宿主先在目标子目录写入瞬时临时文件 `.aegispi-upload-<uuid>`，完成 Path Jail、UTF-8 文本与冲突校验后原子替换为目标文件名，并在 `finally` 中立即清理临时文件（正常执行不留 `.aegispi-*` 残留）。
   - 若目标文件已存在且未显式确认覆盖，服务端返回 `409` 并中止写入。
2. **受管导入 / 沙箱产出写回（V03 冲突保护）**（`src/capabilities/workspace/importer.ts`）
   - 正常情况下仅写入授权目标相对路径（如 `outputs/summary.md`）。
   - 若目标文件在快照生成后被所有者手动修改过，宿主绝不静默覆盖，而是将新产物另存为 `<原文件名>.conflict-<短ID><后缀>`（例如 `report.conflict-a1b2c3d4.md`），同时保留双方版本供人工比对。

---

## 四、推荐的日常自用维护习惯

1. **给工作区单独建一个干净目录**（如 `D:\AegisWorkspace` 或 `%USERPROFILE%\Documents\AegisWorkspace`），并在 `readPaths` / `writePaths` 中按单文件或目录前缀（以 `/` 结尾，如只读 `docs/`、可写 `uploads/`）细粒度放行；目录前缀同样自动屏蔽 `.env*`、符号链接/硬链接与越界路径，且「允许读取」与「授权发送给模型」保持分离。
2. **用管理脚本后台启停、复制口令、开机自启与一键打开**：
   - 后台启停、一键打开与复制口令：`.\scripts\manage-local.ps1 -Action start|status|stop|open|copy-token`（停机走命名管道优雅关闭以确保 WAL 合并归零；`copy-token` 在后台运行中也可直接解密 DPAPI 口令至剪贴板而不回显明文）。
   - 当前用户登录自启（零管理员权限，生成标准 Windows 启动项快捷方式，可在任务管理器「启动应用」中随时管理）：
     - 注册：`.\scripts\manage-local.ps1 -Action install-autostart`
     - 查看：`.\scripts\manage-local.ps1 -Action autostart-status`
     - 卸载：`.\scripts\manage-local.ps1 -Action uninstall-autostart`
3. **跨版本升级与定期轮转配对备份**：
   - 一键执行「优雅停机 → 双库配对备份 → 防篡改校验 → 自动轮转保留最近 7 份 `snap-*` 快照 → 可选自动重启恢复」：
     - `.\scripts\manage-local.ps1 -Action backup -KeepBackups 7 -RestartAfterBackup`
   - 轮转清理严格只作用于脚本生成的 `snap-YYYYMMDD-HHMMSS` 目录，绝不触碰你手工命名的归档快照（如 `pre-v14-*`）。
4. **只读耗时与缓存成本诊断**：
   - 需要排查单次运行的工具耗时或 `<50%` 低缓存命中花费占比时，可运行只读诊断 CLI（绝不修改双库，输出脱敏）：
     - `& 'D:\AegisPi\tools\node-v22.23.5\node.exe' src/cli/trace.ts --data-dir "$env:LOCALAPPDATA\AegisPi" --run-id <runId>`
