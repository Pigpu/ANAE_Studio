# M2.5-10i 三入口验收可信度与资产一致性

2026-12-13 · Programmer 自测 · 状态：Programmer 自测通过，等待 Tech Leader 独立复验

本轮依据 [M2.5-10f/10g 独立复验](m2-5-10fg-review.md) 执行。证据在
`work/m2-5-closeout/10i/`。

## 1. 原验收工具的问题

| 问题 | 位置 | 后果 |
| --- | --- | --- |
| `revisionEqual` 只比较 `graphRevision` | `scripts/verify-three-entry-ui.py` | 定义修订语义没有被检查 |
| `definitionRevisionSemantic.studioSession` 取自 `graph.revision` | 同上 | 把图修订当成定义修订，A–F 显示 2/0/0、G 显示 9/0/0，仍判通过 |
| 浏览器没有保留真实 `definitionRevision` | `scripts/browser-verify.mjs` | 无法判断会话内变化与重开重置 |
| 资产只比较 `assetId`、`name`、`mimeType` | 同上 | 同 id 不同内容也会通过 |
| 缺少证据时静默缩小比较范围 | 同上 | 少一个入口仍可能显示成功 |

修复前的结果无法证明定义修订语义正确，也不能据此判断工程损坏；同时资产内容一致没有证据。

## 2. 修订语义与断言

依据契约（[core-sdk](../contracts/core-sdk.md)、[anae-http-api](../contracts/anae-http-api.md)）：

- `graphRevision`：随 v4 工程持久化；同一文件被 Studio、HTTP、SDK 重新打开时相同。
- `definitionRevision`：会话内状态；定义/文档编辑时递增，重新打开归 0，不写入工程文件。

验收工具把七个阶段分开记录：Studio 初始工程 → 编辑后 → 保存前 → 保存后 → HTTP 重开 → SDK 重开
→ 再次编辑。每组工程独立断言：

| 检查 | 断言 |
| --- | --- |
| `graphRevision` | Studio 编辑会话、Studio 重开会话、HTTP、SDK、保存文件五处相同 |
| `definitionRevision` | 重开的 Studio/HTTP/SDK 都是 0（合法重置）；Studio 编辑会话的值单独记录，不参与相等比较 |
| `definitionRevisionPersisted` | 保存的 v4 文件不包含 `definitionRevision` |
| 会话身份 | 记录 `sessionId` 与 `projectPath`，区分会话身份与持久化工程语义 |

缺少必需证据时报告 `MISSING` 并判失败，不再缩小比较范围。

## 3. 资产内容比较

资产按内容寻址（`assetId` 是 PCM 字节的 SHA-256）。验收工具对每个入口计算：

- `assetId`、`name`、`mimeType`；
- 解码后的字节数 `bytesLength`；
- 解码后字节的 SHA-256 `contentSha256`（浏览器用 `crypto.subtle`，Python 用 `hashlib`）；
- 重复 ID 检测；
- 引用关系：`sampleBindings` 与子图定义内部采样槽指向的 `assetId` 必须存在；
- 缺失资产：某个入口没有资产而其他入口有时判失败。

保存文件的资产从 v4 文件的 base64 字节重新解码计算，不依赖 `assetId` 自证。比较不使用文件路径或
名称作为内容证据。

## 4. 反例测试

验收逻辑抽到 `scripts/three_entry_checks.py`，反例测试在
`tests/verification/test_three_entry_checks.py`（16 项，全部通过）：

| 编号 | 人为构造的错误 | 结果 |
| --- | --- | --- |
| I01 | 定义修订取错字段（用图修订冒充） | 检测到 |
| I02 | 图修订被篡改 | 检测到 |
| I03 | 定义修订缺失 | 检测到 |
| I04 | 子图定义内容被修改 | 检测到 |
| I05 | 节点参数被修改 | 检测到 |
| I06 | 布局被修改 | 检测到 |
| I07 | 资产 ID 相同但内容替换 | 检测到 |
| I08 | 资产名称相同但内容不同 | 检测到 |
| I09 | 资产丢失 | 检测到 |
| I10 | 资产引用失效 | 检测到 |
| I11 | WAV 内容不同 | 检测到 |
| I12 | 必需证据缺失 | 检测到（`MISSING`） |
| I13 | 会话修订号合法重置 | 正常通过 |
| I14 | 空资产、无子图工程 | 正常通过 |

另有两条基础断言：完整合法记录必须通过；汇总结果在任一工程失败时返回失败并给出失败项列表
（`summarise()` 的 `ok` 为假，验收脚本据此返回非零退出码）。

## 5. 七组真实 Studio 三入口结果

`scripts/verify-three-entry-ui.py` 重新执行：真实 Studio 打开、改参数、保存、导出、关闭、重开；
再用全新 HTTP 服务与全新 SDK 打开同一文件；最后用共享检查函数比较。结果在
`work/m2-5-closeout/10i/three-entry/results.json`，每组工程的完整记录在
`work/m2-5-closeout/10i/three-entry/<工程>.record.json`。

| 工程 | 图 | 定义 | 布局 | 元数据 | 资产 | 图修订 | 定义修订 | 渲染 | 保存文件 | 编辑生效 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A-plain | PASS | PASS | PASS | PASS | PASS | 2 | 重开归 0 | PASS | PASS | PASS |
| B-filter-modulation | PASS | PASS | PASS | PASS | PASS | 2 | 重开归 0 | PASS | PASS | PASS |
| C-layers-mix | PASS | PASS | PASS | PASS | PASS | 2 | 重开归 0 | PASS | PASS | PASS |
| D-timeline-envelope | PASS | PASS | PASS | PASS | PASS | 2 | 重开归 0 | PASS | PASS | PASS |
| E-subgraph-instances | PASS | PASS | PASS | PASS | PASS | 2 | 重开归 0 | PASS | PASS | PASS |
| F-embedded-sample | PASS | PASS | PASS | PASS | PASS | 2 | 重开归 0 | PASS | PASS | PASS |
| G-subgraph-sample | PASS | PASS | PASS | PASS | PASS | 9 | 重开归 0 | PASS | PASS | PASS |

要点：

- A–F 的保存文件图修订为 2（初始 1 + 一次 UI 参数编辑）；G 沿用 v4 样例的 9；三入口与文件一致。
- 重开的 Studio/HTTP/SDK 定义修订都是 0；Studio 编辑会话的值在 `record.json` 的
  `studioEdited.sessionRevision.definitionRevision` 单独记录。
- F、G 各有一个资产，四类入口（Studio 编辑、Studio 重开、HTTP、SDK）与保存文件按 id、名称、MIME、
  字节数与内容 SHA-256 完全一致；其余工程无资产。
- 每组下载 WAV 的 SHA-256 与 Studio 导出、HTTP 渲染、SDK 渲染相同（A–F 24,044 字节单声道 0.25 s；
  G 96,044 字节立体声 0.5 s）。

## 6. 音频质量补充检查

`scripts/analyze-render-quality.py` 对七组保存工程按 Studio 导出画像重新渲染，读取浮点输出并解码
int16 WAV（`work/m2-5-closeout/10i/audio/quality.json`）：

| 工程 | 浮点峰值 | 浮点满幅样本 | 最长满幅连续 | RMS dBFS | DC 偏移 | WAV 绝对峰值 | WAV 满幅样本 |
| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| A-plain | 0.300 | 0 | 0 | −13.66 | 0.00003 | 9,830 | 0 |
| B-filter-modulation | 0.065 | 0 | 0 | −35.21 | −0.0004 | 2,209 | 0 |
| C-layers-mix | **2.171** | 4,326 | 56 | −0.14 | 0.0129 | **32,768** | 17,982 |
| D-timeline-envelope | 1.000 | 0 | 0 | −5.24 | −0.0031 | 32,768 | 27 |
| E-subgraph-instances | **1.188** | 1,285 | 29 | −4.65 | 0.00006 | **32,768** | 5,342 |
| F-embedded-sample | 0.195 | 0 | 0 | −20.60 | 0.0003 | 6,389 | 0 |
| G-subgraph-sample | 0.920 | 0 | 0 | −17.91 | ≈0 | 30,162 | 0 |

结论：

- **C、E 属于测试工程的增益设计**：C 是三条声层直接进入 mixer，单层峰值约 0.7，相加后浮点峰值
  2.17；E 是两个 0.6 增益的子图实例相加，浮点峰值 1.19。引擎浮点管线保留超过 1.0 的余量（没有在
  DSP 内限幅），导出为 int16 时在 PCM 边界被截断，因此 WAV 出现满幅样本与连续满幅段（C 最长 56 个
  样本）。这是“用户把多层热信号直接相加”的工程参数问题，不是合成器/滤波器缺陷；本轮不引入
  Limiter，也不降低测试音量来掩盖。
- **D 属于整数 PCM 量化边界**：浮点峰值 1.000、浮点满幅样本 0，说明没有超过 1.0 的削波；导出时
  负半周的 −1.0 会映射到 int16 的 −32768（绝对峰值 32,768），27 个满幅样本是正弦峰值本身，不是
  失真平台。TL 之前看到的 32768 来自这里。
- 其余工程没有满幅样本、没有非有限值、DC 偏移都在 0.02 以内、确定性渲染两次 WAV SHA 相同。
- 程序化指标不能替代听感；真实声卡试听仍在人工清单中。

## 7. 兼容性与限制

- 验收工具本身改动不影响产品契约；`scripts/verify-three-entry-ui.py` 的命令行接口与输出目录结构
  保持（`--out`、`results.json`、`browser/`、`sessions/`）。
- 浏览器 harness 增加 `definitionRevision`、`projectPath` 字段，仅用于测试读取，不改变产品行为。
- 保存工程与下载 WAV 仍通过真实 Studio 菜单；系统文件对话框与真实声卡听感仍未自动验证。
- 音频“满幅”判定使用浮点与 int16 两套指标；对 G 这类立体声工程按 Studio 导出画像渲染。

## 8. 遗留风险

1. 七组工程的 C、E 是刻意设计的热信号，若后续把它当作“音质样例”，应先做增益分配；这属于测试
   素材设计，已在本报告说明。
2. 真实声卡听感与系统对话框仍需人工验收。
3. 验收工具依赖浏览器页面里的公开客户端读取快照；如果未来 Studio 改成不同的会话模型，工具需要
   同步调整（工具已把读取集中在一处）。
