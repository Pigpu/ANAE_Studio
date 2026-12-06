# M2-R-12 嵌套子图与精确版本依赖提案（候选）

2026-12-06 · Programmer 提交 Developer A 评审 · 基线 2a0de26

## 结论

1. **精确版本解析**：子图定义内部的 call 节点按 `id@version` 在定义目录中查找；只接受完整 key。版本缺失或 id 未知在定义校验/展开阶段返回 `UNKNOWN_MODULE`，消息点名父定义、局部节点、需要的 `id@version`。不同版本定义可并存。
2. **递归展开**：实现采用“自底向上展平 + 现有单层展开实例化”两段式（`flattenNestedCatalog`）。展开时把内层 call 替换为带实例路径前缀的局部节点/连线/端口/参数目标，再交给既有单层展开（`subgraphNodeId` 公式不变，首批 07/08 展开 ID 与 WAV 稳定）。支持任意深度（默认上限 8 层）。
3. **实例来源反查**：新增 `expandSubgraphsWithSources(graph, catalog, definitions, options): Result<SubgraphExpansion>`，返回 `graph` 与 `sources: SubgraphNodeSource[]`：每个展开节点对应 `{expandedNodeId, definitionId, definitionVersion, instancePath: [hostCallId, ...nestedCallIds], localNodeId}`。实例路径与局部 ID 稳定，可用于诊断、查询和 M2-R-13 的素材来源。`expandSubgraphs` 保持原返回类型。
4. **跨层数据**：音频、控制、事件、公开参数与实例自动化沿实例树合成：
   - 参数映射 `internal = offset + scale × public` 逐层复合；默认值→实例值→实例自动化→外部调制顺序沿用 08。
   - 定义内嵌套 call 的实例参数先应用；外层公开参数映射到内层公开参数时按复合 scale/offset 落到最终内部参数。
   - 事件/控制端口通过各层 inputs/outputs targets 递归解析为最终端点；timeline 事件沿层级重写（复用 11 的规则）。
5. **限制与诊断**：默认 `maxDepth=8`、`maxNodesPerDefinition=400`、`maxExpandedNodes=2000`；超过返回 `UNSUPPORTED_CAPABILITY` 并给出限制值与依赖链。直接递归（自引用）和间接循环（A→B→A）返回 `INVALID_GRAPH`，消息包含完整依赖环。展开是纯函数，失败不产生部分图；回退就是放弃本次展开，原图与工程不变。
6. **兼容**：SoundGraph 0.2.0、工程 v4、0.1.0/0.2.0 定义读取不变；嵌套定义只是普通定义内引用其他定义，保存重开逐字段一致。端口升级：call 节点依赖精确版本，定义新增版本不自动切换；宿主 call 引用不存在的版本时按第 1 条诊断。

## 证据

| 对照 | 结果 |
| --- | --- |
| 两层嵌套 Gate（音频+事件）vs 平铺 | WAV byte-identical，Gate 轨迹 0.1/0.7 一致 |
| 两层嵌套 Gain 参数复合（外 0.6 → 内 gain 0.4）vs 平铺 | byte-identical；展开节点参数值断言 0.4 |
| 两层嵌套 envelope（外 0..0.8 → 内 0.1..0.5）vs 平铺 | byte-identical；展开 envelope 断言 |
| 两层嵌套 control（LFO mod 跨两层）vs 平铺 | byte-identical |
| 兄弟实例同局部 ID、不同公开参数 | byte-identical；两个展开 gain 值 0.2/0.5 隔离 |
| 精确版本缺失/直接递归/间接循环/超深度/超节点 | 全部按预期返回定位诊断（`evidence/m2r12/analysis.json` failureSamples） |
| v4 保存重开 | 定义、图、参数、展开结果一致 |
| 反查 | `sources` 覆盖全部展开节点，内层定义版本/实例路径/局部 ID 正确 |

证据：`work/batch2-20261206/evidence/m2r12/analysis.json`（5 组 WAV byte-identical + 9 项检查全过）；自动测试 `tests/anae-editor/nested-subgraphs.test.ts`（9 项）。

## 需要评审的决定

1. `SubgraphNodeSource` / `expandSubgraphsWithSources` 的字段与位置（是否进公共 SDK，M2-R-14）。
2. 默认深度/规模限制值；超限错误码用 `UNSUPPORTED_CAPABILITY` 是否合适。
3. 嵌套 call 的实例自动化（call 节点的 envelopes）当前支持并复合；是否还需要“外层 envelope 覆盖内层定义 envelope”的更细规则。
4. 定义内允许的嵌套 call 是否需要声明依赖清单（显式 deps 字段）以便导入/校验，而不是仅靠运行时目录查找。
5. 精确版本是否允许“主版本兼容”的回退解析（当前严格禁止）。
6. 定义版本升级时端口兼容检查的公共 API 形态（当前由 call 引用精确版本保证，版本缺失诊断；未做“同 id 新版本端口不兼容”的预检）。

## M2-R-12a 收尾补充：深度限制与目录顺序无关

复验探针（10 层定义链含根、默认 maxDepth 8）显示仅反转定义数组即可让结果从拒绝变为成功。修复后展平定义记录子树高度（`FlatDefinition.height`），在缓存命中、兄弟实例复用和任意目录顺序下都按“当前实例深度 + 子树高度”核对整条子树；9 层（含根）边界两种顺序允许，10/12 层两种顺序一致拒绝，自定义 maxDepth 3/4/5 与兄弟共用高度 7/8 的边界也覆盖。`probe-m2r12a-depth.mjs` 12/12、`nested-subgraphs.test.ts` 11 项通过，原 5 组 WAV 对照不变。
