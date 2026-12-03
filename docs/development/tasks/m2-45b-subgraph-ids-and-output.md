# M2-45b · 修复子图展开的标识与直接输出

- **负责人** Developer A。
- **依赖** M2-45 原型。
- **状态** Tech Leader 独立技术复验通过。 [复验记录](../../PROGRESS.md#2026-12-03--子图直连宏参数与候选文件独立复验)

## 复现与影响

- 展开 M2-45 两份能量脉冲。包内校验和渲染成功，但生成的 `pulse-a::osc` 等 ID 含冒号。公开 0.2.0 JSON Schema 拒绝样例中 12 处节点、连接或端点引用，无法把展开结果当成合法的 0.2.0 图。 [Schema 复现](../../../work/tech-leader-m2-45/expanded-schema-errors.json)
- 将宿主改成一份能量脉冲，直接把该实例的 `audioOut` 设为宿主输出。展开后宿主输出仍指向已移除的调用节点，图校验失败。图的连接边已经做了端点转换，宿主最终输出也需要使用相同映射。 [直连输出复现](../../../work/tech-leader-m2-45/prototype-boundaries.json)

## 执行交接

- 修改限于 `packages/soundgraph/src/subgraph.ts`、该包相关测试、`tests/fixtures/plan-render/`、关联的宏测试和契约测试、任务卡及进度。用同一套稳定映射生成合法节点和连接 ID，覆盖长 ID、两实例和与现有 ID 碰撞。宏目标及图的连线和最终输出都复用该映射。合法实例直接作为输出时重写端点，错误外部端口仍拒绝。
- 把展开图和指向展开节点的样例命令交给现行 0.2.0 JSON Schema 校验。旧 Schema、SDK 与文件格式保持现状。测试两份实例经 Mixer 及单实例直连两种用法。核对原件保持不变，并在 Chrome 渲染直连图与等价手动图，对比实际 WAV。
- 运行 `node --test packages/soundgraph/src/index.test.mts tests/anae-editor/macro.test.ts`、`npm.cmd test`、`python -m unittest discover -s tests/contracts -p 'test_*.py'`、`npm.cmd run build`。记录命令、旧样例和新直连样例。

## 2026-12-03 · 实施与验证记录

### 标识映射

- 新增 `subgraphNodeId`／`subgraphConnectionId`，用同一套算法生成展开节点、展开连线、宏参数目标、宿主连线端点和最终输出端点。
- ID 形如 `sg-pulse-a-osc-<16 hex>`，由调用 ID、局部 ID 的合法化前缀和双哈希组成；符合 0.2.0 Schema 的 `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`，长调用／局部 ID 仍不超过 128 字符。
- 生成 ID 与宿主现有节点或连接冲突时返回 `INVALID_GRAPH`，不静默改名。宏操作使用同一函数，因此对展开图提交的操作能命中同一节点。
- 宿主最终输出如果引用调用节点，改为引用该实例的内部输出；错误输出端口仍返回 `INVALID_GRAPH`。宿主连线转换和最终输出转换使用同一映射。

### 自动检查

```powershell
node --test packages/soundgraph/src/index.test.mts tests/anae-editor/macro.test.ts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
npm.cmd run build
```

- SoundGraph 测试 18 项、宏测试 5 项通过；全套 311 项通过；契约测试 11 项通过；构建通过。
- 新增契约样例 [`tests/fixtures/plan-render/subgraph-expanded-0.2.0.json`](../../../tests/fixtures/plan-render/subgraph-expanded-0.2.0.json)，包含两份实例展开图、直连输出图和指向展开节点的参数命令，全部由 0.2.0 JSON Schema 接受；把 ID 改回含冒号的旧值会被拒绝。

### 真实 WAV 对照

脚本 [`work/m2-45b/compare.mjs`](../../../work/m2-45b/compare.mjs) 在 Chrome 中通过执行计划渲染：

| 用法 | 展开图 vs 手动图 | 帧数 | SHA-256 |
| --- | --- | --- | --- |
| 两份实例经 Mixer | 逐字节相同 | 24,000 | `cb5baeb8…` |
| 单份实例直连最终输出 | 逐字节相同 | 24,000 | `4657792d…` |

- 直连输出的端点已经是 `sg-pulse-a-amp-…`，不再引用已移除的调用节点。
- 结果在 [`work/m2-45b/result.json`](../../../work/m2-45b/result.json)，WAV 在 `work/m2-45b/*.wav`。

### 已知问题

- 哈希是为了稳定和合法；ID 本身不携带可读的源码路径。后续错误定位需要另存调用到展开节点的映射元数据。
- 当前冲突直接拒绝，不自动加后缀；正式格式如需要自动改名，应同时定义宏目标和保存格式的映射规则。
- 嵌套子图和跨层输出仍不在原型范围。
