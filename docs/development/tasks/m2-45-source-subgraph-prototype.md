# M2-45 · 用同一份能量脉冲子图渲染两个调用点

- **负责人** Developer A。
- **依赖** M2-44b 自测通过。
- **状态** 双实例音频、标识和直接输出通过 Tech Leader 独立复验。 [复验记录](../../PROGRESS.md#2026-12-03--子图直连宏参数与候选文件独立复验)

## 执行交接

- **目标** 做一份版本化的「能量脉冲」子图，在测试工程里放两个调用点。测试入口把它们展开成现有 SoundGraph，再通过执行计划渲染。
- **范围** `packages/soundgraph/src/` 的包内原型与测试、`tests/fixtures/plan-render/`、本卡和进度。首版是零输入、一个音频输出的声源子图，由正弦、增益及短衰减包络组成。宿主内存样例与定义目录可用试验数据，生产请求和项目文件沿用现有契约。
- **实现** 精确匹配定义 ID 与版本。为两个实例生成稳定、合法且互不冲突的内部节点 ID，把输出与宿主 Mixer 两路正确重连。复用现有图校验和执行计划。返回可定位的缺定义、版本不匹配和非法输出诊断。嵌套、资源绑定及编辑器创建子图暂不在原型范围内。
- **验收** 测试展开两份、重复展开稳定、宿主和定义原件不变、非法引用被拒绝。在真实浏览器把展开图与等价的手动平面图导出，固定设置下比较 WAV，记录执行顺序和样本证据。运行 `npm.cmd test`、`npm.cmd run build`。回退只撤包内原型和用例。

## 2026-12-03 · 实施与验证记录

### 原型定义

- 新增 `packages/soundgraph/src/subgraph.ts`，并从包入口导出 `expandSubgraphs`、`mapSubgraphParameters`、`subgraphParameterOperations` 和定义类型。首版是包内试验入口，没有接入公共 Schema、SDK 或工程文件。
- 能量脉冲定义：`anae.subgraph.energy-pulse@0.1.0`，零输入、一个 `audioOut`；内部正弦 440 Hz 接 0.8 增益，增益包络从 0.8 在 0.12 秒归零。
- 宿主用两个调用节点 `pulse-a`、`pulse-b` 接入 Mixer 的 `in1`、`in2`。展开后内部节点 ID 为 `${调用 ID}::${局部 ID}`，连接 ID 同样加前缀；宿主到 Mixer 的两条线改接到各自的内部输出。
- 展开只产生新数组和新对象，宿主图与定义不被修改；重复展开结果深度相等。缺定义、版本不匹配、非法输出、生成 ID 冲突、给零输入子图接输入都返回可定位诊断。展开末尾复用现有 `validateGraphWithOrder`。

### 自动检查

```powershell
node --test packages/soundgraph/src/index.test.mts
npm.cmd test
npm.cmd run build
```

- SoundGraph 包测试在本项阶段 14 项通过，新增两项覆盖两份展开、稳定 ID、连接重接、宿主与定义不变、缺定义、版本不匹配、非法输出和 ID 冲突；M2-27 后同文件为 16 项。
- 本项阶段 `npm.cmd test` 298 项通过；整批最终复跑 303 项通过，`npm.cmd run build` 通过。
- 未改公共接口或工程格式。

### 真实 WAV 对照

脚本 [`work/m2-45/compare.mjs`](../../../work/m2-45/compare.mjs) 在默认编辑器页面加载测试入口，用展开图和手动平面图分别构建执行计划并渲染 0.5 秒、48 kHz、单声道。

| 图 | 计划顺序 | 帧数 | SHA-256 |
| --- | --- | --- | --- |
| 两份展开 | `pulse-a::osc → pulse-b::osc → pulse-a::amp → pulse-b::amp → mix` | 24,000 | `cb5baeb8…` |
| 手动平面 | `a-osc → b-osc → a-amp → b-amp → mix` | 24,000 | 同左 |

- 两份 WAV 逐字节相同（48,044 字节），说明展开后的拓扑、参数、包络和 Mixer 路由与手动图等价。
- 展开节点列表为 `mix`、`pulse-a::osc`、`pulse-a::amp`、`pulse-b::osc`、`pulse-b::amp`；没有残留子图模块节点，两实例内部编号互不冲突。
- 结果在 [`work/m2-45/result.json`](../../../work/m2-45/result.json)，WAV 在 `work/m2-45/energy-pulse-expanded.wav` 和 `energy-pulse-manual.wav`。

### 已知问题

- 原型只支持零输入声源子图；嵌套、音频输入、素材绑定、编辑器创建入口和正式持久化都不在本项范围。
- 调用节点用 `moduleId`／`moduleVersion` 精确匹配定义；版本目录只存在于测试入口，未进入生产请求。
- 生成 ID 使用 `::` 分隔，当前 SoundGraph ID 没有限制该字符；正式格式评审时要确认允许字符和迁移规则。

### 后续返修

- M2-45b 已把展开 ID 改为符合 0.2.0 Schema 的 `sg-…`／`sgc-…` 稳定映射，并补上单实例直连最终输出。Mixer 用法仍与手动图 WAV 逐字节一致（`cb5baeb8…`），直连用法与手动图一致（`4657792d…`）。本卡表格中的 `::` ID 仅代表当时的原型记录。
