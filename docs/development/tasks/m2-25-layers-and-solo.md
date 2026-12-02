# M2-25 · 声层分组与单独试听

- **负责人** A。
- **前置** [M2-07](m2-07-node-locking.md)、[M2-20](m2-20-triggers-and-timeline.md)、[M2-21](m2-21-stereo-routing.md)。
- **状态** Tech Leader 复验界面和 WAV 通过，声层锁和独奏生命周期待返修。

## 执行交接

- **交付。** 把节点整理进声层，并单独试听一层或整体混音。明确声层锁与节点锁在卡片上的状态。
- **改动范围。** `apps/anae-editor/src/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 复用 SoundGraph 声层和已有锁标记。评审节点归属及独奏输出边界、跨层线和共用效果如何处理。
- **边界与回归。** 测试跨层连线、共享分路、锁层保护、空层、切换独奏以及保存和重开。

## 验收

制作起音与尾音两层，单独试听后听整体混音。锁定一层后继续编辑另一层，再重开工程核对。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。

## 2026-12-02 · 实施与验证记录

### 变更

- Core 补齐 `layer.add` 和 `layer.lock.set`：字段校验、重复层 ID、未知层、0.1 命令拒绝、锁定层内新增节点和编辑拒绝、同一条命令内的层新增与锁变更按顺序生效。公共契约和 Schema 未改。
- 编辑器新增声层面板：创建声层、选择新节点目标层、独奏、锁定和解锁。新节点和导入素材进入当前目标层，卡片显示所属声层，节点详情可在声层之间移动。
- 已有节点换层使用现有原子操作 `connection.remove`、`node.remove`、`node.add`、`connection.add`、`output.set` 和 `timeline.add`，没有新增公共操作。源层或目标层锁定、节点锁定或连线另一端锁定时拒绝。
- 新增 `layers.ts`：`moveNodeOperations()` 生成换层操作，`soloPreviewGraph()` 生成试听快照。
- 独奏只影响试听：保留所选层和它下游的所有节点，保留共享混音、效果和输出链；删除其他层的上游分支及其连线。空层或没有连接到输出的层返回明确错误。立体声和声像节点原样保留。独奏不改工程、修订、导出和历史。
- `layer.lock.set` 已进入编辑历史；声层新增沿用现有 `layer.add`，因为契约没有 `layer.remove`，新增层不进入撤销。

### 接口影响

- `GraphOperation` 中的 `layer.add` 和 `layer.lock.set` 沿用原有类型，Core 补上实现。
- 没有新增移动节点的公共操作、SDK 方法或 Schema 字段。换层通过现有操作的原子组合完成。
- 独奏预览引擎是编辑器内部快照，不改当前 Core、工程或导出流程。

### 自动检查

```powershell
npm.cmd test
# tests 235, pass 235, fail 0

python -m unittest discover -s tests/contracts -p 'test_*.py'
# Ran 10 tests, OK

.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
# exit 0

npm.cmd run build
npm.cmd run build:editor
# 两套构建通过
```

新增 10 项测试：Core 层新增与锁定（3 项）、独奏图规则（4 项）、换层操作与锁定拒绝（2 项）、层锁历史差分（1 项）。覆盖跨层下游、共享效果、空层、断开输出、立体声、换层后连线和输出、锁定拒绝。

### 编辑器复验

打开 `work/m2-25/layers-base.soundgraph`，用 Chrome 实际操作，结果在 [ui-result.json](../../../work/m2-25/ui-result.json)。

1. 通过声层面板添加「起音」「尾音」「空层」。目标层依次切换，节点通过详情面板从 Main 移入起音或尾音：起音有 440 Hz 源、增益和硬左声像；尾音有 660 Hz 源和增益；共享 Mixer 和输出留在 Main。
2. 整体试听：左右声像和两路混音都出现。锁定起音后，起音节点的增益输入禁用，尾音节点的增益仍可改为 0.3；两次 Ctrl+Z 先撤销尾音编辑，再撤销层锁，起音恢复可编辑。
3. 独奏起音：左声道 445 Hz、−29.9 dBFS，右声道「静音」，主频为「—」。独奏尾音：左右 656 Hz、−29.9 dBFS。
4. 独奏起音时导出，仍是整体立体声 WAV：48 kHz、2 声道、24,000 帧，两个主频 440 和 660 Hz 都在，左声道同时有 440 与 660，右声道只有 660。独奏不改变导出。
5. 空层独奏：提示「无法独奏：该声层没有节点。」，监测保持空闲，工程不变。
6. 保存后刷新重开：声层名称、节点归属和共享 Mixer 保留；独奏状态清空。重新导出与保存前逐字节一致（SHA-256 `0d73508a…`）。

### 实测数据

- 整体 WAV：48 kHz、2 声道、24,000 帧，峰值 0.76239，主频 440 和 660 Hz。
- 起音独奏：左 445 Hz、−29.9 dBFS；右静音。
- 尾音独奏：左右 656 Hz、−29.9 dBFS。
- 保存重开：声层 `Main / 起音 / 尾音 / 空层`，起音节点同属一层，尾音节点同属另一层；独奏全部关闭。
- 数值见 [measurements.json](../../../work/m2-25/measurements.json)，WAV 在 `work/m2-25/downloads/`：`overall-before.wav`、`solo-attack-overall-export.wav`、`overall-reopened.wav`。

### 人工验收

1. 打开 `layers-base.soundgraph`，添加起音和尾音两层，把两组节点移入并保留共享 Mixer。
2. 分别独奏两层，再切回整体试听，确认声像和两层声音。
3. 锁定一层，修改另一层；撤销锁和修改，确认锁定与历史行为。
4. 添加空层并独奏，确认错误提示。
5. 导出整体 WAV，保存重开后再导出，比较字节。
6. 在详情面板测试节点换层，确认连线、输出和锁定规则。

### 已知问题

- 契约没有 `layer.remove`，新增声层不进入撤销；层锁可以撤销。节点换层使用 `node.remove` + `node.add`，含时间线事件的节点换层后事件会重新追加，跨目标的同刻顺序可能变化。
- 声层名称创建后不能重命名，层不能删除或排序；换层入口在节点详情，不在卡片上直接拖动。
- 独奏保留所选层下游的全部节点，包括其他层的共享效果；其他层的上游分支被移除。若某层只有效果节点而没有源，独奏可能无声或报错。
- 锁定层只阻止工程编辑，不妨碍独奏试听。
- 独奏状态不写入工程、历史或修订；关闭页面或重开工程后回到整体试听。

## 2026-12-02 · Tech Leader 复验

用 Chrome 独立重跑添加声层、换层、独奏切换、空层提示、锁层和撤销、保存重开。三次整体导出的 WAV 逐字节一致，均为 48 kHz、双声道、24,000 帧。左声道含 440 Hz 和 660 Hz，右声道只有 660 Hz。独奏期间导出仍为整体混音。[界面记录](../../../work/tech-leader-m2-25/m2-25/ui-result.json) · [WAV 测量](../../../work/tech-leader-m2-25/layer-wav.json)

公共 SDK 的默认宿主可解锁声层，单批操作可修改原来锁定的节点后恢复锁。另在浏览器观察到重复独奏持续新增处于 `running` 的音频上下文。先处理 [M2-25b](m2-25b-layer-lock-authorization.md) 和 [M2-25c](m2-25c-solo-preview-context-lifecycle.md)，再验收本任务。
