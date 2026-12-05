# M2-R-03 共用补值入口试作

2026-12-05 · Programmer。本目录是隔离试作：时长分析、实时试听和离线导出共用一个执行准备函数。公共契约、工程保存规则与 Renderer 都没有改动。

## 共用入口

`probe/prepare.mjs` 的 `prepareExecution(graph, definitions, { purpose, rules })` 是唯一入口：

1. 只匹配 `rules` 里登记的精确模块版本。当前只有一条：`anae.noise-burst@0.1.0` 的 `duration`。
2. 实例上已经有该参数时不动它，越界值、`null` 与非有限值因此照旧被拒绝。
3. 缺参数时从同一精确版本的 `NodeDefinition` 读取默认值，记录 `{ nodeId, parameterId, value, moduleId, moduleVersion, source: "module-catalog-default" }`。
4. 用派生图构建执行计划，返回 `plan`、`derived`、`fills`；源图的节点、参数、锁、修订号不变。

`probe/engine.mjs` 让三条路径都调用它：`analyze()` 走 `prepareExecution` 后取 `analyzePlanDuration` 与 `analyzePlanExportDuration`；`render()` 调 `createPlanWebAudioRenderer`；`preview()` 调 `createPlanWebAudioPreview`。三条路径拿到的是同一份派生计划。

## 复跑

```text
npm run dev:editor -- --port 5191 --strictPort
# 另开隔离 Chrome：--headless=new --remote-debugging-port=9354 --autoplay-policy=no-user-gesture-required --user-data-dir=<独立目录>
node work/m2-r-fill-entry/probe/run-node.mjs
node work/m2-r-fill-entry/probe/run-chrome.mjs
```

`run-node.mjs` 写 `projects/` 下的工程文件、`results/node-checks.json` 与 24 项自检；`run-chrome.mjs` 写 4 份 WAV、`results/renders.json` 与 6 项等价检查。两个脚本全部通过时以 0 退出。Chrome 需要允许自动播放，否则实时试听起不来。

## 打开旧工程与三条路径

固定图、节点 `burst`、种子 31415、48 kHz 单声道、1 秒导出窗口、0.4 秒试听、监听增益 0.05。

| 用例 | 打开 | 补值 | 时长分析 | 离线导出 | 实时试听 |
| --- | --- | --- | --- | --- | --- |
| 漏填 `duration` | 通过 | 0.018，来源 `module-catalog-default` | finite 0.018 | 48,000 帧，峰值 0.23264，最后非零第 856 帧 | 启动、停止、清理均正常 |
| 显式 0.018 秒 | 通过 | 无 | finite 0.018 | 与漏填版逐字节相同 | 正常 |
| 显式 0.06 秒 | 通过 | 无 | finite 0.06 | 48,000 帧，峰值 0.51752；与上轮探针的 `explicit-valid.wav` 逐字节相同 | 正常 |
| 漏填且节点与层已锁定 | 通过 | 0.018 | finite 0.018 | 与显式 0.018 逐字节相同 | 正常 |

试听记录：上下文进入 `running`，`currentTime` 从 0 走到约 0.17 秒后调用 `stop()`，会话以 `finished.ok` 结束，随后 `context.close()`，状态从 `running` 变为 `closed`。四份 WAV 都来自 48 kHz 单声道 1 秒请求。

原图与修订：四例的源图 JSON 逐字节不变，源修订号与派生修订号都是 0，撤销／命令记录长度保持 0。锁定用例的节点锁与层锁在源图和派生计划快照里都保留。

## 拒绝的输入

| 输入 | 结果 |
| --- | --- |
| `duration: 0.004`（越界） | 工程打开即拒绝：`INVALID_GRAPH · Parameter burst.duration is invalid or outside its range.` |
| `duration: null` | 打开即拒绝：节点参数结构无效 |
| `NaN`、`Infinity`（内存对象） | `prepareExecution` 被计划校验拒绝：`INVALID_GRAPH`；不补值 |
| `anae.noise-burst@0.2.0`（未知版本） | 打开即拒绝 `UNKNOWN_MODULE`；补值规则按精确版本匹配，不生效 |
| `anae.nope@0.1.0`（未知模块） | 打开即拒绝 `UNKNOWN_MODULE`；不补值 |

## 保存语义对照

| 检查 | 保留原文件写法（试作默认） | 用户显式保存时写实 |
| --- | --- | --- |
| 源文件 | 不变，仍无 `duration` | 增加 `duration: 0.018` |
| 修订号 | 0 | 试作按派生图保存仍是 0；正式实现应走一次提交或标记为迁移 |
| 本宿主再次打开 | 每次执行前补值 | 不再补值，分析 0.018 |
| 不支持补值的宿主 | 能打开，分析／渲染报 `INVALID_GRAPH` | 能打开，分析与渲染正常 |
| 用户文件 | 不被改写 | 被改写，需要可见记录 |
| 长期代价 | 跨宿主行为长期不一致 | 一次性改写；修订与迁移策略要评审 |

试作默认保留原文件，只有用户显式保存时才把补值写实。这与上轮验收的结论一致：只有被认可的迁移或显式保存才可写实。若以后要把写实自动化，需要先决定修订号处理与用户可见记录。

## 文件

| 路径 | 内容 |
| --- | --- |
| `probe/prepare.mjs` | 共用执行准备函数与唯一的补值规则 |
| `probe/engine.mjs` | 分析、试听、导出共用入口的实现与读数记录 |
| `probe/cases.mjs` | 固定图与十档用例 |
| `probe/run-node.mjs` | 工程文件生成、打开与分析、保存语义与 24 项自检 |
| `probe/run-chrome.mjs` | 实际导出、试听、WAV 比较与 6 项等价检查 |
| `projects/` | 8 份工程文件（含无效输入） |
| `results/` | 4 份 WAV、`node-checks.json`、`renders.json` 与运行日志 |

## 未覆盖

- 只登记了 `anae.noise-burst@0.1.0` 的一条规则。其它模块、第三方插件与子图内节点的补值需要独立证据。
- 试听只验证了启动、停止与上下文关闭，没有测量听感或电平。
- 正式接入的位置（编辑器入口、Core 或 SDK）、修订号处理与写实策略留给评审。