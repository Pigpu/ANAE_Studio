# M2-09b · 识别结构损坏的工程文件

- **负责人** A。
- **依赖** [M2-09 工程文件](m2-09-export-menu-and-soundgraph-file.md) 实现。
- **状态** Tech Leader 技术验收通过。

## 执行交接

导出一个正常的 `.soundgraph`，用文本编辑器复制一份并从内层 `graph` 删除 `layers` 字段，保留外层封装和合法 JSON。再打开这份副本。当前预先通过了对象检查，随后图校验访问缺失字段并抛出异常，界面没有提示打开失败。[工程解析](../../../apps/anae-editor/src/project-file.ts) · [图校验](../../../packages/soundgraph/src/index.ts)

改动范围为 `apps/anae-editor/src/`、必要的 `packages/soundgraph/`、相关测试和交付记录。先验证外部数据的结构，再调用图的语义校验。错误要返回用户可读的提示，合法的 0.1.0 与 0.2.0 图继续按已支持的规则读取。复用现有工程封装与 SDK。

## 验收

故意遗漏图字段、传入类型错误的集合或节点参数。每次都应在编辑器里显示无法打开，当前修订、节点、布局和撤销记录保持原样，控制台没有未处理异常。随后打开一个合法工程，复验迁移、锁定状态和试听。按[共用验收规则](README.md#规划卡与验收)跑回归。

## 2026-11-30 · 实施与验证记录

- **[project-file.ts](../../../apps/anae-editor/src/project-file.ts)**：在调用 SoundGraph 语义校验前检查 `schemaVersion`、`graphId`、`revision`、`seed`、`layers`、`nodes`、`connections`、`timeline`、`output` 的存在与类型；节点参数、包络、锁状态、端点和集合逐项检查。语义校验外层再捕获意外异常。
- **[project-file.test.ts](../../../tests/anae-editor/project-file.test.ts)**：覆盖缺少 layers、layers/nodes/connections 类型错误、节点参数为数组、null 节点。
- 样例：[missing-layers.soundgraph](../../../work/m2-09b/missing-layers.soundgraph) · [bad-collections.soundgraph](../../../work/m2-09b/bad-collections.soundgraph) · [bad-parameters.soundgraph](../../../work/m2-09b/bad-parameters.soundgraph) · [valid-locked.soundgraph](../../../work/m2-09b/valid-locked.soundgraph)

### 浏览器结果

- 当前工程修订 1、3 个卡片、1 条历史记录。
- 缺少 layers：显示 `无法打开：SoundGraph 缺少 layers 数组。`；修订、节点、位置、连线、历史不变。
- `nodes` 为字符串：显示 `无法打开：SoundGraph 缺少 nodes 数组。`；工程和历史不变。
- 节点参数为数组：显示 `无法打开：节点 ... 的 parameters 结构无效。`；工程和历史不变。
- 三次失败均没有 `window.error` 或未处理的 Promise。
- 打开合法工程：修订 5、三个卡片、两条连线、正弦波锁定恢复，历史清空；试听开始和结束正常。
- 全量 TypeScript 93 项、契约 10 项和两套构建通过。

### 已知问题

- 结构检查覆盖当前 SoundGraph 字段；将来新增字段时需同步扩展，否则会被拒绝。
- 时间线事件目前只检查数组结构，语义仍由现有不支持规则处理。

## 2026-11-30 · Tech Leader 集中验收

浏览器打开缺少 `layers` 的工程和 `parameters` 为数组的工程，均显示明确的错误提示。画布、修订和连线保持原样，打开失败后仍能撤销上一项合法编辑。接着打开合法的锁定工程，恢复修订 5、锁定状态和两条连线。共同测试结果见 [进度](../../PROGRESS.md#2026-11-30--三项集中验收)。
