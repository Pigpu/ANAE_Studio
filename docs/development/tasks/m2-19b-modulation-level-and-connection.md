# M2-19b · LFO 削波与控制输入校验

- **负责人** A。
- **前置** [M2-19 基本流程复验](m2-19-lfo-and-control.md#2026-12-01--tech-leader-复验)。
- **状态** Tech Leader 技术验收通过，待用户确认。

## 执行交接

将首版增益调制改为只衰减。用 `1 - depth × (1 - sine) / 2` 作为倍率，深度 0 时恒为 1，深度 1 时在 0 到 1 之间变化。此规则保留周期和包络归零，峰值不会因调制超过该节点原来的电平。

让 `anae.gain.modulationIn` 的单来源约束在 SDK 提交和工程打开时生效。拒绝直接追加的第二路，保留编辑器拖线替换旧来源时的原子操作。若需要新的公开字段或架构变更，先交回 Tech Leader 评审。

改动范围沿用 M2-19 的相关实现、测试与交付记录。第一版的深度行为变化须写回原任务卡。

## 验收

- 用 4 Hz 样例把基础增益设为 0.75、深度设为 1。导出 1.2 秒 WAV，确认 250 ms 周期，峰值不超过旁路，且无满刻度样本。复验深度 0 与旁路、包络归零和拆线恢复。
- 通过 SDK 直接提交第二个控制来源，确认整批拒绝且修订、图和已提交事件不变。把同一非法图作为工程打开时应报错并保留当前工程。编辑器原子替换、锁定保护和合法工程保存重开正常。

## 2026-12-01 · 实施与验证记录

### 改动

- `packages/renderer-webaudio/src/index.ts`：调制倍率改为 `1 - 深度 × (1 - 正弦) / 2`。深度增益设为深度的一半，调制增益的本征值设为 `1 - 深度 / 2`。深度 0 时恒为 1，深度 1 时在 0 到 1 之间变化，只衰减不放大。
- `packages/soundgraph/src/index.ts`：新增一条校验规则——每个输入端口只能接一个来源，重复时报 `Input <节点>.<端口> already has a source.`。混音器每个输入占用不同端口，因此仍可多路汇合。这条规则同时作用于 SDK 提交和工程打开，两者都经过同一个校验器。
- `tests/anae-editor/lfo.test.ts`：更新调制倍率的断言，新增 2 项——同一端口第二个来源在提交时整批拒绝、含双来源的工程在校验阶段被拒绝。

### 浏览器测量

浏览器为 Chrome for Testing 131.0.6778.85（无头）。样例在 `work/m2-19b/samples/`。[步骤记录](../../../work/m2-19b/browser.json) · [WAV 测量](../../../work/m2-19b/measurements.json)

4 Hz、基础增益 0.75、深度 1，48 kHz、1.2 秒、57,600 帧：

| 工程 | 峰值（PCM 单位） | 峰值电平 | 满刻度样本 | 均方根包络 | 周期 |
| --- | --- | --- | --- | --- | --- |
| 接线，深度 1 | 24,572 | −2.50 dBFS | 0 | 0.0015–0.5297 | 250 ms |
| 旁路 | 24,576 | −2.50 dBFS | 0 | — | — |
| 接线，深度 0 | 24,576 | −2.50 dBFS | 0 | — | 无起伏 |

接线后的峰值比旁路低 4 个量化单位，来自调制在波谷附近对该样本的轻微衰减，因此没有超过旁路电平，也没有样本触及满刻度。深度 0 与旁路的峰值和电平完全一致，起伏消失。

包络与 LFO 同时存在时自动时长仍为 0.600 秒。拆线恢复已在 [M2-19](m2-19-lfo-and-control.md#2026-12-01--实施与验证记录) 记录，本轮倍率改动不影响该行为。

### 单来源约束

| 检查 | 结果 |
| --- | --- |
| SDK 同批提交第二个 LFO 及其连线 | 整批拒绝，报 `Input amp.modulationIn already has a source.`，修订号、节点数和连线数不变 |
| 以工程文件打开含双来源的图 | 提示「无法打开：INVALID_GRAPH · Input amp.modulationIn already has a source.」，当前工程保持打开前的状态 |
| 编辑器拖线替换 | 修订 1 → 2，连线由 LFO 1 换成 LFO 2，仍是一条控制线，一次提交完成 |
| 锁定保护 | 沿用 M2-19 的 `LOCKED_SCOPE`，本轮未改动 |

替换之所以能一次完成，是因为编辑器把「移除旧连线」和「添加新连线」放在同一批操作里提交，Core 先按顺序应用，再对最终图校验一次。

### 检查命令与结果

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
```

187 项 TypeScript 测试通过，其中 2 项为本轮新增。共用测试、契约测试、契约类型检查和两套构建在本批三项完成后统一复跑。

### 样例

- `work/m2-19b/samples/lfo75-depth1.soundgraph`：4 Hz、深度 1、基础增益 0.75。
- `work/m2-19b/samples/lfo75-bypass.soundgraph`：同一工程拆掉控制线，作峰值对照。
- `work/m2-19b/samples/lfo75-depth0.soundgraph`：深度 0，应与旁路一致。
- `work/m2-19b/samples/lfo75-envelope.soundgraph`：带 0.6 秒归零包络，自动导出 0.600 秒。
- `work/m2-19b/samples/two-sources.soundgraph`：两个 LFO 接同一调制输入，打开时应报错。

### 人工验收步骤

1. 运行 `npm run dev:editor`，打开终端提示的地址。
2. 打开 `work/m2-19b/samples/lfo75-depth1.soundgraph`，导出 48 kHz、1.2 秒的 WAV。播放时应听到每秒四次的音量起伏，波峰与拆线时相同，不会变响也不会破音。
3. 打开 `lfo75-bypass.soundgraph` 导出同样时长，两段录音的响度上限听感应一致。
4. 打开 `lfo75-depth0.soundgraph`，起伏消失，与旁路相同。
5. 打开 `lfo75-envelope.soundgraph`，导出对话框显示自动 0.600 秒，短音带起伏并在 0.6 秒结束。
6. 打开 `two-sources.soundgraph`，状态栏应提示 `Input amp.modulationIn already has a source.`，画布保持打开前的工程。
7. 在 `lfo75-depth1` 里再放一个 LFO，把它的输出拖到增益已有的「调制」端口，应直接替换原连线，连线列表里仍只有一条控制线，按一次 Ctrl+Z 可回退。

### 遗留

- 单来源规则对所有输入端口生效，因此过去能保存但无法渲染的「同一端口多条线」工程现在打开时会被拒绝。这是任务卡要求的行为，已在此记录。
- 深度仍是固定正弦，只衰减；需要增益起伏的正负两个方向时，后续任务再定义。
- 工作区仍无 Git 元数据，本轮改动未提交。

## 2026-12-01 · Tech Leader 复验

- Chrome for Testing 131 导出 4 Hz 样例，48 kHz、57,600 帧，峰值 24,572，旁路为 24,576，满刻度样本为 0。相隔 12,000 帧的波形吻合，对应 250 ms。深度 0 的 WAV 与旁路字节一致，带包络样例导出 28,800 帧。
- 公共 SDK 拒绝第二个来源，读回的工程保持原样。同一批操作先移除原连线再添加新来源，提交成功。打开双来源文件会报错，编辑器保留打开前的工程。
