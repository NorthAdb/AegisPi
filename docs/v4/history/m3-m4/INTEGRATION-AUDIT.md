# M3 / M4 · 原有审计与八帧取证

合并后结论见[正式签收报告](M3-M4-FINAL-REPORT.md)。以下保留原审计范围。

这是[既有技术审计](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/INTEGRATION-AUDIT.md)的审阅入口，不是重新进行全局审计。原结论只针对 `98eb50db` 与其合成证据。本次 PR 与 [此前 90 提交 CI 对象](CLOUD-DELIVERY.md)各有独立身份，不能彼此代签。

## 同批合成资料怎样走

以下均为受审版 [Linux 原包 16712314196](https://github.com/NorthAdb/AegisPi/actions/runs/49200490543/artifacts/16712314196) 中的真实浏览器视口。业务由生产 HTTP 驱动，再用浏览器核对状态，不是一次全鼠标录屏。时间是隔离夹具时钟；金额是整数微美元。原件的相对路径、摘要和尺寸见[八帧索引](../../evidence/M4/final-index.json)。

| 次序 | 核对 |
|---|---|
| [1 原文](../../evidence/M4/98eb50db4d/integration/reading-1280x800-light.png) | 原句、来源与定位，不让报告覆盖原文 |
| [2 暂停](../../evidence/M4/98eb50db4d/integration/paused-1280x800-light.png) | 已结 60、余 19,940；从可信边界重开 |
| [3 报告](../../evidence/M4/98eb50db4d/integration/report-1280x800-light.png) | 已结 120、余 19,880；公告不等于项目实测 |
| [4 阻断](../../evidence/M4/98eb50db4d/integration/blocked-1280x800-light.png) | 不受支持的新主张不能进正式页 |
| [5 待审](../../evidence/M4/98eb50db4d/integration/pending-1280x800-light.png) | 合法增补保留旧文、脚注及原典标识 |
| [6 冲突](../../evidence/M4/98eb50db4d/integration/conflict-1280x800-light.png) | 手改原页保留，另存冲突副本 |
| [7 变化](../../evidence/M4/98eb50db4d/integration/change-1280x800-light.png) | Cobalt 3.7 从 2 核变 4 核，第 3 次生成待办；上方 3.6 是旧页引文 |
| [8 取消](../../evidence/M4/98eb50db4d/integration/cancelled-1280x800-light.png) | 同一关注停止检查，历史保留且仍受读权约束 |

## 对照和风险

- 同一原审计版的[入口前后对照](https://github.com/NorthAdb/AegisPi/tree/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4/98eb50db4d)、[两端完整原图清单](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4/visual-98eb50db4d.json)及 [M3 对照](https://github.com/NorthAdb/AegisPi/tree/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M3/1c6623cbf7)固定于原历史。原包会到期；归档保留的只是精选 PNG 与全量哈希，不能用于还原每个未持久的文件。
- 原有分层和冻结门禁、SDK、Docker、浏览器与迁移要分别核对。[完整命令](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4/retest-49200490543.json)按实际作业列环境、退出值和负例。部分旧 CDP 字体样本无效，另核过真实可见 CJK 字形。原云 Linux 本地多项受 `listen EPERM` 所限，未绕过锁；不能据远端 CI 把本地受阻改写为通过。
- [额外 Lumen 独立夹具](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M4/total-lumen-98eb50db4d.txt)为经核阅才可手动运行的纯文本；仅模拟业务层，不代替完整宿主。总审已做过，不在本包重跑。
- **回退**：先取消不再需要的关注，暂停或取消研究，核实在途请求、未决账、读权和待办；停机后取同一时点的两个库及独立 Vault 备份。在隔离副本演练迁移、恢复、完整性和成本对账。旧程序只接匹配的旧备份，不直接降库，不假设回滚能撤销外部费用。详见[原部署边界](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/INTEGRATION-AUDIT.md)。
