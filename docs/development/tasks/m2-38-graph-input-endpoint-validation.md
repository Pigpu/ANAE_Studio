# M2-38 · 修正图校验对输入端口的判重

- **负责人** Developer A。
- **依赖** M2-36b 的定向测试通过。
- **状态** Tech Leader 独立技术复验通过，待项目负责人验收。 [复验记录](../../PROGRESS.md#2026-12-03--端点修复与执行计划独立复验)

## 复现与影响

构建 `osc → a.b.audioIn`，其中 `a.b` 是增益节点。再从 `osc` 连一条线到节点 `a` 的 `b.audioIn`，第二个节点由测试定义注册。图输出仍指向增益节点。两个目标分别是 `("a.b", "audioIn")` 与 `("a", "b.audioIn")`。

实际复验中，图通过 0.2.0 JSON Schema，但 `validateSoundGraph` 返回 `INVALID_GRAPH` 和 `Input a.b.audioIn already has a source.`。将节点 `a` 改用另一组无法拼出同一字符串的标识后，原校验通过。点号本来就是合法 ID 字符，使用自定义端口的工程会在进入渲染器之前被误拒绝。

## 执行交接

- 修改限于 `packages/soundgraph/src/index.ts`、`packages/soundgraph/src/index.test.mts`、本卡和 `docs/PROGRESS.md`。
- 在 `validateSoundGraph` 的输入判重处，按节点 ID 分组保存端口 ID，例如使用 `Map<Id, Set<Id>>`。错误消息可沿用现有显示方式。保留同一真实输入只能接一条线的约束，以及重复线 ID、端口类型、未知端点、Mixer 动态端口和环路的校验行为。
- 添加两个断言：上述不同端点可连，两个不同连接 ID 指向同一个实际端点时仍被拒绝。先记录修前失败，再运行 `node --test packages/soundgraph/src/index.test.mts` 和 `npm.cmd test`。公开 Schema、SDK 接口及工程文件格式沿用现状。
- 交付记录须写清合法图恢复通过，以及真正重复输入时的错误。若还需改变公开 ID 规则，交 Tech Leader 评审。回退只涉及本卡的图校验和测试差异。

## 2026-12-03 · 实施与验证记录

### 修前复现

在 `packages/soundgraph/src/index.test.mts` 加入两个合法端点的直线图：

- 节点 `a.b` 的 `audioIn`
- 节点 `a` 的 `b.audioIn`

修前 `validateSoundGraph` 使用 `${nodeId}.${portId}` 拼成一个字符串，两个目标都变成 `a.b.audioIn`，返回：

`INVALID_GRAPH · Input a.b.audioIn already has a source.`

同一节点、同一端口的第二条线也会被同一个判断拦住。

### 变更

- 输入端占用改为 `Map<nodeId, Set<portId>>`。先按节点 ID 分组，再在该节点的端口集合中判断重复。
- 错误消息仍使用 `Input ${nodeId}.${portId} already has a source.`，便于阅读。
- 重复线 ID、未知端点、端口类型、Mixer 动态端口、环路和输出校验顺序未变。公开 Schema、SDK 和工程文件格式未改。

### 自动检查

```powershell
node --test packages/soundgraph/src/index.test.mts
# 7 tests, pass 7

npm.cmd test
# tests 257, pass 257, fail 0
```

新增 1 项测试，覆盖两组合法端点同时存在，以及两个不同连接 ID 指向同一个实际端点时仍被拒绝。

### 人工验收

1. 构造 `a.b.audioIn` 与 `a.b.audioIn` 两条不同连线（分别属于节点 `a.b` 和节点 `a`），确认图通过。
2. 再给 `a.b.audioIn` 接第二条线，确认仍返回 `Input a.b.audioIn already has a source.`。
3. 打开现有工程并导出，确认行为未变。

### 已知问题

- 合法 ID 里的点号仍允许，本次只修判重键；没有收紧公开 ID 规则。
- 修复范围只在图校验，不影响接线表；接线表碰撞已由 M2-36b 单独处理。
