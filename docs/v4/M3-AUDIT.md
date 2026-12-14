# M3 · 首次失败与复验

首候选 [6d6598a6](https://github.com/NorthAdb/AegisPi/commit/6d6598a6662b9e2081a08b8adc995380f743de1b) 的[原始运行](https://github.com/NorthAdb/AegisPi/actions/runs/49117368650)为 4/6，退回。研究声明曾混淆不同主体、条件及“未证实”，撤权后的旧界面和晚到结算也须核对。修正后加入独立范围反例、撤权检查与有界的最后一次对账。R06 原期望少算合法发布事件，改验完整三事件并检查幂等，未过滤真实事件。

- [第六轮](https://github.com/NorthAdb/AegisPi/actions/runs/49128513549)：Linux Watchdog 两组超限，Windows 候选 R08C 失败。
- [第七轮](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389/attempts/1)及[两项定向复验](https://github.com/NorthAdb/AegisPi/actions/runs/49131303389/attempts/2)：Windows 前置检查仍红。后置检查与应用通过不抵消。
- [第八轮](https://github.com/NorthAdb/AegisPi/actions/runs/49136470293)：Windows 有界系统准备后实测通过；Ubuntu 26.04 的两组 Watchdog 仍超限。只将独立 Linux 时延作业固定至 24.04，保留 30 对及 20 ms 上限。第九轮通过不证明其他环境达标。

[逐项编号、严重性、复现、修复与复验原账](https://github.com/NorthAdb/AegisPi/blob/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/M3-AUDIT.md) · [逐轮原件与 44 张最终样图](https://github.com/NorthAdb/AegisPi/tree/44d4c93fe5f2a47c9d2b322e6f4a5823852e62ed/docs/v4/evidence/M3) · [最终阶段判断](M3-RESULTS.md#m3-release)。本次提交整理不重判既往失败。
