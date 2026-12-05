# M2-10 · 音频导出格式与音质

- **负责人** A。**依赖** [M2-09 导出菜单与 SoundGraph 工程文件](m2-09-export-menu-and-soundgraph-file.md) 验收。
- **交付** 「导出音频文件」中可以选择 WAV 或 MP3，并调整该格式支持的音质参数。
- **状态** 格式与音质通过技术复验。自定义时长进入 [M2-32](m2-32-audio-export-duration.md)。

## 目标与验收

音频导出使用当前已保存的工程修订。现有 WAV 路径支持 44.1 kHz 和 48 kHz 的 16 位单声道 PCM，先把实际支持的采样率呈现在界面上。MP3 提供编码器实际支持的码率档位。选择一个设置后，导出文件的实际采样率或码率应与选择一致。

验证同一个短音导出的 WAV 和 MP3 都能解码、播放，文件格式及扩展名匹配。分别切换两档质量并检查实际编码参数。失败时显示原因，当前工程和试听不受影响。开工前确定编码位置及可复用的现有渲染路径。涉及公共产物类型变化时按契约规则评审。[公共契约](../../contracts/README.md)

## 执行交接

- **改动范围。** `apps/anae-editor/src/`、现有 PCM/WAV 编码及渲染入口、对应测试。确认依赖的支持档位、维护与许可后，可更新 `package.json` 和 `package-lock.json`。涉及公共产物类型时由双方评审。
- **实现顺序。** 先用当前离线渲染验证 WAV 采样率选项，再用同一 PCM 数据接入已确认的 MP3 编码器。界面按实际能力显示质量、格式、文件名和导出结果。
- **回归。** 核对采样率、码率、MIME、时长和实际可解码性，覆盖编码失败、导出过程中修改工程以及快速重复请求。按[共用验收规则](README.md#规划卡与验收)复跑现有测试。后续顺序见[任务索引](history.md#基础节点和工程编辑)。

本批先复用现有 SDK 的离线 WAV 路径，在编辑器本地的导出层将对应 PCM 编成 MP3。保持公共渲染契约和 WAV 产物接口。选用编码器前记录来源、固定版本、浏览器兼容、实际码率和许可证。如无法确认再分发条件或需要公共接口变更，将候选方案和阻塞原因交回 Tech Leader。

## 2026-11-30 · 实施与验证记录

- **[audio-export.ts](../../../apps/anae-editor/src/audio-export.ts)**：从 SDK 导出的 WAV 读取 16 位单声道 PCM，调用 `@audio/encode-mp3` 2.0.1 编码 MP3；写出 `head()` 补丁后返回 `audio/mpeg` Blob。WAV 直接使用 SDK 产物。
- **[App.vue](../../../apps/anae-editor/src/App.vue)**：导出菜单打开音频对话框，WAV 选择 44.1/48 kHz，MP3 选择 128/192 kbps；导出前固定当前工程快照，WAV 和 MP3 共用同一渲染结果。导出期间按钮禁用并显示状态。
- **[package.json](../../../package.json) / [package-lock.json](../../../package-lock.json)**：精确锁定 `@audio/encode-mp3@2.0.1`。
- **[第三方记录](../../third-party/audio-encode-mp3.md)**：MIT、WASM libmp3lame、来源、版本、浏览器兼容和许可证原文。
- **测试**：[audio-export.test.ts](../../../tests/anae-editor/audio-export.test.ts) 覆盖 WAV PCM 解码、非法 WAV 和 MP3 输出；全量 TypeScript 91 项、契约 10 项、契约类型检查、编辑器 27 个模块和 Engine Lab 28 个模块构建通过。

### 浏览器结果

- 同一段 0.5 秒正弦波经增益输出。WAV 44.1 kHz 文件头为 RIFF/WAVE、单声道、16 位，数据 44,100 字节（22,050 帧）。WAV 48 kHz 数据为 48,000 字节（24,000 帧）。
- MP3 128 kbps 首帧为 MPEG1 Layer III、48 kHz、128 kbps，文件 8,832 字节；MP3 192 kbps 首帧为 192 kbps，文件 13,248 字节。
- 两个 MP3 和 WAV 44.1 kHz 都在 Chrome `AudioContext.decodeAudioData` 中解码为 0.5 秒单声道并启动播放。
- 在点击导出后立刻把增益从 0.3 改成 0.9，当前修订到 5；下载文件仍为 `anae-revision-4.wav`，采样率 48 kHz，对应发起请求时的修订 4。
- 同一工程最终流程：添加三角波振荡器和增益、接线、调参到修订 5，撤销到 6、重做到 7；保存 `project.soundgraph`，刷新后重开修订 7、两条连线和增益 0.3；试听正常；导出 WAV 44.1 kHz（22,050 帧）和 MP3 128 kbps（48 kHz，8,832 字节），两者解码为 0.5 秒。样例在 [final-downloads](../../../work/m2-10/final-downloads/)。

### 已知问题

- 导出时长固定为 0.5 秒，沿用当前编辑器的试听长度。时长选择见 [M2-32](m2-32-audio-export-duration.md)。
- MP3 使用 CBR，不写入标题、作者等 ID3 元数据；编码是同步 WASM 调用，长音频会占用主线程。
- 导出期间没有取消按钮；失败会保留当前工程并显示原因。
- 依赖会增大编辑器包体积（构建后 JS 约 307 kB，gzip 约 134 kB）。

## 2026-11-30 · Tech Leader 集中验收

独立复跑 91 项 TypeScript 测试、10 项 Python 契约测试、契约类型检查及两套构建，均通过。浏览器里对重新打开的修订 3 执行 WAV 48 kHz 和 MP3 192 kbps 导出，两个操作均报告成功。另独立检查 Programmer 交付的 WAV 文件，确认两种采样率都为 0.5 秒。MP3 样例的首帧确认两种码率分别为 128 和 192 kbps。

集中验收时确认对话框没有时长输入。编辑器在渲染请求中指定固定的 0.5 秒，渲染器支持 0.08 至 2 秒。将用户反馈记在 [M2-32](m2-32-audio-export-duration.md)。当前目录无 Git 元数据，按共享工作区复验。
