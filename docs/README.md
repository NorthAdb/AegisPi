# AegisPi 文档中心 · v4.0.1

[第一次安装](../README.md#双端快速启动) · [已有数据，先看升级与回退](v4/OPERATIONS.md#upgrade) · [本版改了什么](v4/RELEASE-NOTES-4.0.1.md)

## 日常使用

| 我想做什么 | 从这里开始 |
| --- | --- |
| 打开已有实例、找登录口令、停止后台服务 | [Windows](v4/OPERATIONS.md#windows) · [Linux](v4/OPERATIONS.md#linux) |
| 接入模型，弄清哪些资料会发出去 | [配置模型和预算](v4/GUIDE.md#models) · [工作区和送模授权](v4/GUIDE.md#资料能送到哪里) |
| 从一条收藏开始 | [投递与早报](v4/GUIDE.md#第一次投递) → [核对修订](v4/GUIDE.md#审阅一条修订) → [搜索 Wiki](v4/GUIDE.md#单独试一次正文搜索) |
| 比较多份资料，跟踪条件变化 | [委托研究](v4/M3-USER-GUIDE.md) · [持续关注](v4/M4-USER-GUIDE.md) |
| 解决问题 | [找不到资料、费用或任务异常](v4/GUIDE.md#遇到异常) · [启动、登录和数据目录排查](v4/OPERATIONS.md#trouble) |
| 维护电脑或更换版本 | [备份与验证](v4/OPERATIONS.md#backup) · [恢复与回退](v4/OPERATIONS.md#restore) · [停用和卸载](v4/OPERATIONS.md#retire) |

## 开发与追溯

[开发入口](v4/README.md) · [系统架构](v4/ARCHITECTURE.md) · [验收手册](v4/DEVELOPMENT.md) · [按功能运行测试](../tests/README.md) · [版本与验收记录](v4/README.md#m0-results)

## 架构决策

按问题查阅。早期决议保留当时的版本与范围，执行升级以 [ADR-0019](adr/0019-pi-sdk-upgrade.md) 为准。

**运行时与版本**

[0001 模型链路最小方案：容器提议、宿主复用 Pi 1.5.2 执行](adr/0001-model-path-pi-host-execution.md) · [0002 AegisPi v2 分支迁移与工程约束切换（Pi Durable 1.6.0 + 纯 TypeScript）](adr/0002-v2-pi-durable-migration.md) · [0008 v3 运行时防腐蚀边界、宿主数据自持与跨平台治理](adr/0008-v3-runtime-boundary-and-cross-platform-governance.md) · [0018 私有包版本跟随产品基线](adr/0018-private-package-versions.md) · [0019 Pi 执行引擎升级与成对回退](adr/0019-pi-sdk-upgrade.md) · [0020 显式限定 Pi 模型接口](adr/0020-model-egress.md)

**数据、权限与网页**

[0003 第 1 周预算任务归属、双库配对回退识别与治理库 DDL 调整](adr/0003-week1-budget-attribution-and-paired-recovery.md) · [0004 阶段三工作区与运行边界](adr/0004-stage3-workspace-and-boundaries.md) · [0006 阶段三只读 Code Mode](adr/0006-read-only-code-mode.md) · [0007 工具图片在持久化前校验](adr/0007-tool-image-persistence-boundary.md) · [0011 Vault 本地读取、索引与模型披露分权](adr/0011-v4-vault-disclosure.md) · [0012 Standard 技术文档提取与隔离摘要](adr/0012-standard-capture.md) · [0013 Standard 文档和运行时授权一致性](adr/0013-pilot-runtime.md) · [0015 Standard 主动投递正文范围与复抓](adr/0015-standard-recapture.md) · [0021 研究网页与请求生命周期](adr/0021-joint-review.md)

**界面、模型与性能**

[0005 Web 控制台采用 Elanor](adr/0005-web-elanor-native-ui.md) · [0010 v3.1 标准档模型目录与工作台稳定性](adr/0010-v3-1-standard-provider-catalog-and-ux-hardening.md) · [0017 两阶段沙箱和 Watchdog 性能目标](adr/0017-performance-targets.md) · [0022 用量回执和对话等待时间](adr/0022-budget-and-latency.md) · [0023 Wiki 主题索引目录容量](adr/0023-wiki-index-enumeration.md)

**测试与验收**

[0009 Week 2 Docker 测试资源生命周期](adr/0009-week2-docker-test-lifecycle.md) · [0014 R04 实操复验](adr/0014-r04-pilot.md) · [0016 按功能组织回归测试与评测](adr/0016-functional-test-layout.md)

## 历史版本

- **v3**　[总蓝图](v3/AEGISPI-V3-MASTER-BLUEPRINT.md) · [方向调研](v3/DIRECTION-RESEARCH-REPORT.md) · [基础验收](v3/audit/TB-V3-0-ACCEPTANCE.md) · [v3.0](v3/audit/V3-FINAL-ACCEPTANCE.md) · [v3.1](v3/audit/V3.1-ACCEPTANCE.md) · [认知评测](v3/eval-reports/COGNITIVE-BENCH-REPORT.md)
- **v2**　[阶段三清单](v2/stage3-audit/STAGE3-ACCEPTANCE-CHECKLIST.md) · [模型联调](v2/stage3-audit/R01-DEEPSEEK-LIVE-REPORT.md) · [R-14 实机验收](v2/stage3-audit/R14-ACCEPTANCE-REPORT.md)
- **历史原件**　[安全基线与标签](../README.md#历史安全基线与封存-tag) · [v3 自用指南、演示、交接单及任务书原件](https://github.com/NorthAdb/AegisPi/tree/v4.0.1/docs/v3)。离线可用 `git ls-tree -r --name-only v4.0.1 -- docs/v3` 查路径，再用 `git show v4.0.1:docs/v3/SELF-USE-GUIDE.md` 读取，无需切换代码。
