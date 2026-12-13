# M2.5-10k 验收证据完整性与音频统计准确性

2026-12-13 · Programmer 自测 · 状态：Programmer 自测通过，等待 Tech Leader 独立复验

本轮依据 [M2.5-10h/10i 独立复验](m2-5-10hi-review.md)。证据在
`work/m2-5-closeout/10k/`。

## 1. 缺陷与复现

### 10k-01 三入口验收脚本错误通过

用 Tech Leader 的真实 G 记录（旧格式）复现，`10k/before/mutate.log`：删除 Studio 定义修订、
把 Studio 定义修订改成图修订 9、删除 SDK assets、删除 HTTP revision、删除 SDK graph、删除
SDK definitions、删除 SDK metadata，当前脚本都返回 `ok=True`。复现脚本
`10k/repro/mutate-before.py`。

根因：

1. `add_comparison` 过滤缺失项，缺一个入口后比较自动退化为其余入口。
2. 资产与修订循环跳过缺失入口。
3. `definitionRevisionSession` 只记录数值，不验证来源与变化。
4. 只检查“有没有字段”，不检查类型、空集合与缺失的区别。
5. 汇总只看各工程 `ok`，不校验工程数量、重名与空结果，CLI 也没有稳定的非零退出码。

### 10k-02 音频统计窗口与渲染参数

`scripts/analyze-render-quality.py` 把高层 `duration` 直接传给底层 `Session.render`；底层只识别
`durationSeconds`，未知键被静默忽略，按默认 1.0 s 渲染。结果浮点指标来自 0.25 s（12000 帧），
整数 WAV 指标来自 1.0 s（48000 帧）。复现日志 `10k/before/audio-window.log`：

| 工程 | 高层帧数 | 底层 `duration` 帧数 | 底层 `durationSeconds` 帧数 |
| --- | ---: | ---: | ---: |
| A–F | 12000 | 48000 | 12000 |
| G | 24000 | 48000 | 24000 |

按旧口径 `abs(sample) >= 32767`，旧脚本报 C 17982、D 27、E 5342；正确窗口应为 4326、27、1285。

## 2. 10k-01 修复设计

### 2.1 证据结构先于内容比较

每个工程记录按入口定义必需字段与类型，先运行 `validate_evidence`：

- Studio 会话：`studioOpened`、`studioEdited`、`studioBeforeSave`、`studioReopened`，各含
  `sessionRevision{graphRevision,definitionRevision}`、graph、definitions、definitionLayouts、
  metadata、assets、wavSha256、frames、channels。
- 重开入口：`http`、`sdk`，用 `revision{graphId,graphRevision,definitionRevision}`。
- 保存工程：`saved{sha256,pageSha256,bytes,project,revision,assets}`。
- 下载 WAV：`download{sha256,bytes,path}`。
- 场景声明：`editKind`（`graph-command`/`document-edit`）、`expectedDefinitionEdits`、`options`、
  `edit`。

字段不存在、为 null、类型错误、资产摘要非法都记为 `MISSING` 并带上具体路径，例如
`sdk.graph missing`、`http.revision missing`、
`studioEdited.sessionRevision.definitionRevision missing or invalid`。缺必需证据时不再执行会退化的
比较，直接判失败。

### 2.2 每项比较声明预期入口

graph、definitions、definitionLayouts、metadata、assets、graphRevision、render 都要求四个入口
同时存在后再比较；任何一项缺失就是该项 `MISSING`，不会退化成三个入口通过。保存文件单独检查：

- v4 文件格式与版本；
- Studio 报告的文件摘要与磁盘摘要一致；
- 图内容、元数据、资产内容与四个入口一致；
- 定义以 `id@version` 身份一致（v4 文件存的是紧凑记录，展开形态由两个独立重开入口验证）；
- 文件不持久化 `definitionRevision`。

### 2.3 Definition Revision 语义

按阶段采集并分别断言：

| 阶段 | 断言 |
| --- | --- |
| Studio 打开（重开后） | `definitionRevision == 0` |
| Studio 编辑后 | `definitionRevision == expectedDefinitionEdits`（参数命令为 0，文档编辑为 1） |
| Studio 保存后 | 记录会话修订，不参与持久化比较 |
| Studio/HTTP/SDK 重新打开 | 全部为 0（合法重置） |
| 保存文件 | 不含 `definitionRevision` |
| 图修订 | 四入口与文件一致；图内 `revision` 与会话 `graphRevision` 一致；一次编辑只前进 1 |

`expectedDefinitionEdits` 由场景的操作类型给出，不写死某个工程的具体数字。这样把
“Studio 定义修订取成了图修订”与“定义真的改了但修订没变”都能区分；graph 与 definition 修订
合法相等时也能通过（K03）。

新增 `H-definition-change` 专项工程：两个节点在 Studio 里真实执行“从选中创建子图”，产生一次
文档编辑（definition.put + graph command + layout）。会话定义修订从 0 变 1，保存并重开后三个入口
都回到 0，证明修订语义来自真实操作而非硬编码。

### 2.4 资产内容

资产按 `assetId`、名称、MIME、解码字节数、解码字节 SHA-256 比较；检查重复 ID、引用解析、
摘要格式。Studio 页面用 `crypto.subtle` 计算解码字节摘要，HTTP/SDK 与保存文件用 Python
`hashlib` 从 base64 重新解码计算，不依赖名称或路径。空资产集合合法（K12），缺少 `assets`
字段判 `MISSING`（K07）。

### 2.5 汇总与退出码

`summarise` 校验：结果非空、工程名不重复、预期工程齐全、每个工程的必需检查通过。
`verify-three-entry-ui.py` 用 `exit_code` 返回 0/1；新增 `--records-only` 模式可对已有记录重跑
同一套检查，用于反例与快速复验。任何必需检查 FAIL/MISSING、工程缺失、重名、空结果、CLI 运行
失败都返回非零。

## 3. 10k-02 修复设计

- 新增 `scripts/wav_metrics.py`：按 RIFF 块遍历解析 WAV（支持 data 前的 LIST 等额外块），
  给出帧数、声道、采样率、时长、采样点；PCM16 指标包含正满幅（`>= 32767`）、负满幅
  （`== -32768`）、旧口径 `abs >= 32767`、比例、连续满幅长度（整体与每声道）、RMS、DC、静音。
  浮点指标包含 `|x| > 1`、`|x| == 1`、非有限值、每声道连续满幅。
- `analyze-render-quality.py` 改为：读取本轮真实 Studio 下载的 WAV（每个工程独立命名副本），
  解析并校验帧数/声道；用记录里的 `durationSeconds`、`sampleRate`、`channels`、`blockFrames`、
  `seed` 通过 SDK 独立渲染；比较下载与独立渲染的 SHA-256、帧数、声道；浮点指标来自同一次渲染
  的 samples，帧数与 WAV 一致；两次渲染 SHA 相同才算确定性通过。
- 渲染参数来源：三入口记录里的 `options`，由 Studio 导出画像决定（单声道 0.25 s / 立体声 0.5 s，
  48 kHz，128 帧/块，工程 seed），不再按节点类型猜。

### 帧数与统计对照（真实下载）

| 工程 | 下载帧数 | 独立渲染帧数 | 声道 | SHA 一致 | 旧口径满幅 | 正满幅 | 负满幅 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| A-plain | 12000 | 12000 | 1 | 是 | 0 | 0 | 0 |
| B-filter-modulation | 12000 | 12000 | 1 | 是 | 0 | 0 | 0 |
| C-layers-mix | 12000 | 12000 | 1 | 是 | 4326 | 2184 | 2142 |
| D-timeline-envelope | 12000 | 12000 | 1 | 是 | 27 | 6 | 11 |
| E-subgraph-instances | 12000 | 12000 | 1 | 是 | 1285 | 643 | 642 |
| F-embedded-sample | 12000 | 12000 | 1 | 是 | 0 | 0 | 0 |
| G-subgraph-sample | 24000 | 24000 | 2 | 是 | 0 | 0 | 0 |
| H-definition-change | 12000 | 12000 | 1 | 是 | 0 | 0 | 0 |

旧脚本口径（17982/27/5342）来自 48000 帧窗口，与正确窗口不可比；修复后 C/E 的旧口径值等于
正负满幅之和（4326、1285），D 为 27。

### C、D、E 专项结论

- C：三条声层直接进 mixer，单层峰值约 0.7，相加后浮点峰值 2.171；浮点超幅样本 4326，
  PCM16 连续满幅最长 56 个采样点。属于测试工程的混音增益设计，不是渲染器错误。
- E：两个 0.6 增益的子图实例相加，浮点峰值 1.188，浮点超幅 1285，连续满幅最长 29。同属测试
  工程增益设计。
- D：浮点峰值 1.000、浮点超幅 0，PCM16 正/负满幅 6/11、连续满幅最长 1。这是 −1.0 映射到
  int16 −32768 的量化边界，没有预削波平台。
- 未给任何工程加 Limiter、未改全局输出增益、未改混音语义、未自动归一化、未降低测试素材音量。

## 4. Tech Leader 七项错误通过反例的修复结果

用本轮真实 G 记录复跑同一组修改（`10k/repro/mutate-after.py`，日志 `10k/after/mutate.log`）：

| 反例 | 修复后 |
| --- | --- |
| 删除 Studio definitionRevision | DETECTED（`evidence`：`studioEdited.sessionRevision.definitionRevision missing or invalid`） |
| Studio definitionRevision 改为 graphRevision 9 | DETECTED（`definitionRevisionSession`） |
| 删除 SDK assets | DETECTED（`evidence`：`sdk.assets missing`） |
| 删除 HTTP revision | DETECTED（`evidence`：`http.revision missing`） |
| 删除 SDK graph | DETECTED（`evidence`：`sdk.graph missing`） |
| 删除 SDK definitions | DETECTED（`evidence`：`sdk.definitions missing`） |
| 删除 SDK metadata | DETECTED（`evidence`：`sdk.metadata missing`） |

所有反例的汇总 `ok=False`，`--records-only` 退出码为 1。

## 5. 反例测试

`tests/verification/test_three_entry_checks.py`（K01–K21）与
`tests/verification/test_audio_metrics.py`（K22–K30）覆盖：

- K01 定义修订缺失、K02 取错字段、K03 合法相等、K04 定义改了修订没变；
- K05–K11 各入口必需证据缺失；K12/K13 合法空资产/空定义；K14/K15 null 与类型错误；
- K16 摘要缺失/非法、K17 内容替换；K18 工程数不足、K19 重名、K20 空结果、K21 CLI 退出码；
- K22–K25 时长/帧数/声道/哈希不一致；K26 正负满幅边界；K27 多声道连续满幅；
- K28 非有限浮点；K29 带额外块的 WAV；K30 真实 Studio 下载与独立渲染一致。

固定夹具之外，真实记录测试读取 `work/m2-5-closeout/10k/three-entry/*.record.json`，8 个工程全部
通过；没有真实证据时测试明确 skip，不伪造通过。

## 6. 八组真实 Studio 三入口结果

`scripts/verify-three-entry-ui.py --out work/m2-5-closeout/10k/three-entry`：7 个基准工程加
`H-definition-change`，全部通过，结果在 `three-entry/results.json`，每组完整记录在
`three-entry/<工程>.record.json`。

| 工程 | 图 | 定义 | 布局 | 元数据 | 资产 | 图修订 | 定义修订 | 渲染 | 保存文件 | 编辑 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A–G | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS |
| H-definition-change | PASS | PASS | PASS | PASS | PASS | PASS | 会话 1 / 重开 0 | PASS | PASS | PASS（真实子图创建） |

## 7. 兼容性与未验证事项

- 验收工具与音频脚本的改动不影响产品契约；`verify-three-entry-ui.py` 保留 `--out`，新增可选的
  `--records-only`。
- 浏览器 harness 增加 `syncState`、`definitionRevision`、下载唯一副本名，仅测试用途。
- 未验证：真实声卡听感、系统文件对话框、远程 CI。音频结论来自 PCM 指标与真实下载文件，
  听感仍需人工确认。
- 已知限制：SDK 底层 `Session.render` 对未知参数仍然静默忽略（本轮按授权只修正分析脚本调用）。
  已在 10k 报告登记，建议后续在 SDK 层增加参数校验；未擅自改变公共行为。

## 8. 证据

| 路径 | 内容 |
| --- | --- |
| `work/m2-5-closeout/10k/before/` | 误判复现、音频窗口复现 |
| `work/m2-5-closeout/10k/after/` | 七项反例检测结果 |
| `work/m2-5-closeout/10k/three-entry/` | 八组真实 UI 三入口记录、下载 WAV、保存工程 |
| `work/m2-5-closeout/10k/audio/quality.json` | 真实下载的帧数、声道、哈希与全部指标 |
| `work/m2-5-closeout/10k/logs/` | 验收、音频与反例日志 |
