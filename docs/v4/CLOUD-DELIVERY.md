# 云端交付记录 · M3 → M4 → 总审

**当前：M3 存储与迁移初测完成，运行时、证据、UI 与双端验证进行中；尚未放行。** 这是开发分支的续跑入口，不是签收、合并或发布记录。工作分支 `codex/v4-m3-m4`；只向 `codex/v4` 发一个草稿 PR。禁止向默认分支 `v3` 或基础分支提交。保留全部候选及失败记录；只追加普通修复提交。

## 起点与复现

- 2026-12-13 UTC。新建独立 Linux 云端检出，`git clone --branch codex/v4 --single-branch --no-tags`。签收基线 `fe8f8232d09785f55d68a9df51518ed5129d9c50`，产品 `1527c37b5648b1d4595d96182fc11363ab2a5f6b`。远端同名开发分支此前不存在。
- `git status -sb` 初始干净；`git rev-parse --is-shallow-repository` = false；`git fetch origin codex/v4`、`git merge-base --is-ancestor fe8f823 FETCH_HEAD`、`git switch -c codex/v4-m3-m4 FETCH_HEAD`、`git merge-base --is-ancestor fe8f823 HEAD` 均退出 0。`git log --oneline fe8f823..FETCH_HEAD` 为空，HEAD 为签收 SHA。
- Node 22.23.5、npm 10.9.9、SQLite 3.54.1。基线 `npm ci --no-fund --no-audit`、`npm ci --prefix web --no-fund --no-audit`、`npm run build --prefix web` 退出 0，保留 Vite 大块警告。未改锁定依赖。
- 基线截图初试：`AEGIS_VISUAL_REVIEW=1 AEGISPI_BROWSER_EXE=/usr/bin/chromium node tests/v4/capture-g05-evidence.ts --out /tmp/aegis-m3-fe8f823/before --label before --strict` 退出 1，Linux 云容器拒绝抽象地址监听，宿主锁初始化报 EPERM，截图 NOT_RUN。不降级锁语义；在托管 CI 同版基线及候选复验。
- 续跑先 `git status -sb`、`git rev-parse HEAD`、`git log --reverse --oneline fe8f823..HEAD`、`git diff --stat fe8f823..HEAD`，对照已有草稿和以下阶段记录。重复执行不得覆盖人工改动、旧证据或再建分支。

## 阶段与下一步

1. [M3 结果与对账](M3-RESULTS.md)：[合成输入与固定预期](../../evals/v4-m3/acceptance-contract.json)先行。下一步：真实物理预算归属、C1/C3 证据、Pi 适配器、只读同源工作流、双端和浏览器。能力有限时明确 NOT_RUN，不把替身、旧成绩或预期算成实测。
2. 在完整首个 M3 候选 SHA 上固定首测和 CI，独立按原契约复核 R01–R06 及 G01–G06。逐项记录复现、影响、修复与复测。所有关键行为有实证后才记录技术放行。
3. M4 暂未开始：先登记 H01–H05 独立预期，再实现显式关注、来源演进、复查、隔离恢复与价值记录，按同样方法审计。
4. M0–M4 总审、干净检出双端复跑、贯穿演示、回退与合并建议均 NOT_RUN。候选保留草稿，不代替项目负责人正式签收。真实模型、真实服务、自然任务收益与真人观感均 NOT_RUN。

**回退原则。** 保留权威治理记录、限制、撤权、原典及配对库，先关闭新入口。不得将升级库交给不识别新限制的旧进程或直接降版本。历史复现实验使用隔离合成副本。

## 远端续跑点 · [Draft PR #3](https://github.com/NorthAdb/AegisPi/pull/3)

- `e59df086fc55bb8245534d21f7b88b6c27e06ed7`：生产实现前登记 R01–R06 的 32 组必测输入和对账约定。基线已核实，GitHub 与云端树相同。
- `37000e3157a253807488f22093f6a96c979ff12e`：只更新非冻结当前目标版本及匹配输出。首轮 v22 实际值与预期 v23 不符，见阶段记录。
- `7e2ff12360f9fa5cc0abbfd68227a6883ecf9e68`：v23 任务、步骤与快照，宿主 reserveBudget 同事务关联。存储回归通过但未替代整机验证。这一组提交只供恢复，非首轮可交付候选。
