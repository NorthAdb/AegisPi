# TB-V3-1 · 非对称边界松绑与 Obsidian 原子写器任务书

> **阶段定位**：AegisPi v3 第 1 阶段（彻底解决 v2“日常改笔记弹窗、换目录重启、写 Markdown 依赖 Docker”三大体验痛点，同时死守 L1 暗处安全底线）。
> **前置依赖**：`TB-V3-0` 全部批次签收通过。
> **批次划分**：共 **2 个批次（`B1.1`、`B1.2`）**。

---

## 批次 B1.1 · `trustProfile: "standard" | "strict"` 与 `vaultRoot` 根级信任热加载

### 目标与范围
1. **引入 `trustProfile` 与 `vaultRoot` 配置（`src/governance/operator-settings.ts`）**：
   - 扩展 `OperatorPreferences`：
     - `trustProfile: "standard" | "strict"`（未配置时：若显式以 stage 回归/旧配置启动保持兼容，控制台日常模式默认 `"standard"`）；
     - `vaultRoot?: string | null`（指向 Obsidian Vault 独立子目录，如 `<YourVault>/AegisWiki`，允许空置直至用户点选）。
   - 放开 `openOperatorSettings.update()` 的 `hotApply` 白名单（当前 L122–147 仅热更新模型字段）：
     - 修改 `vaultRoot`、`workspace` 与 `trustProfile` 时支持**免重启热生效**（`pendingRestart` 不再因此标 `true`），立即同步更新运行期读/写根路径与内存授权策略；
     - 若新 `vaultRoot` 指向受保护数据目录（`dataDir`）、系统根目录或非法 symlink，仍须 fail-closed 拒绝并保留原生效配置。
2. **根级信任与非对称披露策略（`src/governance/policy.ts` + `src/capabilities/workspace/path-jail.ts` + `src/runtime/models.ts` + `src/web/server.ts`）**：
   - 在 `path-jail.ts` 中保持单文件相对路径的严格校验不变（禁 `..`、symlink、junction、hardlink、NTFS ADS、设备名），新增专门的 `isVaultRootRule` / 根级目录授权辅助函数（不放宽单文件路径 `validateAndResolveWorkspacePath` 的防逃逸检查）。
   - 在 `trustProfile === "standard"` 且文件位于已配置 `vaultRoot` 内时：
     - 常规 `raw/`、`wiki/`、`briefings/` 下的非敏感 Markdown 文件允许按目录级（`*` / unversioned）送模披露，**不再因文件改 1 字节导致 SHA-256 失配而阻断弹窗**；
     - 任何带显式 Frontmatter 标记 `sensitivity: local-only` 或 `sensitive: true` 的文件，即使在 `vaultRoot` 内，外发给模型前**仍强制触发人工确认门**；
     - 位于 `vaultRoot` 之外的路径继续走原有显式授权与 Path Jail 拦截。
   - 在 `trustProfile === "strict"` 时：
     - 100% 沿用 v2 逐文件 SHA-256 披露与逐版本记忆送模策略，确保历史 66 套安全/回归测试零改动通过。
3. **Vault 子目录初始化与只读铁律守卫**：
   - 提供 `ensureVaultStructure(vaultRoot)`：安全创建 `raw/`、`wiki/`、`wiki/topics/`、`briefings/`、`_conflicts/` 及初始 `wiki/index.md`、`wiki/log.md`（如不存在），不覆盖已有内容。

### 禁止事项
- 严禁削弱 `validateAndResolveWorkspacePath` 对 `../`、symlink、junction、hardlink（`nlink > 1`）或 NTFS ADS 的拦截。
- 严禁在 `standard` 档关闭 13 类提示词注入扫描、防 SSRF、微美元预算硬顶或 Watchdog。
- 严禁破坏 `strict` 档历史测试行为。

### 验收命令与通过标准
```bash
npm run typecheck
node tests/v3/run-trust-profile-hot-reload.ts
node tests/week2/run-v01-v06-browser.ts   # 或严格档回归验证
```
- `standard` 档配置 `vaultRoot` 后修改 `wiki/topics/demo.md` 内容，无需重启且 0 额外披露弹窗；
- 标记 `sensitivity: local-only` 的文件外发模型仍被拦截；
- `strict` 档逐文件 SHA-256 校验与既有测试 100% 通过。

---

## 批次 B1.2 · 免 Docker 快速原子 Markdown 写器、V03 `_conflicts/` 冲突保护与设置页高级连接器折叠

### 目标与范围
1. **免 Docker 快速原子 Markdown 写器（`src/capabilities/cognitive/vault-writer.ts`）**：
   - 仅限写入当前生效 `vaultRoot` 内部，每次写入强制经过 `validateAndResolveWorkspacePath`（校验每个路径段非 symlink/junction/hardlink/ADS）并验证 realpath 严格归属 `vaultRoot`。
   - **`raw/` 硬只读不变式**：
     - 仅允许以 `createOnly: true`（`flag: "wx"`）追加新归档目录与文件；
     - 任何针对 `raw/` 下已存在文件的覆写/删除请求必须直接 fail-closed 抛出 `RAW_IMMUTABLE_VIOLATION` 并写审计事件。
   - **V03 并发冲突保留（`wiki/` 与 `briefings/`）**：
     - 更新已有文件时要求传入 `expectedBaseSha256`；写入前在宿主侧重新 `open` + `fstat` + 计算当前磁盘文件 SHA-256；
     - 若磁盘实际哈希 !== `expectedBaseSha256`（说明用户在 Obsidian 中并发手改了该页），**严禁覆盖原文件**，必须将拟写入内容原子保存至 `_conflicts/<YYYYMMDD-HHmmss>-<safeSlug>-<shortHash>.md`（头部附冲突元数据与目标原路径），并返回 `{ outcome: "CONFLICT_SAVED", conflictRelPath, diskSha256 }`；
     - 哈希匹配或新建文件时，采用同目录临时文件 `flag: "wx"` + `flush: true` + `renameSync` 原子替换。
   - 写入 `wiki/` 前自动经过 `scanMemoryText`（13 类提示词注入/持久化指令复检），命中高危模式则拒绝直写并记录审计原因。
2. **设置页体验降噪（`web/src/views/SettingsPanel.tsx` 及关联组件）**：
   - 顶部直观展示：**信任档位（`Standard 个人认知工作台` / `Strict 严苛兼容档`）**与 **Obsidian Vault 目录（`vaultRoot`，含目录选择器与即时热生效状态提示）**。
   - 将 **Gmail SMTP 发送、GitHub Write 写入、两阶段无网 Docker 沙箱** 统一收拢到底部默认折叠的 **「高级连接器（Advanced Connectors）」** 抽屉中（功能与 API 100% 保留，仅默认折叠降噪）。
   - 对接后端 `PATCH /api/operator/settings` 热生效返回结果，变更 `vaultRoot` 或 `trustProfile` 不再展示“需要重启服务”警告。

### 新增测试
- `tests/v3/run-trust-profile-and-vault-writer.ts`：
  1. Path Jail 逃逸矩阵（`../`、绝对路径、symlink、hardlink、Windows ADS/保留名）在 Win/Linux 双端 100% 拦截；
  2. `raw/` 已存在文件覆写/删除 100% 拒绝；
  3. 模拟 Obsidian 并发手改同一 `wiki/topics/agent.md` 后执行写入，原文件字节 100% 完整保留且 `_conflicts/` 生成准确冲突副本；
  4. 无 Docker 环境下完成创建/更新 `wiki/` 与 `briefings/` 文件；
  5. `strict` 档下仍走既有严格门禁。

### 验收命令与通过标准
```bash
npm run typecheck
npx --prefix web tsc -p web/tsconfig.json --noEmit
npm run build --prefix web
node tests/v3/run-trust-profile-and-vault-writer.ts
node tests/stage2/run-p0-core.ts
```
- 全部退出码为 `0`；
- Windows 与 Linux CI 均通过 `run-trust-profile-and-vault-writer.ts`。
