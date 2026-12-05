# M2-R-02b 独立复验

2026-12-05 · 功能分支 `agent-real-model-validation` · 复验基线 `a04c505`。隔离目录切片通过，正式 SDK 接入按 M2-R 前置条件与 A、B 评审推进。

- 上次的失败探针现在通过。Web Audio 离线 48 kHz 单声道返回已验证。未测后端、实时模式、44.1 kHz 和立体声均返回未验证。种子字段与 Renderer 一致，短脉冲的 0.018 秒是需显式填入的建议值。 [独立检查](../m2-r-catalog-review-b/independent-check.json) · [失败探针](../m2-r-catalog-review/check-backend-evidence.mjs)
- 隔离 Chrome 158.0.8127.108 复验 8 组离线音频。WAV 与本轮交付及上轮独立实测逐字节相同。白噪声与 M2-R-01 的 48,000 帧完全一致。3 个失败图仍复现，缺少时长的短脉冲交由后续执行对照处理。 [独立渲染](../m2-r-catalog-review-b/results/results.json) · [失败结果](../m2-r-catalog-review-b/failures/failure-cases.json)
- 17 项 TypeScript、8 项 Python、原型类型检查、494 项 Node、11 项 Python 契约、契约类型检查与编辑器构建通过。构建有既有包体积提示。

本轮实测范围为上述两个噪声源的单声道离线渲染。正式契约与发声实现无本轮改动。
