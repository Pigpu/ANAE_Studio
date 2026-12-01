# M2-08b · 撤销使用默认参数的编辑

- **负责人** A。
- **依赖** [M2-08 撤销与重做](m2-08-undo-and-redo.md) 实现。
- **状态** 技术验证通过，待集中验收。

## 执行交接

打开一个合法的 `.soundgraph` 工程，其中 Mixer 的 `parameters` 为 `{}`，有一路声源接入。界面按默认值显示 2/8。点击「添加输入」变为 3/8，再在画布上按 Ctrl+Z。当前提交被 Core 拒绝，修订和输入数保持原样。差分在还原缺省的 `inputs` 时生成了 0。[历史差分](../../../apps/anae-editor/src/history.ts)

改动范围为 `apps/anae-editor/src/`、相应的 `tests/anae-editor/` 和交付记录。基于已注册的模块定义或编辑器现有的有效参数解析，生成能恢复原有行为的逆操作。这个场景可用显式的默认输入数 2 还原。图的修改仍通过已有 SDK，锁定或版本冲突时保留图与历史。

## 验收

打开默认两路的 Mixer 工程，增加到三路，再撤销到两路、重做到三路。每次合法提交只加一个修订，原有第一路可继续试听。另测显式设置过的输入数、缩路时需要恢复的连线与锁定拒绝。按[共用验收规则](README.md#规划卡与验收)跑回归。

## 2026-11-30 · 实施与验证记录

- **[history.ts](../../../apps/anae-editor/src/history.ts)**：差分接收当前模块定义。目标节点缺少某个参数时，用定义中的默认值还原；缺失 `inputs` 的 Mixer 撤销生成 `inputs: 2`，不再生成 0。
- **[App.vue](../../../apps/anae-editor/src/App.vue)**：提交历史时传入 `modules.value`。
- **[history.test.ts](../../../tests/anae-editor/history.test.ts)**：增加缺省 Mixer 输入数的撤销/重做用例。
- 样例：[default-mixer.soundgraph](../../../work/m2-08b/default-mixer.soundgraph)（Mixer 参数 `{}`，一路接入）· [mixer-three.soundgraph](../../../work/m2-08b/mixer-three.soundgraph)（显式 3 路，第二路在 in3）。

### 浏览器结果

- 打开默认工程显示 2/8、一条输入连线；试听正常。
- 添加到 3/8，修订 1；Ctrl+Z 回 2/8，修订 2；Ctrl+Y 回 3/8，修订 3。原有第一路和输出连线保持。
- 锁定 Mixer 后添加输入被拒绝，修订保持 4、显示 3/8 和 `LOCKED_SCOPE`；解锁后 Ctrl+Z 回到 2/8（修订 6），Ctrl+Y 再回 3/8（修订 7）。
- 打开显式 3 路工程，两路输入；减少到 2 路时移除 in3 连线，修订 1；撤销恢复 3 路和连线，修订 2；重做再移除，修订 3；试听正常。
- 全量 TypeScript 92 项、契约 10 项和两套构建通过。

### 已知问题

- 缺省参数只在目标节点存在时用定义默认值还原；未知参数没有默认值时跳过该项，不能凭空恢复。
- 历史仍只在当前页面会话内。
