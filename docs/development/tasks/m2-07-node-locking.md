# M2-07 · 节点锁定与解锁

- **负责人** A。**依赖** [M2-06b 画布空白区域可放置节点](m2-06b-place-nodes-across-viewport.md) 验收。
- **交付** 节点卡片有清楚的锁定与解锁操作。用户能只锁一个节点，继续编辑工程中的其他节点。
- **状态** 已实现并通过自动与浏览器技术验证，待用户验收。

## 目标与验收

锁定节点后，节点保持发声，参数、删除和涉及它的连线受到保护。尝试从卡片或 SDK 修改时，返回同一种锁定结果。分别验证锁定振荡器与锁定增益时，其他节点的合法改参仍可提交。用户明确解锁后，可以恢复编辑该节点。

## 执行交接

### 当前实现与拟议行为

当前公共契约只有声层锁，编辑器里的节点共享 `main` 层。Core 已拦截对锁定层节点的参数、包络、删除、连线和输出修改。SDK 的普通 `apply` 直接调用 Core，目前没有单节点锁或受信宿主的单节点锁操作。复用现有 `graph.apply`、修订校验、原子提交、`LOCKED_SCOPE` 和图提交事件。[Core](../../../packages/anae-core/src/index.ts) · [SDK](../../../packages/sdk/src/index.ts) · [公共契约](../../contracts/README.md#图验证与并发)

- 节点卡片有可辨认、可用键盘操作的锁定按钮。锁随 SoundGraph 保存。锁住的是这张卡的声音设置、接线和删除操作。依然可以拖动卡片整理位置、试听和导出声音。涉及锁定节点的连线受保护，包括删除相邻节点带来的自动拆线，以及更换或清除当前输出。其余节点的合法编辑照常提交。
- 单节点锁与声层锁叠加，只要任一层锁生效，Core 就返回 `LOCKED_SCOPE`。解开单节点锁后，如果声层仍锁着，卡片继续显示受声层保护。画布上的输出卡片映射到图的输出引用。
- 建议用 `NodeInstance.locked?: boolean` 保存状态，缺省视为未锁定。用单独提交的 `node.lock.set` 切换状态。权限由宿主组装 SDK 时绑定，默认禁用，编辑器的人机入口显式获得权限。以后 Agent 可读锁状态并编辑允许的部分，不能通过填写命令字段、自行调用解锁操作或夹带锁状态的新节点取得权限。Editor 和普通 SDK 客户端访问同一 Core 图状态。

### 接口影响与审批

0.1.0 的 Schema 是封闭对象，旧接入端会拒绝带锁字段的图和新操作。建议另开带版本的图、图命令和提交事件契约（拟用 0.2.0）。保留 0.1.0 Schema、示例和运行回归，升级路径显式迁移旧图并保留原修订、节点、参数、连线、时间线和输出。旧图中缺省的节点锁视为未锁定，已有声层锁继续有效。新图的写入路径拒绝旧版本命令。插件清单和 Plugin API 独立维持 0.1.0。

用户确认交互和保存行为，两位维护者评审版本与调用端影响，再将共同决定写入 ADR。公共 Schema、类型、示例、契约测试和文档在同一改动中同步。[版本与本地验收规则](../../contracts/README.md#兼容性与本地验收)

### 路径与实现顺序

确认后允许修改 `docs/contracts/`、对应 `docs/adr/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`apps/anae-editor/src/`，以及关联的 `tests/contracts/`、`tests/anae-editor/`、`tests/engine-lab/` 和包内测试。回填本卡及 `docs/PROGRESS.md`、任务索引和实际变化的 `docs/STATUS.md`。沿用当前共享工作区的 M2-06b 实现作为基线。当前目录无 Git 元数据，没有可核对的提交号。复用现有渲染链路，保留 Engine Lab 兼容回归。

1. 定稿并测试版本化契约。新增锁定状态、操作、示例与旧图迁移用例。图验证拒绝非布尔状态和未知版本。
2. 在 SDK 绑定可信宿主权限，在 Core 的提交入口执行权限和锁定校验。校验参数、包络、直接或间接拆线、输出替换、节点删除和 Mixer 缩路。锁定和解锁各自独立提交。验证未授权调用、混合批次、过期修订、同一命令重试和重复切换请求。失败整批回退，修订和提交事件保持原样。未来实现时间线写入时复用同一锁检查。
3. 卡片读取提交后的锁定状态，显示锁定原因，给被拒绝的接线或删除提供提示。按钮与卡片拖动互不干扰。复用编辑器现有的 SDK 提交流程，测试锁按钮、卡片控件、Mixer 和其他节点的编辑。
4. 跑自动检查并在 ANAE 编辑器完成下列手工流程，记录实际修订号和结果。Ctrl+Z、Ctrl+Y 和工程文件菜单各有后续任务。

### 测试命令与用户验收

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm run build:editor
npm run build
```

1. 打开 ANAE 编辑器，连「正弦波 → 增益 → 输出」。先试听，再锁定正弦波。尝试改 Hz、删除正弦波、断开它的线或删除与它相连的增益。确认操作被拒绝，修订号不变。
2. 改增益数值并再试听。确认增益可以编辑，正弦波保持原参数。移动锁定的正弦波卡片，确认只有位置变化。
3. 解锁正弦波，锁定增益。确认现在可以改正弦波频率，增益卡片仍受保护。解锁增益后，重新改参、接线并试听。
4. 用 SDK 的迁移和重载用例确认旧图可读，新图重载后锁仍在。工程文件的下载和打开入口在 M2-09 验收。

## 2026-11-30 · 开工确认

- M2-06b 已由用户最终验收，当前共享工作区的 M2-06b 实现作为本卡基线。
- 用户确认卡内锁定行为：锁住节点的参数、包络、删除、接线和输出引用；拖动卡片、试听和导出保持可用；节点锁与声层锁叠加；锁随 SoundGraph 保存。
- 两位维护者评审通过图、命令和事件契约升级到 0.2.0，插件清单和 Plugin API 保持 0.1.0。决定记录在 [ADR 0003](../../adr/0003-node-locking-and-graph-0.2.0.md)。

## 2026-11-30 · 实施与验证记录

### 改动文件

- [公共契约类型](../../../packages/contracts/src/index.ts)：`NodeInstance.locked?: boolean`，新增 `node.lock.set`；图、命令和事件使用 0.2.0，插件清单和 Plugin API 保持 0.1.0。
- [0.2.0 Schema](../../../docs/contracts/anae-0.2.0.schema.json)、[0.2.0 示例](../../../docs/contracts/examples/tone-session-0.2.0.json)、[契约说明](../../../docs/contracts/README.md)和 [ADR 0003](../../../docs/adr/0003-node-locking-and-graph-0.2.0.md)：版本、锁字段、操作、权限和迁移。
- [SoundGraph 验证器](../../../packages/soundgraph/src/index.ts)：接受 0.2.0 图、校验布尔锁状态；0.1.0 图可读，但不得携带锁字段。
- [Core](../../../packages/anae-core/src/index.ts)：0.1.0 图迁移到 0.2.0；`allowNodeLock` 权限；锁定/解锁、锁定节点的参数、包络、删除、相邻拆线、连线和输出保护；带锁 `node.add` 校验；旧命令兼容。
- [编辑器组装](../../../apps/anae-editor/src/engine.ts)、[App.vue](../../../apps/anae-editor/src/App.vue)、[style.css](../../../apps/anae-editor/src/style.css)：初始图 0.2.0，显式开启锁定权限；卡片锁定按钮、`node.lock.set` 提交、锁定状态和原因、锁定样式。
- [Core 测试](../../../packages/anae-core/src/index.test.mts)、[SoundGraph 测试](../../../packages/soundgraph/src/index.test.mts)、[契约测试](../../../tests/contracts/test_examples.py)、[契约类型用例](../../../tests/contracts/types.ts)：覆盖锁语义、权限、迁移和旧版本拒绝。
- [Engine Lab 兼容测试](../../../tests/engine-lab/local-command.test.ts)：旧图读取后的版本断言改为迁移后的 0.2.0。

### 接口影响

- 图、`graph.apply` 命令和 `graph.committed` 事件从 0.1.0 升到 0.2.0；插件清单和 Plugin API 仍为 0.1.0。
- 新增 `NodeInstance.locked?: boolean`，缺省 false；新增 `node.lock.set`。
- `createAnaeCore(initialGraph, modules, { allowNodeLock?: boolean })` 增加可选宿主权限，默认 false；编辑器传 true。SDK 的 `createPreviewEngine` 签名不变。
- 0.1.0 图可读并在 Core 内迁移为 0.2.0；迁移会话继续接受 0.1.0 命令，新 0.2.0 图拒绝 0.1.0 命令。带 `locked: true` 的 `node.add` 需要宿主权限。
- 锁定节点与锁定声层叠加；修改被拒绝时返回 `LOCKED_SCOPE`。旧客户端读取 0.2.0 图会明确拒绝未知版本。

### 实际测试

- `npm test`：19 项通过，Engine Lab 旧命令路径保持兼容。
- `node --test tests/anae-editor/*.test.ts`：31 项通过。
- `node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts`：80 项通过。
- `python -m unittest discover -s tests/contracts -p 'test_*.py'`：10 项通过。
- `.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json`：通过。
- `npm run build:editor`：通过，23 个模块；`npm run build`：通过，28 个模块。
- 合计 90 项测试通过，其中 TypeScript 80 项、Python 契约 10 项。

### 浏览器验证

初始修订 0，接成正弦波 → 增益 → 输出后修订 3，试听正常结束。

- 锁定正弦波到修订 4。卡片显示金色边框、「解锁」按钮和「osc · 已锁定」。把频率改成 880：修订保持 4，数值恢复 440，状态显示 `无法保存：LOCKED_SCOPE · The node osc is locked.`。删除正弦波、拆「正弦波 → 增益」、删除相邻增益都被拒绝，卡片和连线保持，修订仍为 4。拖动锁定卡片 50/30 px 只改变位置，修订保持 4。
- 解锁正弦波到修订 5，改频率到 880 成功，修订到 6。
- 锁定增益到修订 7。删除增益和清除输出都被拒绝，修订保持 7；修改另一个节点正弦波到 660 成功，修订到 8；拖动锁定增益 60/40 px 只改变位置。
- 解锁增益到修订 9，修改增益到 0.3 成功，修订到 10；拆掉「增益 → 输出」到 11，重接后试听到 12，开始和结束状态正常。最终两张卡片都显示未锁定。
- 锁定按钮是原生 `button`，带 `aria-pressed`，可用键盘聚焦。截图在 [locked.png](../../../work/m2-07/locked.png)。

### 用户验收流程

1. 刷新 http://127.0.0.1:5176/ ，连「正弦波 → 增益 → 输出」，试听。
2. 点正弦波卡片的「锁定」，按卡内步骤尝试改频率、删除正弦波、拆它的线或删除相邻增益。每次都应提示 `LOCKED_SCOPE`，修订号不变。
3. 改增益数值并试听；移动锁定卡片，确认只有位置变化。解锁正弦波、锁定增益，确认可以改正弦波频率，增益仍受保护。
4. 解锁增益，重新改参、接线并试听。
5. 需要核对旧图迁移时，运行 Core 测试和契约测试；工程文件下载与打开入口在 M2-09 验收。

### 已知问题

- 锁定节点的参数输入框和删除按钮保持可操作，提交时由 Core 拒绝并显示 `LOCKED_SCOPE`。当前没有在界面上禁用这些控件。
- 当前界面没有声层锁开关；节点锁与声层锁叠加由 Core 测试覆盖。
- Engine Lab 继续使用 0.1.0 旧图和旧命令，经迁移会话运行，没有节点锁界面。
- 重复设置同一锁定状态仍会提交一个新修订；锁定和解锁各是一次普通图提交。
- 当前目录没有 Git 元数据，未执行提交；M2-08 等本卡验收通过后再开工。

## 2026-11-30 · Tech Leader 技术复验

独立复跑 80 项 TypeScript 测试、10 项契约测试、契约类型检查和两套构建，均通过。在 ANAE 编辑器锁定初始正弦波，修订从 0 到 1。删除节点返回 `LOCKED_SCOPE`，节点、输出连线和修订保持原样。解锁后修订到 2。节点锁已通过本轮技术复验，用户最终体验结果待记录。当前目录无 Git 元数据，本轮以共享工作区为核验基线。
