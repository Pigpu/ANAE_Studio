# M3-10 Runtime-aware Authoring 接口草案

2026-12-13 · Programmer · M3-01 附带产出，不实施。依据
[M3 任务卡](tasks/plan/m3.md)、[M3 准入审计](m3-readiness-audit.md) 与当前
Native Engine / Python SDK 能力。本轮不开发 Godot 或 Unity 插件。

M3-10 要交付两种可验收形态：**音效直出**与**程序化音效**。前者输出按选定时长和触发
轨迹渲染的 WAV；后者输出可重复加载的工程、依赖素材、公开接口、示例控制轨迹和预览 WAV，
宿主改变输入后同一实例持续响应。两者共享同一份工程和种子，切换时保留编辑历史。

## 1. 当前能力与缺口

| 能力 | 现状 | M3-10 需要 |
| --- | --- | --- |
| 公开连续参数 | 有范围、单位、可自动化标记 | 运行时可写、平滑时间公开 |
| 离散参数 | 靠范围与整数步长表达 | 枚举/状态描述，越界策略 |
| 外部事件输入 | 子图事件端口与时间线 `trigger` | 运行中外部事件注入与同刻顺序 |
| 状态保持 | 渲染中节点状态跨 block 保持 | 实例级状态、复位、启停 |
| 参数平滑 | 包络可用，无实时参数平滑 API | 连续参数以固定时间常数平滑 |
| 实时参数更新 | 只有离线编辑 | 运行中更新接口 |
| 流式渲染 | 只有整段渲染 | 按 block 连续输出 PCM |
| 实例隔离 | 同一子图多实例参数独立（离线） | 多实例并行、互不影响 |
| 控制轨迹记录 | 无 | 输入时间戳、事件、输出的可复现轨迹 |

结论：M3-10 的前置是运行时接口，而不是再写一份 DSP。先在 SDK 与 Native Engine 之间定义
稳定接口，再验证最小 Godot 场景。

## 2. 接口草案

概念：

- **RuntimeAsset**：一个已保存工程的运行形态，由执行计划和素材构成；
- **RuntimeInstance**：Asset 的一次实例化，拥有独立状态与参数值；
- **RuntimeControl**：一次控制输入（参数值、事件或状态切换）；
- **RuntimeTrace**：按时间记录的输入与输出，用于复验。

建议形状（字段名为草案，实施前评审）：

```text
RuntimeAsset {
  assetId, projectPath, seed, sampleRate, channels,
  parameters: ParameterDescriptor[], events: EventDescriptor[],
  states: StateDescriptor[], previewWavRef, dependencies
}
ParameterDescriptor {
  id, label, unit, kind: "continuous"|"discrete"|"boolean",
  minimum, maximum, default, step?, smoothingSeconds, automatable
}
EventDescriptor {
  id, label, payload: {field: type, unit?, range?}, simultaneousOrder
}
StateDescriptor {
  id, label, transitions: [{to, on: eventId|"reset"}], default
}
RuntimeInstance {
  instanceId, assetId, state, parameterValues, startedAt, seed
  update(control: RuntimeControl)
  renderBlocks(frames) -> PCM frames
  reset()
  dispose()
}
RuntimeControl =
  { kind: "parameter", id, value, atSeconds }
| { kind: "event", id, payload, atSeconds }
| { kind: "state", to, atSeconds }
RuntimeTrace { assetId, seed, sampleRate, controls[], outputSha256, frames }
```

约定：

- 所有时间相对实例开始时刻，单位秒；同一时刻的控制按 `simultaneousOrder` 稳定排序；
- 参数更新不重置节点状态；越界值按声明策略（钳制或拒绝）处理，策略公开；
- 状态切换与参数更新在 block 边界生效，不在渲染中途改图；
- 实例之间不共享可变状态；`reset()` 回到初始状态与默认参数；
- 直出模式用同一 Asset 的固定控制轨迹渲染完整 WAV；程序模式由宿主持续喂控制并读取
  PCM block，两种模式的输出在同一轨迹下应逐字节一致（容差另行冻结）；
- 播放由宿主负责，SDK/服务不打开声卡。

## 3. 三个场景的最小控制面

| 场景 | 公开参数 | 事件 | 状态 |
| --- | --- | --- | --- |
| 脚步 | 材质、速度（m/s）、重量（kg） | `step`（脚、地面、力度）、种子重掷 | `idle` / `walking` |
| 引擎 | RPM、Throttle、Load、温度（可选） | `ignition`、`stop`、`gear` | `off` / `starting` / `idle` / `running` / `stopping` |
| 天气 | 风速（m/s）、降雨强度（0–1） | `thunder`、`gust` | `clear` / `rain` / `storm` |

验收动作见 M3 任务卡表格；三种场景都要求“无事件时静音或合理底噪”“同一实例连续响应”
“重载与释放后无残留”。

## 4. 待项目负责人 / Tech Leader 确认

1. 运行时接口属于公共合同还是 SDK 扩展；新增字段是否需要 Schema 升版（预计不升
   SoundGraph 0.2.0，只加运行形态的封装与文档）。
2. 连续参数更新的目标延迟与 block 大小（建议 128–512 帧、48 kHz，先在 Windows 验证）。
3. 平滑语义：线性、指数还是由模块声明；默认时间常数。
4. 直出与程序两种模式的等价判定口径（逐字节或误差容限）。
5. 最小 Godot 场景使用的版本、导出目标平台与素材许可。

## 5. 不在本轮范围

完整插件、宿主生命周期、性能预算、真实游戏验证、跨平台运行、实时监听设备输出。M6
再做完整引擎集成验证。
