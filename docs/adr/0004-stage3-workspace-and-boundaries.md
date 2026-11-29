# ADR-0004 · 阶段三工作区与运行边界

接受任务书 3 的阶段三裁决。阶段三由 `--stage 3` 或 `AEGISPI_STAGE=3` 显式启用，沿用阶段二授权以及双库所有权。

每个 Workspace 作业使用一次性、零凭据、无网容器。宿主冻结授权输入为只读快照，给作业独立可写卷，确认写者退出后按 V03 受管导入规则核验产物与冲突。这项决议取代 v2.3 裁决 4 的常驻 Workspace 容器。沙箱的受限获取阶段独立运行，正式获取需要受控出网边界。

Watchdog 与 Dreaming 本轮采用确定性策略。Watchdog 检测循环并执行有限纠偏，Dreaming 产生可人工决定的归档与冲突建议。模型设置维持 `thinkingLevel=off`，沿用 S2-P0-2 的计费上界契约。

备份前先关闭持有数据目录的宿主，然后用锁定 Node 运行 `src/index.ts --data-dir <目录> --paired-backup <新目录>`。恢复前运行 `src/index.ts --verify-paired-backup <备份目录>`，命令校验双库摘要、治理水位和 Pi 轨迹身份。

在 Windows Node 22.23.5、SQLite 3.54.1、SDK 1.6.0 上，先用 SDK 创建并关闭文件型轨迹库，再调用 `await openNodeSqliteStorage(tracePath, { mode: "read-only" })`，迁移初始化即失败。原始错误为 `Error: attempt to write a readonly database`，`code: 'ERR_SQLITE_ERROR'`，`errcode: 8`。恢复工具先验证已检查点的轨迹文件，再拷贝到新建临时目录。SDK 在副本完成迁移后，以 `Harness.open(..., { readOnly: true, ... })` 核对轨迹；原备份保持逐字节不变。
