# M2-36b · 按节点和端口分别索引接线

- **负责人** Developer A。
- **依赖** M2-36 和 M2-37 的本地实现。
- **状态** Tech Leader 独立技术复验通过，待项目负责人验收。 [复验记录](../../PROGRESS.md#2026-12-03--端点修复与执行计划独立复验)

## 复现与影响

`buildGraphRouting` 用一个空字符（`\u0000`）拼接节点 ID 与端口 ID。节点 `a\u0000b` 的 `audioIn` 和节点 `a` 的 `b\u0000audioIn` 因此得到同一个键。旧查询逐项比较两个字段，只返回实际接到目标端口的那条线。

1. 创建振荡器 → 增益的图，将增益节点 ID 设为 `a\u0000b`。
2. 注册一个额外节点类型，输入端口为 `b\u0000audioIn`。在图中以 ID `a` 创建该节点，从同一振荡器接一条线到它。工程输出仍为增益节点。
3. `createAnaeCore` 接受该内存图。旧渲染器的时长分析返回持续发声。现路径把两条线都算给增益输入，时长分析和离线渲染返回 `UNSUPPORTED_CAPABILITY`，提示这个输入只允许一个声源。

正式 JSON Schema 禁用空字符，所以符合 Schema 的工程文件不会触发这组碰撞。影响范围是直接调用 Core 或 SDK、使用其当前接受的自定义端口和节点标识的内存图。 [本机复现结果](../../../work/tech-leader-routing/endpoint-audit.json)

## 执行交接

- 修改限于 `packages/renderer-webaudio/src/graph-routing.ts`、对应路由与渲染回归测试、本卡和进度。按节点和端口分别建索引，优先用两级 Map。保持旧查询顺序、匹配条数、共享声源和原先的错误。公开 ID 规则保留，输入校验若需收紧另行评审。
- 添加入线与出线的键碰撞回归，并核对复现图的时长分析能恢复成功。跑 `node --test tests/anae-editor/webaudio-routing.test.ts` 和 `npm.cmd test`。通过后进入 [M2-38 图校验修复](m2-38-graph-input-endpoint-validation.md)，两处修复后的契约检查、构建和实际 WAV 对照集中在 M2-37 复测。
- 交付记录应包括修前的两条匹配线和修后的一条线。Tech Leader 在本轮三步完成后统一复验。

## 2026-12-03 · 实施与验证记录

### 变更

- `graph-routing.ts` 删除 `nodeId + "\u0000" + portId` 拼接键，改为两级 Map：先按节点 ID，再按端口 ID。平铺的节点入线／出线列表继续按原图顺序保存。
- 查询无端口时返回该节点全部连线；指定端口时只返回该节点、该端口下的连线。共享声源、重复 ID、连接顺序和返回条数保持旧 `find` / `filter` 语义。
- 没有改公开 ID 规则、图校验、SDK 或工程格式。

### 修前／修后

Tech Leader 的复现记录在 [endpoint-audit.json](../../../work/tech-leader-routing/endpoint-audit.json)：

- 修前旧查询 `sine-to-gain` 1 条，新查询返回 `sine-to-gain` 和 `isolated-link` 2 条；时长分析返回 `UNSUPPORTED_CAPABILITY · Connect exactly one audio source to a\u0000b.audioIn.`
- 修后 `incoming("a\u0000b", "audioIn")` 只返回 `to-gain` 1 条，`incoming("a", "b\u0000audioIn")` 只返回 `to-custom` 1 条；`analyzeGraphDuration` 返回持续发声。
- 出线碰撞同样分开：`outgoing("a\u0000b", "audioOut")` 与 `outgoing("a", "b\u0000audioOut")` 各只有自己的线。

### 自动检查

```powershell
node --test tests/anae-editor/webaudio-routing.test.ts
# 8 tests, pass 8

npm.cmd test
# tests 256, pass 256, fail 0

npm.cmd run build
# 通过
```

新增 2 项回归：入线碰撞并复用 Core 接受的内存图做时长分析，出线碰撞直接查表。原 6 项路由测试继续通过。

### 人工验收

1. 运行定向测试，确认修后每条查询只有一条线。
2. 打开 M2-35 旧工程试听和导出，确认没有行为变化。
3. 检查 `graph-routing.ts` 中不再出现节点／端口拼接键。

### 已知问题

- 合法 JSON 工程的 Schema 不允许 NUL，受影响的是直接调用 Core／SDK 的内存图；本项只修索引，不收紧公开 ID。
- 接线表仍不校验图，图校验由 M2-38 单独修复点号判重。
