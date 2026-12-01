# M2-04b · 删除节点时保护锁定连线

- **负责人** A。**依赖** [M2-04 多路渲染与混音](m2-04-multi-voice-mixing.md)。
- **状态** 技术验收通过，编辑器听感待用户确认。节点锁定按钮进入 [M2-07 节点锁定与解锁](m2-07-node-locking.md)。

## 执行交接

### 复现与预期

用现有 SDK 读取一份简图，未锁定层的振荡器连到锁定层的增益。提交 `connection.remove` 拆这条线会返回 `LOCKED_SCOPE`。提交 `node.remove` 删除振荡器时，当前实现会成功，并把同一条线一起删除。锁定层的节点还在，但它的输入丢了。渲染器可能因此拒绝播放。上下游角色交换时，同样要保护锁定端点。[Core 实现](../../../packages/anae-core/src/index.ts) · [图验证与范围锁定](../../contracts/README.md#图验证与并发)

### 范围与实现

允许修改 `packages/anae-core/src/index.ts` 和 `packages/anae-core/src/index.test.mts`，并在本卡、`docs/PROGRESS.md` 和 `docs/STATUS.md` 回填。删除前检查将被自动移除的所有连线。复用 `connection.remove` 的端点锁定语义，任意一端属于锁定层就返回 `LOCKED_SCOPE`。批次被拒绝时，节点、连线、输出、修订号和最近的提交事件都应保持原值。无锁删除继续按 M2-04 清理连线及输出。复用 `GraphOperation` 和现有错误码，沿用公共契约 0.1.0。

### 验证

- 增加两种连接方向的回归用例，验证删除未锁定节点会因为另一端锁定被拒绝。加入一个前置合法操作，验证失败时整批回滚。保留正常删除、删除输出节点和混音试听回归。
- 从仓库根目录运行 `node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts`，再运行 `npm run build:editor` 和 `python -m unittest discover -s tests/contracts -p 'test_*.py'`。
- 在编辑器里把两台振荡器各经一个增益接到 Mixer，试听，拆掉 880 Hz 的输入，再删除该振荡器。确认 440 Hz 可继续试听；核对两路和单路导出的频率成分。锁定场景由 Core 用例验证。记录实际结果，交付用户验收。

## 2026-11-30 · 实施与验证记录

### 改动文件

- [Core 实现](../../../packages/anae-core/src/index.ts)：`node.remove` 在修改图之前遍历所有与被删节点相连的线。任一端所在层锁定，整批返回 `LOCKED_SCOPE`，消息沿用 `A connection endpoint is locked.`。检查通过后才删除节点、删除这些线和清空指向它的 `output`。
- [Core 测试](../../../packages/anae-core/src/index.test.mts)：新增 3 项。两项分别覆盖被删节点是连线起点和终点；一项先提交合法改参，再在同一批里删除失败，核对图、修订号和最近提交事件都没有变化。
- 公共契约保持 0.1.0，没有改 Schema、类型或 SDK 签名。

### 实际测试

- `node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts`：53 项通过。
- `npm run build:editor`：通过，20 个模块。
- `npm run build`：实验页构建通过，28 个模块。
- `python -m unittest discover -s tests/contracts -p 'test_*.py'`：8 项通过。
- 合计 61 项测试通过，其中 TypeScript 53 项、Python 契约 8 项。

### 浏览器与音频复验

- 无头 Chrome 经 SDK 保存 revision 1 的两路混音并导出 WAV；拆掉 Mixer in2 的连线得到 revision 2 的单路 WAV。两份文件都是 48 kHz、单声道、24,000 帧，峰值分别为 28839 和 16384；混音的 440 Hz 与 880 Hz 成分都约 16384，单路的 440 Hz 约 16384、880 Hz 约 0.11。
- 编辑器 DOM 操作：两路接线后修订 9；拆「增益 2 → 混音器 1」后修订 13；删除振荡器 2 后修订 14，卡片和两条相关连线消失；试听显示“正在试听当前工程”，随后“试听已结束”。页面没有脚本错误。
- 锁定场景由 Core 测试覆盖：两种连接方向都返回 `LOCKED_SCOPE`，原图、修订号和最近提交事件保持不变。

### 用户验收

1. 刷新 http://127.0.0.1:5176/ 。旧开发服务已重启。
2. 按 M2-04 的「编辑器验收」放置两台振荡器和两个增益，接到 Mixer in1/in2，试听并导出两路 WAV。
3. 拆掉 880 Hz 那一路的连线，再删除振荡器 2，确认 440 Hz 仍能试听，导出单路 WAV 对照。
4. 锁定场景没有界面入口，可用上面的 Core 测试命令复现。

### 已知问题

- 锁定检查只覆盖 `node.remove` 自动带走的连线；显式 `connection.remove` 原本就有同样的端点检查。
- 当前界面没有锁定声层的开关，锁定场景只能经 Core 测试验证。
- 当前目录没有 Git 元数据；M2-05 等本次验收通过后再开工。

## 2026-11-30 · Tech Leader 验收

复跑 53 项 TypeScript 测试、8 项 Python 契约测试、契约类型检查和两套构建，均通过。用公共 SDK 对调锁定连线的两端，分别在一个批次中提交合法改参和删除。两次都返回 `LOCKED_SCOPE`，原图、修订号和最近提交事件完整保留。复算交付的混音与单路 WAV，峰值分别为 28839 和 16384，断开后 880 Hz 分量从约 16384 降到 0.11。

技术验收通过。编辑器中的混音和拆线听感按「用户验收」复听。现有工程的锁定字段属于声层，编辑器没有节点锁定入口。独立锁定一张节点卡的需求见 [M2-07](m2-07-node-locking.md)。
