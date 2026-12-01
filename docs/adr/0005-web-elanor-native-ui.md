# ADR-0005 · Web 控制台采用 Elanor

状态：接受。适用范围为 R-08B 的独立 `web/` 前端。

AegisPi 采用 Elanor 的公开设计 token、字体、图标和 React 组件，并以 Pi 的 max-roam 界面作为对话与活动呈现参考。控制台继续使用 AegisPi 的 HTTP、SSE 和权威快照。宿主持有认证、预算和两次 CAS 审批提交的全部权限。依赖树不包含 Chord。

本次授权更新 `web/package.json` 和 `web/package-lock.json`，将阶段三门禁中的前端清单和锁文件固定到本 ADR 产生的两个 SHA-256。其他冻结路径继续以原阶段三基线核验。使用锁定的 Node 22.23.5 和 npm 10.9.9 执行 `npm --prefix web install --ignore-scripts --save-exact <显式依赖>`。从锁文件重装时，在 `web/` 运行 `npm ci --ignore-scripts`。

- 新增 `design-tokens@0.1.1`、`elanor-fonts@0.1.0`、`elanor-icons-react@0.1.0`、`elanor-react@0.1.2`（均在 `@earendil-works` 下）及 `@base-ui/react@1.8.0`。
- 升级 `react` 与 `react-dom` 至 `19.3.0`，类型包分别为 `@types/react@19.2.14` 与 `@types/react-dom@19.2.3`。
- Tailwind 保留，用于现有布局与表单的间距、响应式工具类及语义颜色。四个视图共用暖石颜色语义，组件焦点、表单与正文分别选用合适的中英文回退字体。重设样式位于 `reset` 层，Elanor 组件位于 `elanor` 层。

同步主题脚本通过同源静态路由在样式与 React 入口之前执行。字体由 Vite 打包随站点分发。Service Worker 通过现有的静态响应头检查后才缓存主题脚本。根页面和 API 继续使用网络响应，离线进入静态离线页。Markdown 以安全文本和受控 React 元素呈现。

活动时间线使用授权会话快照中的可选时间、工具调用标识和用量计数。工具调用标识用于关联输入与输出，错误步骤只展示状态。撤权时，宿主将这些附加字段与对应消息内容一并移出快照。缓存比例与上下文占用来自已完成响应的计数，成本来自宿主结算账本。

命令面板使用已授权的会话列表与宿主提供的模型选项。思考档位使用现有会话接口，模型命令经设置接口更新新对话的 Router 槽位。宿主需要重启时，面板打开设置以呈现应用配置入口。

工作台使用现有文件授权与作用域规则接口。文件列表按宿主授权呈现。规则撤销与各项设置沿用现有提交路径。

上游展示参考：[Pi max-roam](https://github.com/earendil-works/pi/tree/b05dec16801916dbe5007a90cbb3bd946486a2a7/apps/p3/plugins/max-roam)。
