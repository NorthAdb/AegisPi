# ADR-0004 · 阶段三工作区与运行边界

接受任务书 3 的阶段三裁决。阶段三由 `--stage 3` 或 `AEGISPI_STAGE=3` 显式启用，沿用阶段二授权以及双库所有权。

每个 Workspace 作业使用一次性、零凭据、无网容器。宿主冻结授权输入为只读快照，给作业独立可写卷，确认写者退出后按 V03 受管导入规则核验产物与冲突。这项决议取代 v2.3 裁决 4 的常驻 Workspace 容器。沙箱的受限获取阶段独立运行，正式获取需要受控出网边界。

Watchdog 与 Dreaming 采用确定性策略。Watchdog 检测循环并执行有限纠偏，Dreaming 产生可人工决定的归档与冲突建议。Post-Stage-3 在实测验证 DeepSeek 推理 token 计入 `max_tokens` 后开放对应档位。压缩与摘要一律使用 `thinkingLevel=off`，沿用 S2-P0-2 的计费上界契约。

备份前先关闭持有数据目录的宿主，然后用锁定 Node 运行 `src/index.ts --data-dir <目录> --paired-backup <新目录>`。用 `src/index.ts --verify-paired-backup <备份目录>` 核对双库摘要、治理水位和 Pi 轨迹身份。`src/index.ts --data-dir <目录> --restore-paired-backup <备份目录>` 在持有同一 Windows 内核命名管道锁时重新验证并还原双库。还原被强制终止时，`.paired-restore-pending` 会阻止打开该数据目录，等待人工核对其中指向的回滚目录和还原文件。

在 Windows Node 22.23.5、SQLite 3.54.1、SDK 1.6.0 上，先用 SDK 创建并关闭文件型轨迹库，再调用 `await openNodeSqliteStorage(tracePath, { mode: "read-only" })`，迁移初始化即失败。原始错误为 `Error: attempt to write a readonly database`，`code: 'ERR_SQLITE_ERROR'`，`errcode: 8`。恢复工具先验证已检查点的轨迹文件，再拷贝到新建临时目录。SDK 在副本完成迁移后，以 `Harness.open(..., { readOnly: true, ... })` 核对轨迹；原备份保持逐字节不变。

### Windows 只读工作区 Path Jail 信任边界（路线 A 定案）

`src/capabilities/workspace/reader.ts` 与已冻结的 `src/capabilities/workspace/importer.ts` 共同沿用 v2.3 裁决 4 与裁决 5 的单用户信任前提：宿主同用户的其他本机程序处于受信计算基（TCB）内，不参与对抗性篡改权威工作区树。`reader.ts` 已对静态及顺序场景下的路径穿越、symlink、junction、reparse point、hardlink、NTFS ADS 与 Windows 保留设备名实施硬拒绝，并在 `openSync` 前后执行全组件 `path-jail`、`dev/ino/size/nlink===1` 以及 `mtime/ctime` 一致性核验。

Windows 下的标准 `node:fs` 不暴露内核级目录相对句柄打开（`NtOpenFile(RootDirectory)`）与句柄最终路径反查（`GetFinalPathNameByHandleW`），因此纯 Node 无法根除同用户恶意进程在微秒级窗口内反复替换父目录的 ABA 竞态。在当前单用户自托管与零原生插件约束下，同用户恶意进程本已拥有全盘与进程内存访问权，因此不引入额外自编译 Win32 原生二进制。若未来部署边界切换为独立低权限 Windows 服务账户与专用 NTFS ACL，应引入受 SHA-256 钉死的最小 Win32 句柄级只读助手替代该前提。

### Windows Docker Desktop 两阶段沙箱耗时与磁盘介质备注

本机 Windows Docker Desktop 上，最小两阶段沙箱作业（`acquisition` 隔离网络与受控代理、只读导出、`--network none` `execution`、Host Oracle 裁决与全量资源清理）5 次暖启动实测为 `45.0–52.0 s`（p50 `49.2 s`、p95 `52.0 s`），超出首轮 `15 s` 性能目标；零残留容器、网络与卷硬红线全部通过。2026-11-30 负责人正式接受该 Windows Docker Desktop 多容器生命周期固有开销，不以合并容器或改常驻容器的方式削弱零信任边界。

运行环境备注（2026-11-30 根因核查修订）：早期首轮复跑中演示数据目录位于 `D:` 盘仓库根时曾出现不稳，后续受控实验证实并非 Docker Desktop 跨盘符挂载缺陷，而是物理介质差异——本机 `C:` 为 NVMe SSD（`aegis-gov.sqlite` `PRAGMA synchronous=FULL` 单事务 p50 `0.56 ms`，`POST /api/conversations` p50 `8.79 ms` / max `18.95 ms`），`D:` 为 7200 RPM SATA 机械硬盘（单事务 p50 `41.9 ms`，慢 75×；仓库目录内 `POST /api/conversations` p50 `155.3 ms` / max `377.0 ms`）。慢盘延迟击穿了演示脚本原有 `150 ms` 固定等待，并与 `web/src/App.tsx` `refreshGlobalData` 缺序号保护的选中态回滚竞态叠加；而 15 s 超时后测试 `finally` 在 Windows 上通过 `SIGTERM` 硬杀宿主并先删 `fixtureServer`，进一步引发了孤儿 `worker` `0/1`、`tmpfs` 卷 300 s 后自然清空与子网残留。修复前端竞态与演示事件等待/兜底清理后，`D:` 盘仓库根连续 3/3 通过（`100.4–107.5 s`，零残留）。由于治理库强制开启 `WAL + FULL`，真实自用仍建议将 `--data-dir` 置于 SSD（如系统盘）以获得低延迟写盘体验。
