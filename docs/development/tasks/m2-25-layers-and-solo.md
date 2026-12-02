# M2-25 · 声层分组与单独试听

- **负责人** A。
- **前置** [M2-07](m2-07-node-locking.md)、[M2-20](m2-20-triggers-and-timeline.md)、[M2-21](m2-21-stereo-routing.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 把节点整理进声层，并单独试听一层或整体混音。明确声层锁与节点锁在卡片上的状态。
- **改动范围。** `apps/anae-editor/src/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 复用 SoundGraph 声层和已有锁标记。评审节点归属及独奏输出边界、跨层线和共用效果如何处理。
- **边界与回归。** 测试跨层连线、共享分路、锁层保护、空层、切换独奏以及保存和重开。

## 验收

制作起音与尾音两层，单独试听后听整体混音。锁定一层后继续编辑另一层，再重开工程核对。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
