# M2-36 · 为渲染器生成接线表

- **负责人** Developer A。
- **依赖** M2-35 自测通过，旧工程及其 WAV 对照已记录。
- **状态** 随 M2-36b 通过 Tech Leader 独立技术复验，待项目负责人验收。

返修复验确认不同节点和端口的组合按各自字段查询，原碰撞样例恢复时长分析。 [M2-36b 复现与修复范围](m2-36b-routing-endpoint-key-collision.md)

## 执行交接

### 目标

从已有 SoundGraph 一次整理出渲染所需的节点与连线。接线表回答「某个节点是谁」「有哪些线接进来」「某个端口接到了哪里」，供下一项替换渲染器里的重复图查询。接线表是内部临时数据，生命周期为一次编译。

### 实施范围与顺序

1. 只改 `packages/renderer-webaudio/src/graph-routing.ts`（新增）、`tests/anae-editor/webaudio-routing.test.ts`（新增）、需要复用的 `tests/fixtures/`、本任务卡和 `docs/PROGRESS.md`。
2. 使用既有 SoundGraph 类型，从节点、连线和输出构建包内只读查询。按节点 ID 和独立的端口 ID 定位，保留连线原有顺序及两个端点的标识。节点查找和无匹配项的结果要与现有 `find` / `filter` 一致。测试非法直入数据中的重复节点或连线时，也要保留原有匹配语义，避免索引覆盖旧结果。
3. 接线表不持有 Web Audio 对象、素材句柄或播放状态。原工程数据不写回，也不新增公开导出或序列化格式。图合法性、环路和 DSP 能力检查各自沿用现有入口。本项不改变渲染器运行路径，直接测试新模块。

### 验收与回退

- 用基础图、混音器多路、共享声源及 LFO 控制线验证查找结果与现行查询一致。覆盖无输出、未连接节点、未知节点或端口、重复匹配及原图保持不变。分别整理两个工程，核对查询结果彼此独立。控制线和音频线以既有端口标识区分。
- 运行 `node --test tests/anae-editor/webaudio-routing.test.ts`、`npm.cmd test` 和 `npm.cmd run build`，记录结果。已有编辑器播放与导出仍使用原路径。
- 若新的查询不能保留既有行为，记录差异并停止这一批。回退本项只需撤下新增接线表和对应测试。

## 2026-12-03 · 实施与验证记录

### 变更

- 新增 `packages/renderer-webaudio/src/graph-routing.ts`。`buildGraphRouting(graph)` 一次建立节点、连线、按节点入线、按端口入线、按节点出线和按端口出线的只读索引。
- 查询 API：`node(id)`、`connection(id)`、`incoming(nodeId, portId?)`、`outgoing(nodeId, portId?)`、`output()`。连接保留原对象、原顺序和两个端点标识。
- 重复节点和重复连线不覆盖索引：节点查询返回第一条，连接查询返回第一条，按端口查询返回原有顺序的全部匹配，等价于现有 `find` / `filter`。
- 接线表不持有 Web Audio 对象、素材句柄或播放状态，不写回原图，没有加入包入口或公共序列化格式。渲染器运行路径未改。

### 自动检查

```powershell
node --test tests/anae-editor/webaudio-routing.test.ts
# 6 tests, pass 6

npm.cmd test
# tests 254, pass 254, fail 0

npm.cmd run build
# 通过
```

测试覆盖：基础节点/连线查询与 `find`/`filter` 对照；Mixer 两路；共享声源两处分发；LFO `controlOut` → `modulationIn`；无连接节点和未知端口；无输出图；重复节点/连线；两个工程独立且原图 JSON 不变。

### 人工验收

1. 运行 `node --test tests/anae-editor/webaudio-routing.test.ts`。
2. 检查 `graph-routing.ts` 没有 Web Audio 或素材状态，且包入口未导出新 API。
3. 打开编辑器试听和导出，确认仍走原路径。

### 已知问题

- 接线表只整理已有图，不校验图合法性；非法图仍由图校验或渲染器诊断处理。
- 端口索引使用节点 ID 与端口 ID 的组合，不区分端口类型；类型检查仍由现有入口负责。
- 本项没有接入渲染器，编辑器仍走旧查询路径，下一项才替换。
