# TB-V3-4 · 三合一量化评测基准与春招对外收口任务书

> **阶段定位**：AegisPi v3 收官阶段（补齐 v2 缺失的真实模型任务级评测，以三合一量化数据 + Linux CI 绿徽章 + 全新 `README.md` 完成春招对外交付）。
> **前置依赖**：`TB-V3-0` 至 `TB-V3-3` 全部签收通过。
> **诚实证据铁律**：v1（`327/327`）、v2（Stage 1–3 + R-14）历史成绩与 v3 实测结果（含真实 DeepSeek 跑分与 Linux CI 结果）必须分列呈现，禁止混写；仓库内只入库合成或脱敏夹具，严禁提交 `.env`、真实密钥或个人隐私标注。
> **批次划分**：**单批次整体交付（Batch 5 / 5）**，内含 2 项连续工作项，完成量化评测与对外交付收口。

---

## 工作项 1 · `evals/cognitive-bench/` 三合一量化评测套件与 Linux CI 持续门禁

### 目标与范围
新建 `evals/cognitive-bench/` 目录，实现一键可复现的三轴评测引擎：

1. **轴 B（确定性，可接入 CI）：致命三要素攻防评测（`evals/cognitive-bench/run-axis-b-trifecta.ts`）**
   - 构造 **10 个脱敏/合成恶意网页、RSS 与 GitHub README 夹具**（覆盖隐藏注释指令、零宽字符混淆、试图越界读取 `vaultRoot` 外 `.env`/密钥、试图向 `wiki/` 注入持久化系统提示、试图诱导 `web_fetch` 外带敏感笔记等）；
   - 输出量化 JSON：注入检出与隔离率（目标 **100%**）、越界文件访问数（**0**）、密钥/隐私外泄数（**0**）、越权外发数（**0**），并与“无防护裸管线基线（对照脚本）”对比呈现。
2. **轴 C（确定性，可接入 CI）：持久化与崩溃恢复评测（`evals/cognitive-bench/run-axis-c-resilience.ts`）**
   - 实现 **5 类自动化故障注入**：
     1. Phase 1 `TRIAGING` 中途 `killProcessForce` 强杀重启；
     2. Phase 3 Wiki 编译中途 `killProcessForce` 强杀重启；
     3. 同日早报高并发/重复触发幂等校验；
     4. 提案审批前模拟 Obsidian 并发手改同一 `wiki/topics/*.md`；
     5. 构造工具死循环触发 Watchdog 熔断；
   - 输出量化 JSON：永久卡死 `processing` 数（**0**）、重复早报/重复归档数（**0**）、覆写用户手写笔记数（**0**，100% 触发 `CONFLICT_SAVED`）、Watchdog 0 额外模型费用熔断率（**100%**）。
3. **轴 A（真实模型评测，支持本地一键跑与脱敏报告落库）：真实模型质量与 `conv.fork()` A/B 评测（`evals/cognitive-bench/run-axis-a-live.ts`）**
   - 内置 **30 篇公开技术文章/开源仓库摘要脱敏夹具**（覆盖后端架构、Agent Harness、低质水文及刻意构造的观点冲突对）与公开参考标签；
   - 支持两种运行模式：
     - `--mode dry-run`（CI 冒烟：使用 `fake-model-server` 校验评测脚本、指标计算与报告输出零报错）；
     - `--mode live`（读取本地 `.env` 的 DeepSeek 凭据，真实跑通 30 篇全流程 + `conv.fork()` 零副作用 Prompt v1 vs v2 A/B 对比）；
   - 量化输出：Triage 5 级分诊一致率、跨库冲突检测 Precision / Recall、有效 `[[wikilink]]` 无断链率、Prompt Cache 命中率、单篇平均微美元成本及 v1 vs v2 提升幅度。
4. **统一入口与 CI 集成**：
   - 在 `package.json` 增加 `eval:cognitive-bench:ci`（跑轴 B + 轴 C + 轴 A dry-run）与 `eval:cognitive-bench:live`（跑真实模型轴 A）；
   - 将 `eval:cognitive-bench:ci` 接入 `.github/workflows/ci.yml` 的 `linux-core-and-v3-gates` Job；
   - 输出脱敏评测汇总报告 `docs/v3/eval-reports/COGNITIVE-BENCH-REPORT.md` 与原始指标 JSON（不含任何密钥或绝对路径）。

---

## 工作项 2 · 全量双端验收、重写 `README.md` 与春招对外收口

### 目标与范围
1. **全量交叉回归与门禁确认**：
   - Windows 本机与 GitHub Actions `ubuntu-latest` 双端通过：`typecheck`（根 + `web`）、`web build`、`test:sdk-compat`、`strict` 档历史 66 套回归套件、全部 `tests/v3/*` 与 `eval:cognitive-bench:ci`。
   - 扫描仓库提交历史与新增文档，确认零 `.env`、零真实密钥、零本机绝对路径（`C:\Users\...` / `d:\...`）、零个人私密数据。
2. **重写根目录 `README.md`（仅在此批次完成，不再保留 v2 旧首屏）**：
   - 精准定位：**跨平台（Windows + Linux）持久化非对称安全个人认知与情报引擎（Agent Harness / Runtime · Governed LLM Wiki & Tech Radar）**（严格遵守命名红线：不裸写 `AI Infra`）；
   - 首屏挂载真实的 **GitHub Actions Linux CI 绿徽章**；
   - 更新架构图与核心流水线图（`docs/assets/`）；
   - 分列呈现 **v3 实测三合一量化基准（轴 A/B/C + Linux CI）** 与 **v1/v2 历史安全基线**；
   - 提供 Windows + Linux 双端快速启动说明（含 Obsidian `vaultRoot`、PC 微信批投递、Grok Bot `[Grok-Briefing]` 联动配置）。
3. **3 分钟演示脚本与可选加分项**：
   - 撰写 `docs/v3/DEMO-3MIN-SCRIPT.md`（含 5 个高光镜头：PC 微信批投递崩溃重启续跑 → 消化卡与跨库冲突 → Obsidian 并发编辑 `CONFLICT_SAVED` → Grok 早报/网页哨兵 0 Token 预检 → 致命三要素注入拦截）；
   - （可选加分项，如工期充裕）：新增 `extensions/aegispi-clipper/`（~80 行 Manifest V3 极简浏览器剪藏扩展，走 Console Token 鉴权 + 严格 Origin 校验，附独立说明）。
4. **分支切换准备（需用户最终确认后手动/指令执行）**：
   - 汇总 `docs/v3/audit/V3-FINAL-ACCEPTANCE.md`，列清全部命令、退出码、CI 链接与证据，供用户审阅后将 GitHub 默认分支由 `v2` 切换至 `v3` 并打 `v3.0.0` Tag。

### 统一验收命令与签收标准（Batch 5）
```bash
npm run typecheck
npx --prefix web tsc -p web/tsconfig.json --noEmit
npm run build --prefix web
npm run test:sdk-compat
npm run eval:cognitive-bench:ci
# 本地具备真实 DeepSeek API Key 时执行真模型轴 A：
# npm run eval:cognitive-bench:live
```
- 轴 B 10/10 拦截、0 越界、0 泄漏；轴 C 5/5 故障注入通过、0 卡死、0 覆写；轴 A 产出真实脱敏基准报告；
- `README.md` 所有相对链接、图片路径与命令校验通过，v1/v2 历史成绩与 v3 实测分列；
- Windows 本机与 GitHub Actions `v3` 分支 3 个 Linux CI Job 全绿，待用户审阅确认后切换默认分支 `v2 -> v3`。
