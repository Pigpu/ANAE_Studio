# Studio 前端补齐

与 M3-01 并行，仅改编辑器、对应测试和此记录。复用 LiquidGlassSlider、预览音频和现有 API。验收拖动、暂停、循环、时长、清空显示、脚本应用与撤销。

## 2026-12-13 验收记录

- 播放栏使用已有 LiquidGlassSlider。时长默认 5 秒，可设 0.001 至 60 秒，试听、监测、时间线提示和导出共享设置。时长按已保存工程路径在当前浏览器记忆，未修改工程 v4。超出范围的事件继续保留。
- 点击播放后可暂停、拖动、续播、循环和停止。事件流清空仅过滤当前会话已显示的序列号，下一条事件继续出现。
- 主图脚本来自 API code，Ctrl+Enter 或按钮校验并应用，可选停笔 900 ms 后自动应用。错误保留草稿，过期脚本需要重新载入。Agent 预览和子图编辑期间只读。仅接受已有 code/apply 支持的图级变更，不能任意执行 Python。
- 生产构建、类型检查、757 项前端测试通过。node scripts/verify-studio-controls.mjs http://127.0.0.1:25280/ 验证鼠标拖动、暂停续播、清空事件后继续接收、手动与自动应用、撤销和错误保护。八组真实三入口导出核对通过，证据在 work/studio-controls/three。浏览器测试静音，未作物理声卡听评。

## 监测区调整

将控制条并入底部标签栏，按真实试听位置绘制动态波形。仅改 Studio、监测组件和对应浏览器验证。

脚本应用、重新载入、自动应用悬浮于代码卡片右上角。播放、暂停、停止、循环和进度与底部标签同行。示波器按播放位置绘制最近 32 ms 的真实采样，暂停或停止显示中线。基于 d8cbf8a 单独构建并通过 verify-studio-controls.mjs，M3-01 集成由并行任务验证。

## 进度与脚本工具组

缩短进度条，使用上游 GlassButtonGroup 和局部 Vue 适配，验证工具行为与位置。

已从 https://liquidglass.onemorethink.dev/r/liquid-glass.json 取 GlassButtonGroup 与四个直接或间接依赖，许可见 apps/anae-editor/vendor-liquid-glass/LICENSE。Vue 仅在脚本模式加载 React 适配层。1366 像素视口实测进度轨道 436 像素，工具组 112 像素。独立构建及浏览器操作通过。

脚本使用原版 reveal，播放栏按画布栏宽对齐，脚本模式收起对话框并保留输入。整合版类型、构建和 verify-studio-controls.mjs 通过。
