# Core／SDK 交接夹具

这些文件随仓库提供，用于在没有历史 `work/` 的副本里复跑 Core／SDK 交接。全部由本仓库的编辑器或测试生成，不含第三方素材。

| 文件 | 用途 | SHA-256 |
| --- | --- | --- |
| `manual-project.soundgraph` | 两层手动工程（v1） | `84b440d3…` |
| `manual-reference.wav` | 对应 48 kHz／双声道 WAV，12,000 帧 | `3f5aa9dd…` |
| `v4-pilot.soundgraph.json` | v4 隔离试运行：两子图＋顶层内嵌采样 | `f28eff55…` |
| `v4-reference.wav` | 修改 A 后 48 kHz／双声道 WAV，24,000 帧 | `875de0c8…` |
| `multi-project.soundgraph` | 两份自制子图、四实例的 v3 候选 | `0a29878f…` |
| `definition-220.subgraph.json` | 内容寻址 ID 的子图定义，源音高 220 Hz | `9c175e82…` |
| `definition-330.subgraph.json` | 另一内容寻址 ID 的子图定义，源音高 330 Hz | `b062f5d8…` |
| `multi-reference.wav` | 两定义分别调参后的 48 kHz／双声道 WAV，24,000 帧 | `12c38179…` |

## 来源与再生成

- `manual-project.soundgraph` 与 `manual-reference.wav`：M2-31 从空画布手动制作，源工作区 `work/m2-31/`；本夹具是提交版，音频由该工程导出。
- `v4-pilot.soundgraph.json` 与 `v4-reference.wav`：M2-49 隔离页生成；样例包含 `quiet-tone.wav`（本仓库生成的 440 Hz、0.5 秒、峰值约 0.12 的 PCM16 WAV）和两份能量脉冲子图。`quiet-tone.wav` 的 SHA-256 为 `d7e7efca…`。
- `multi-project.soundgraph` 与两个定义：M2-50b 从两份源工程导出定义、在同一目标工程导入并调参后保存；源工程由本仓库的 FM／增益节点生成。
- `multi-reference.wav`：上述多定义工程导出；不含第三方采样。

## 复跑

```powershell
node --test tests/anae-editor/sdk-handoff.test.ts tests/anae-editor/subgraph-author.test.ts tests/anae-editor/formal-project.test.ts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
```

浏览器真实后端：

1. 启动开发服务器 `npm.cmd run dev`。
2. 默认编辑器打开 `manual-project.soundgraph`，导出 48 kHz、双声道 WAV，与 `manual-reference.wav` 比对。
3. 隔离页 `http://127.0.0.1:5173/pilot-v4.html` 打开 `v4-pilot.soundgraph.json`，导出 WAV 与 `v4-reference.wav` 比对。
4. 试用入口打开 `multi-project.soundgraph`，试听并导出，与 `multi-reference.wav` 比对。

测试替身与真实后端的差异：测试替身只替换 Renderer，Core、命令、事件、图校验和 SDK 包装仍是真实实现；真实后端由浏览器 Web Audio 执行并产生 WAV。测试替身产物标记为 `fixture`，不当作音频质量证据。