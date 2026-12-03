# M2-46b · 拒绝损坏的候选工程并补齐可复跑样例

- **负责人** Developer A。
- **依赖** M2-46 的候选读写原型。
- **状态** Tech Leader 独立复验通过。

定向测试从不含 `work/` 的临时目录启动，5 项通过。实测编辑器拒绝缺修订号的候选并保留当前画布，也能打开合法候选。 [验收记录](../../PROGRESS.md#2026-12-03--子图试用编辑器独立验收)

## 复现与影响

- 把候选文件的 `graph` 换成 `{"nodes":[]}`，定义目录设为空。读取器返回成功，执行计划因缺图版本或修订失败。把带两个子图的候选文件里 A 的 `intensity` 改成 `null`，读取器也会放行，保存态留下无效参数。 [复现结果](../../../work/tech-leader-m2-46/candidate-boundaries.json)
- `subgraph-project.test.ts` 有两项从未纳入 Git 的 `work/m2-24/` 读取样例。在没有该目录的环境运行，因 `ENOENT` 失败。发布和交接需要随仓库提供的回归样例。

## 执行交接

- 修改限于 `tests/fixtures/plan-render/candidate-project.ts`、相关验证和测试夹具、`tests/anae-editor/subgraph-project.test.ts`、本卡和进度。无论有无子图调用，都验证原始图的必需字段、参数值和展开后的语义。明确区分缺省数值与显式错误值，损坏文件在打开阶段给出诊断。保留正常空画布或无输出草稿的编辑行为。
- 把旧普通工程和带素材工程的自动测试夹具放在仓库测试目录，或在测试里生成最小样例。素材须可再分发。使用与当前目录无关的定位方式，`npm test` 不依赖 `work/`。浏览器临时产物仍放 `work/`。
- 运行 `node --test tests/anae-editor/subgraph-project.test.ts`、`npm.cmd test` 和契约检查。覆盖缺字段、空调用图、`null` 参数、匹配与不匹配的定义版本、旧工程。用有效候选文件复跑真实 WAV，结果与 M2-46 基线一致。生产读写器保持现状。

## 2026-12-03 · 实施与验证记录

### 输入校验

- 候选读取器在展开前验证原始图：`schemaVersion`、`graphId`、`revision`、`seed`、`layers`、`nodes`、`connections`、`timeline`、`output` 必需字段和类型。
- 节点参数必须是有限数值；`null`、缺失对象、非数值和无穷值都返回 `INVALID_SCHEMA`。包络点、连线路由、时间线事件、输出端点也做结构校验。
- 定义目录校验 ID／版本唯一性、节点、连接、公开参数、输出端点；展开阶段继续检查目标和范围。
- 合法空画布（完整字段、`nodes:[]`、`output:null`）仍可打开，保留草稿编辑行为；`{"nodes":[]}` 这类缺字段对象被拒绝。
- 有效候选文件复跑保存重开 WAV，仍为 96,044 字节、24,000 帧、SHA-256 `a9fd0af3…`。

### 测试夹具

- `subgraph-project.test.ts` 不再读取 `work/m2-24/`。旧普通工程和带素材工程改为测试内生成：普通工程是正弦／增益，素材工程用测试内生成的 0.05 秒 PCM16 WAV 资产和绑定。
- 新增缺 revision、空损坏图、`null` 强度、合法空草稿四类候选读取用例。
- `npm.cmd test` 315 项通过；契约测试 11 项通过；`node --test tests/anae-editor/subgraph-project.test.ts` 5 项通过。

### 已知问题

- 定义内部的公开参数目标目前只验证参数数组骨架，目标节点／范围在展开时验证；候选读取阶段不会替定义做完整语义校验。
- 候选格式仍是测试／试用格式，生产编辑器默认入口不识别。

### 后续试用接入

- M2-47 已把同一读取逻辑移到 `apps/anae-editor/src/subgraph-project.ts`，候选只在 `?trial=subgraph` 或「子图试用」按钮入口打开。
