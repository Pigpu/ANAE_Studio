# M2-22 · WAV、MP3 导入与采样播放器

- **负责人** A。
- **前置** [M2-21](m2-21-stereo-routing.md)、[M2-16](m2-16-reverb.md)。
- **状态** 同会话导入与导出通过复验，旧工程误绑定素材转入 [M2-22b](m2-22b-sample-binding-isolation.md)。

## 执行交接

- **交付。** 从编辑器导入 WAV 或 MP3，生成 SamplePlayer 节点，并接入现有增益和混响。
- **改动范围。** `apps/anae-editor/src/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 先评审资源 ID、解析能力和文件大小范围，再实现本地导入、解码、播放器注册与试听、导出。
- **边界与回归。** 测试无法解码、资源丢失、空文件、不同采样率或声道和停止重播。用许可可追溯的回归样本。

### 首版方案

导入成功后保存原始文件字节及稳定资源标识，供同一编辑会话使用。SamplePlayer 从宿主提供的资源查找入口读取解码结果，试听和离线导出共用同一份素材。先核对资源映射随工程切换和节点删除的行为。会话间的工程封装由 M2-23 处理。若资源引用需要新增公共字段，先提交最小方案供评审。

分别用可追溯的单声道及立体声样本跑通导入、接线、试听和导出。实际核对声道、时长、音频是否重复、源文件字节是否保持完整。坏文件或缺失素材应有清楚的错误，失败后当前工程仍可编辑。

## 验收

各导入一段 WAV 和 MP3，接入同一个混响节点试听并导出，在工程中保留源素材的原始内容。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-12-01 · 实施与验证记录

### 公共契约

本轮没有改动公共 Schema。素材用节点的数值参数 `sampleId` 引用，宿主在构造渲染器时提供一个「句柄 → 解码结果」的查找函数。原始字节保存在编辑器会话的资源表里，`NodeInstance` 不需要新字段。会话之间的素材封装留给 [M2-23](m2-23-portable-project-assets.md)。

### 改动

- `packages/renderer-webaudio/src/index.ts`：新增 `DecodedSample` 与 `ResolveSample`；注册 `anae.sample-player` 的编译分支，读取 `sampleId` 并查找素材，找不到时报 `Sample <n> is missing from this session.`。播放时把解码后的各声道拷进目标上下文的缓冲区，试听与离线渲染走同一条路径。时长分析取素材自身时长。`analyzeGraphDuration`、`analyzeExportDuration`、`createWebAudioRenderer` 增加可选的素材查找参数，旧的调用方式不变。
- `apps/anae-editor/src/samples.ts`：新增会话内素材表。导入时校验空文件，按 WAV 头部记录的采样率解码（避免多余重采样），保存原始字节、解码后的声道、采样率与时长；任何一步失败都不写入表中。
- `apps/anae-editor/src/engine.ts`：注册 `anae.sample-player@0.1.0`，把素材查找函数传给渲染器与两个时长分析。
- `apps/anae-editor/src/module-palette.ts`、`App.vue`、`style.css`：模块列表「声源」分组加入「采样播放器」；工具栏新增「导入素材」；导入成功后把播放器节点放在视口中心并显示素材名与时长；卡片上显示「原名 · 时长」，本会话缺失时显示「素材 n（本会话缺失）」。
- `tests/anae-editor/sample.test.ts`：4 项测试，覆盖播放与时长、缺失素材、非法句柄、混响尾音。

### 浏览器测量

浏览器为 Chrome for Testing 131.0.6778.85（无头）。样例在 `work/m2-22/media/`，导出与保存的工程在 `work/m2-22/browser/`。[步骤记录](../../../work/m2-22/browser.json) · [测量](../../../work/m2-22/measurements.json)

测试素材用脚本生成，来源与内容可追溯：44.1 kHz 单声道 440 Hz 正弦 0.30 秒、44.1 kHz 立体声（左 440 Hz、右 660 Hz）0.40 秒，另用编辑器的编码器把单声道样本转成 MP3（5,850 字节）。

| 操作 | 结果 |
| --- | --- |
| 导入单声道 WAV | 「已导入 mono-440.wav：0.30 秒、44.1 kHz、1 声道。」，修订 1 |
| 导入 MP3 | 「已导入 mono-440.mp3：0.30 秒、48 kHz、1 声道。」 |
| 导入立体声 WAV | 「已导入 stereo-440-660.wav：0.40 秒、44.1 kHz、2 声道。」 |
| 立体声素材接混响后导出 | 自动 1.400 秒（样本 0.4 秒加 1.0 秒尾音），48 kHz、2 声道、67,200 帧；左峰值 0.2731、右峰值 0.3306；声音持续到 0.788 秒 |
| 试听 | 「正在试听当前工程。」→「试听已停止。」→ 重播后「试听已结束。」 |

左、右峰值不同，因为立体声素材两个声道分别是 440 Hz 与 660 Hz，两者在混响后的电平不同。导出文件是 2 声道，说明素材的声道布局保留到了输出。

### 失败处理

| 场景 | 结果 |
| --- | --- |
| 空文件 | 「无法导入素材：文件是空的，没有可导入的声音。」，修订号与节点数不变 |
| 非音频文件 | 「无法导入素材：broken.wav 不是可解码的 WAV 或 MP3。」，修订号与节点数不变 |
| 工程引用本会话没有的素材 | 打开成功，导出对话框显示 `Sample 99 is missing from this session.`，试听提示同样的原因 |
| 句柄为 0 或非整数 | 渲染器拒绝，返回 `INVALID_GRAPH` |
| 句柄超出参数范围 | Core 在提交时拒绝 |

素材查找在工程切换之间保留，删除节点不会删除素材。导入失败时不会留下半成品节点。

### 检查命令与结果

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
```

204 项 TypeScript 测试通过，其中 4 项为本轮新增。共用测试、契约测试、契约类型检查和两套构建在本批三项完成后统一复跑。

### 样例

- `work/m2-22/media/mono-440.wav`、`mono-440.mp3`、`stereo-440-660.wav`：本轮生成的测试素材。
- `work/m2-22/media/empty.wav`、`broken.wav`：失败用例。
- `work/m2-22/missing-sample.soundgraph`：引用本会话没有的素材。
- `work/m2-22/browser/m2-22-stereo-reverb-48k.wav`：立体声素材经混响导出的结果。

### 人工验收步骤

1. 运行 `npm run dev:editor`，打开终端提示的地址。
2. 点工具栏「导入素材」，选 `work/m2-22/media/mono-440.wav`。画布中央应出现一张「采样播放器」卡片，显示「mono-440.wav · 0.30 秒」，状态栏写明 0.30 秒、44.1 kHz、1 声道。
3. 把它的输出拖到右侧「输出」卡，点「试听」，应听到一声 0.3 秒的 440 Hz 短音。
4. 再点「导入素材」，选 `stereo-440-660.wav`，接到混响再接输出。导出对话框应显示自动 1.400 秒，导出后左右声道音高不同（左 440 Hz、右 660 Hz），尾音约到 1.4 秒。
5. 再导入 `mono-440.mp3`，试听应与 WAV 版本相近。
6. 导入 `empty.wav`，应提示文件为空，工程不变。
7. 导入 `broken.wav`，应提示不是可解码的音频，工程不变。
8. 打开 `work/m2-22/missing-sample.soundgraph`，导出对话框应提示 `Sample 99 is missing from this session.`，试听也给出同样的原因。

### 遗留

- 素材只存在于当前编辑会话。保存工程不会带上音频，重开后引用的素材缺失，这是 M2-23 的范围。
- MP3 由浏览器解码，采样率取解码上下文的结果（本机为 48 kHz），与源文件的 44.1 kHz 不同；WAV 按文件头保持原采样率。
- 采样播放器没有起点、循环或变速参数，总是从头播放一次。
- 工作区仍无 Git 元数据，本轮改动未提交。

## 2026-12-01 · Tech Leader 复验

- 浏览器重新导入单声道 WAV、单声道 MP3 和立体声 WAV。空文件和坏文件导入失败后，工程图和修订完全一致。立体声样例接 1 秒混响后导出 48 kHz、67,200 帧，两声道都有信号。试听、停止、重播至结束的状态均通过。
- 首次导入的单声道素材导出为 14,400 帧。刷新后旧工程起初提示缺失素材 1。把立体声素材作为本会话第一段音频导入后，旧节点没有重新接线就改为输出新素材，导出变成 19,200 帧立体声。两次导入都分配了句柄 1，见 [M2-22b](m2-22b-sample-binding-isolation.md)。
