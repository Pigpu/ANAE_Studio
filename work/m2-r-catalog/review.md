# M2-R-02 首轮独立验收

2026-12-05 · 功能分支 `agent-real-model-validation` · 基线 `a04c505`。音频和已有兼容用例通过，目录数据及查询结论退回 M2-R-02b。

## 实测

- 隔离 Chrome 158.0.8127.108、48 kHz 单声道离线渲染 8 组。8 份 WAV 与交付逐字节一致，其中增益白噪声的 48,000 帧与 M2-R-01 基线相同。18／60／80 ms 短脉冲都在指定时间内结束。 [实测结果](../m2-r-catalog-review/results/results.json) · [独立比对](../m2-r-catalog-review/independent-check.json)
- 12 项隔离 TS 测试、6 项 Python 记录测试、原型类型检查通过。494 项 Node 测试、11 项契约测试、契约类型检查和编辑器构建通过。构建有既有包体积提示。
- 三个失败图的结果与交付相同。短脉冲未写 `duration` 的图能打开，离线渲染返回 `INVALID_GRAPH`。显式传入 0.018 秒会发声。缺模块与错版本继续复用 `UNKNOWN_MODULE`，由新目录查询区分。 [失败结果](../m2-r-catalog-review/failures/failure-cases.json)

## 返修

1. **把验证结果绑到实际测量的范围。** 给现有白噪声记录增加一项 `{ id: "unmeasured-backend", status: "verified" }`，继续使用原来的 Web Audio 测量。通过 `createBehaviorRegistry` 后查询该后端，原型返回 `verified`。原型只检查同一模块记录是否有一条实测。证据须与查询的后端和测量模式关联，记录采样率、声道等实际范围。运行 `node work/m2-r-catalog-review/check-backend-evidence.mjs` 可复现断言失败。 [复现脚本](../m2-r-catalog-review/check-backend-evidence.mjs) · [查询实现](prototype/behavior-catalog.ts)
2. **订正行为数据。** 种子列表的第三项为噪声颜色，两种声音都用 `white`。同步 TS、Schema 和样例。短脉冲是随机波形乘以二次衰减包络，0.018 秒是要显式写入的建议值。模块输出界限、窗口淡入淡出与实际峰值分别说明。3 秒白噪声实测峰值为 0.25。 [行为记录](prototype/descriptions.ts) · [Renderer](../../packages/renderer-webaudio/src/index.ts)

## 接口评审建议

| 议题 | Tech Leader 建议 |
| --- | --- |
| D1 字段位置 | 首轮用由宿主维护的独立目录，按精确模块、版本、后端查询。 |
| D2 查询入口 | SDK 提供独立查询，沿用现有 Core 查询和图校验。 |
| D3 插件自报 | 保留自报说明，标明未独立验证。可信宿主负责验证状态。 |
| D4 证据载荷 | 公开结果提供证据 ID 与适用范围。仓库路径、JSON 字段和值留在测试记录。 |
| D5 状态 | 保留五种结果，并用原因区分未登记、范围未覆盖和没有匹配证据。 |
| D6 缺失表示 | 沿用现有 `describeModule` 返回形状，由独立查询报告是否有行为记录。 |

上述为评审建议，A、B 尚未确认。M2-R-01 的 Developer B 独立复跑仍待完成。短脉冲缺参数的行为交给 M1／M2-R-03 另行处理。
