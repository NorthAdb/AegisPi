# ADR-0007 · 工具图片在持久化前校验

适用范围为 R-14C。继续使用锁定的 Node 22.23.5、SQLite 3.54.1、Pi Durable 1.6.0。治理库保留版本 18。

在 Windows 文件型轨迹库上，环回模型依次调用合成 MCP 工具及 Code Mode 的 `image()`。单独安装 `createFitImagesExtension` 时，两次结果各保留一张合法图片并产生省略提示。SQL 查询找不到损坏和超限图片，但关闭宿主后的文件字节扫描仍命中两个合成载荷。探针输出为 `persistedRaw: [true, true], leaked: []`。应用层不可仅凭逻辑轨迹查询确认原始载荷没有进入轨迹文件。

宿主在 MCP 只读结果进入工具层前，以及 Code Mode 结果进入 SDK 格式化前，使用 `fitImages` 和同一个纯 TypeScript 处理器验证或省略不合规块。提交前继续安装 `createFitImagesExtension` 作防御复核。工具图片处理器校验 PNG 容器、尺寸、压缩像素流、解码上界与行滤镜，保留合法且在界限内的 PNG。JPEG 和 WebP 无法使用现有纯 TypeScript 校验器核对完整像素流，工具输出将这些格式和超限图片降级成文字说明。用户主动上传附件继续使用原有格式契约。模型侧必须具备已验证的图片计费契约。图片校验和格式化不改变 MCP Pin、读写授权、审批、Code Mode 的只读能力或其 8 KiB 文本输出界限。

`node tests/stage3/run-r14c-tool-images.ts` 在同样的环回路径重跑后，SQL 与文件字节扫描均未发现两个弃用载荷，模型替身独立记录 3 次物理请求。
