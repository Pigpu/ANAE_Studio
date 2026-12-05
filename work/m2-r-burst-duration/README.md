# M2-R-03 前置探针：短脉冲时长

2026-12-05 · Programmer。本目录独立于 `work/m2-r-catalog/`，是 M2-R-03 的前置对照。公共校验、默认值规则、工程格式与 Renderer 都没有改动。

## 固定的条件

同一张图、同一个节点、同一个种子和同一组导出设置，只改变 `duration` 的值。种子 31415，节点 ID `burst`，图 ID `m2r03-burst`，48 kHz、单声道、1 秒离线窗口，Chrome 158.0.8127.108。

## 三项任务

1. **行为对照。** 八个用例覆盖漏填、显式 0.018 秒、合法非默认 0.06 秒、越界两端和非有限值。每项记录图校验、SDK 提交与修订号、保存重开、时长分析与实际离线 WAV 或诊断。非有限值用内存对象和 SDK 提交测试；调试协议只能传 JSON，浏览器端按 `null` 的形态记录。
2. **方案对照。** 在隔离探针里实现两种候选：A 在执行前拒绝并指名缺少的参数；B 在进入执行的一个明确入口按模块目录默认值补入。核对旧工程能否打开、合法工程的 WAV 是否一致，以及时长分析与渲染是否一致。
3. **交付。** 最小失败图、复跑命令、对照读数、WAV 与诊断，以及一项推荐。

## 复跑

```text
npm run dev:editor -- --port 5191 --strictPort
# 另开隔离 Chrome：--headless=new --remote-debugging-port=9354 --user-data-dir=<独立目录>
node work/m2-r-burst-duration/probe/run-node.mjs
node work/m2-r-burst-duration/probe/run-chrome.mjs
```

`run-node.mjs` 写 `results/node-checks.json` 与两份失败图，跑 20 项自检；`run-chrome.mjs` 写 `results/renders.json` 和 5 份 WAV，并逐字节比较四条等价关系。两个脚本均在全部通过时以 0 退出。

## 行为对照

| 用例 | 图校验 | SDK 提交与修订号 | 保存重开 | 时长分析与导出 | 实际离线渲染 |
| --- | --- | --- | --- | --- | --- |
| 漏填 `duration` | 通过，能打开 | 无关提交 0→1；补 `duration` 的提交 1→2 | 通过，文件里仍没有 `duration` | 分析拒绝 `INVALID_GRAPH`，导出同样拒绝 | 能打开，渲染返回 `INVALID_GRAPH`「Noise burst duration must be between 0.005 and 0.08 seconds.」 |
| 显式 0.018 秒 | 通过 | 提交 0→1→2 | 通过，存 0.018 | finite 0.018／0.018 | 48,000 帧，峰值 0.23264，最后非零样本第 856 帧（0.01783 秒） |
| 显式 0.06 秒 | 通过 | 提交 0→1→2 | 通过，存 0.06 | finite 0.06／0.06 | 48,000 帧，峰值 0.51752，最后非零样本第 2863 帧（0.05965 秒） |
| 0.004 秒 | 拒绝 `INVALID_GRAPH`「Parameter burst.duration is invalid or outside its range.」 | 不创建引擎；对合法图提交同一值也被拒，修订 0→0 | 拒绝 | 拒绝 | 打开被拒，诊断同上 |
| 0.081 秒 | 同上 | 同上 | 拒绝 | 拒绝 | 同上 |
| `NaN`（内存） | 拒绝，同上 | `parameter.set` 被拒，修订 0→0 | 序列化为 `null`，重开拒绝 | 拒绝 | 调试协议无法传，按 `null` 记录 |
| `Infinity`（内存） | 拒绝，同上 | 同上 | 序列化为 `null`，重开拒绝 | 拒绝 | 同上 |
| `null`（JSON 形态） | 拒绝「节点 burst 的 parameters 结构无效。」 | 不创建引擎 | 拒绝 | 拒绝 | 打开被拒「Parameter burst.duration is invalid or outside its range.」 |

关键差异只在漏填这一档：图校验通过、工程能保存重开、SDK 能提交，但时长分析与渲染都在编译阶段拒绝。越界与非有限值在打开时就被拦下，两条路径一致。

## 方案对照

| 检查 | A · 执行前拒绝 | B · 入口补默认值 |
| --- | --- | --- |
| 旧工程（漏填）能否打开 | 否，入口拒绝并指名 `burst.duration` | 是，补入 0.018 |
| 合法图是否被改动 | 否 | 否，返回 `changed: false`，图逐字段相同 |
| 合法图（显式 0.018）的 WAV | 与直接渲染逐字节相同 | 与直接渲染逐字节相同 |
| 漏填图的实际发声 | 不执行 | 与显式 0.018 的 WAV 逐字节相同 |
| 时长分析与渲染 | 不执行 | 分析与导出现在都是 0.018，渲染最后非零样本在 0.01783 秒 |
| 保存后的文件 | 原样不含 `duration` | 补值后保存写入 0.018 |
| 诊断信息 | 一条指名节点与参数的错误 | 需要另行展示「补了哪个值」的记录 |

## 推荐

推荐 B：在进入执行的一个明确入口，按模块目录登记的默认值补入缺少的必需参数，并记录补了哪些节点、哪个参数、什么值。

理由：

- 旧工程能继续打开和发声。A 会把这类工程挡在入口外，用户需要先改文件才能听回原工程。
- 合法工程完全不受影响。补值对已有参数不动作，显式 0.018 与 0.06 两张图经 A、B 两条路径渲染的 WAV 都与直接渲染逐字节相同。
- 补值结果与显式写入等价。补值后的 WAV 与显式 0.018 的 WAV 逐字节相同，时长分析与导出都报 0.018，和时间轴一致。
- 取值来自模块目录，补值清单可以展示、记录并在下一次显式保存时落盘，行为可复现。

代价与前提：

- 不同宿主对同一文件的行为会分开。补值的宿主能发声，不补的宿主仍在渲染时报错。这条规则要么写进公共契约，要么在保存时把值写实。探针里保存后的图已经带 0.018。
- 补值入口必须覆盖打开、试听、渲染和时长分析。四处共用同一个入口时分析与发声才会一致；目前它们都走编译阶段，漏填时一起拒绝。
- 补值不应静默改动修订号。若要把值落盘，走一次正常提交或在下次显式保存时写实，具体方式留给实现评审。
- A 的诊断仍有价值，适合放在新建或提交节点的路径上做提示。它需要与 B 一起设计，避免旧工程被拒。

## 文件

| 路径 | 内容 |
| --- | --- |
| `probe/graphs.mjs` | 固定图与八个用例 |
| `probe/options.mjs` | A 拒绝与 B 补值的实现 |
| `probe/run-node.mjs` | 校验、SDK 提交、保存重开、分析与 20 项自检 |
| `probe/run-chrome.mjs` | 实际渲染、WAV 比较与 6 项等价检查 |
| `results/node-checks.json` | 八档用例的完整读数 |
| `results/renders.json` | 渲染读数与逐字节比较 |
| `results/*.wav` | 5 份实际录音 |
| `failures/burst-missing-duration.soundgraph` | 最小失败图：漏填 `duration` |
| `failures/burst-out-of-range.soundgraph` | 最小失败图：0.004 秒，打开即被拒 |

已有的三个失败图仍在 `work/m2-r-catalog/failures/`，本轮没有改动。缺时长的复验路径是：打开 `failures/burst-missing-duration.soundgraph`，用本目录的 `run-node.mjs` 与 `run-chrome.mjs` 重跑，即可得到上表的漏填一档。 [现有失败样例](../m2-r-catalog/failures/failure-cases.json)