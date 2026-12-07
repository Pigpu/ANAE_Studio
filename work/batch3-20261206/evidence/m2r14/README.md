# M2-R-14 公共子图 SDK 与能力目录 · 证据

2026-12-06 · Programmer 候选实现证据（本机无 git 可执行文件；未提交、未推送）。

- 工作区：`work/anae-batch3-20261206`（分支 `soundgraph`，基线 `faf624b9d0ac444f3c67ce5439b4658a795643cd`）
- 实现卡：`task-19` / M2-R-14（候选实现、独立消费者、证据）；`task-23` / M2-R-14a（旧定义形状兼容）；
  `task-25` / M2-R-14c（默认另存保留旧定义格式，见 §8）+ M2-R-10a（`definitionLayouts` 字段，见 §9）
- 公共入口：`packages/sdk/src/index.ts` 导出 `subgraph-types / subgraph-authoring / subgraph-document / project-v4 / subgraph-query / module-discovery / wav-decode / subgraph-workspace`
- 独立消费者：`examples/subgraph-sdk/`（只 import `packages/*` 公共入口，不 import `apps/*`）
- 提案：`work/batch3-20261206/proposals/m2-r-14-public-subgraph-sdk.md`
- 未修改 `apps/anae-editor`；未改 `docs/STATUS/PROGRESS` 与任务卡（lead 汇总）

## 0. 复跑顺序（仓库根目录）

```powershell
# 1) 独立消费者：程序化重建 A–I 代表图，写 v4/graph+catalog/render input/事件轨迹
node examples/subgraph-sdk/build.ts

# 2) 由消费者输出生成 Chrome 渲染任务（绝对路径 + 证据输出目录）
node work/batch3-20261206/tools/build-m2r14-evidence.mts

# 3) 真实 Chrome 离线 WAV（Chrome 158.0.8127.108，48 kHz 单声道，隔离页面）
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14/render-input.json

# 4) WAV 分析与对照（写 wav-analysis.json；allPassed 时退出 0）
node work/batch3-20261206/tools/analyze-m2r14.mts

# 5) 公共 SDK 专项测试（仅 import packages 公共入口）
node --test --test-isolation=none tests/anae-editor/public-subgraph-sdk.test.ts

# 6) M2-R-14c：默认另存保留旧定义格式（固定旧读者、展开图/素材、Chrome 对照）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
node work/batch3-20261206/tools/m2r14c-preserve.mts
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14c/render-input.json
node work/batch3-20261206/tools/analyze-m2r14c.mts

# 7) M2-R-10a：definitionLayouts 字段与旧读者
node work/batch3-20261206/tools/m2r10a-definition-layouts.mts

# 6) M2-R-14a 旧定义 v4 兼容矩阵 + round-trip 工程（公共读、app reader/展开对照）
node work/batch3-20261206/tools/m2r14a-compat.mts

# 7) legacy 0.1.0 工程 Chrome formal 渲染对照（原文件 vs 公共读→写文件）
node work/m2-r-07-09/tools/render.mjs work/batch3-20261206/evidence/m2r14/compat/render-input.json
node work/batch3-20261206/tools/analyze-m2r14a.mts
```

实际读数：`render.mjs` 退出 0；`analyze-m2r14.mts` 退出 0 且 `allPassed: true`；14c 固定读者矩阵 12/12、
Chrome 对照 8/8 对 sha 相同（`m2r14c/wav-analysis.json` allPassed）；10a 旧读者实测通过；
`m2r14a-compat.mts` 退出 0（8/8 夹具）；`analyze-m2r14a.mts` 退出 0（2/2 对 WAV 相同）；
`build.ts` 退出 0；专项测试 35/35 通过。全量回归见交付说明（Node 695、Python 11、契约 TS、`vue-tsc`、`build:editor` 全部 0）。

## 1. 文件

| 文件 | 内容 |
| --- | --- |
| `render-input.json` | 21 个渲染任务（15 trial + 6 formal），路径指向消费者输出 |
| `wav/` | 21 份 Chrome 实际渲染 WAV + `results.json`（sha256、帧数、peak、RMS、引擎证据） |
| `wav-analysis.json` | 180 项检查（180 通过 / 0 失败）、逐用例 sha256/peak/RMS、失败样例 |
| `compat/` | M2-R-14a：8 个真实 v4 夹具的兼容矩阵（`compat-matrix.json`）、round-trip 工程（`inputs/`）、Chrome formal 对照 WAV 与分析（`wav/`、`wav-analysis.json`） |
| `../m2r14c/` | M2-R-14c：11 夹具保留矩阵/固定旧读者/素材与采样对照、8 对 Chrome WAV（见 §8 与 `m2r14c/README.md`） |
| `../m2r10a/` | M2-R-10a：`definitionLayouts` 字段、旧读者接受/丢弃实测（见 §9 与 `m2r10a/README.md`） |
| `../../../../examples/subgraph-sdk/out/` | 消费者输出：21 份 case、graph+catalog、v4 工程、`sdk-report.json`、`event-traces.json`、`render-input.json` |
| `../../../../examples/subgraph-sdk/` | `build.ts`、`fake-context.ts`、说明 |

## 2. Chrome 实际读数（2026-12-06，离线 48 kHz 单声道，`plan` 路径）

21/21 个请求全部渲染成功（无预期拒绝）。下图数值来自 `wav/results.json`：

| 用例 | A–I | 帧 | sha256（前 16） | peak | RMS |
| --- | --- | --- | --- | --- | --- |
| a-source | A | 14400 | `eff98a4fb0d65a5e` | 0.4000 | 0.2778 |
| b-flat | B | 24000 | `ba8e074df04c3571` | 0.4962 | 0.3465 |
| b-wrapped | B | 24000 | `ba8e074df04c3571` | 0.4962 | 0.3465 |
| c-shared-control | C | 24000 | `67ed71aad49b0316` | 0.3000 | 0.1725 |
| c-independent-control | C | 24000 | `67ed71aad49b0316` | 0.3000 | 0.1725 |
| d-flat | D | 24000 | `e2e22edfef2c98cb` | 0.5000 | 0.2874 |
| d-wrapped | D | 24000 | `e2e22edfef2c98cb` | 0.5000 | 0.2874 |
| e-in-flat | E | 21600 | `a9988298b203e6e6` | 0.4000 | 0.2649 |
| e-in-wrapped | E | 21600 | `a9988298b203e6e6` | 0.4000 | 0.2649 |
| e-out-flat | E | 21600 | `a9988298b203e6e6` | 0.4000 | 0.2649 |
| e-out-wrapped | E | 21600 | `a9988298b203e6e6` | 0.4000 | 0.2649 |
| f-flat | F | 14400 | `d9d79eb342ac6a44` | 0.3991 | 0.2450 |
| f-wrapped | F | 14400 | `d9d79eb342ac6a44` | 0.3991 | 0.2450 |
| g-nested | G | 14400 | `222201f397fc73f1` | 0.4000 | 0.2778 |
| g-direct | G | 14400 | `222201f397fc73f1` | 0.4000 | 0.2778 |
| h-sample-combined | H | 21600 | `8cc943fd3388171e` | 0.3662 | 0.2088 |
| h-sample-single | H | 21600 | `df2bb6c0a51842e3` | 0.1831 | 0.1044 |
| i-combined | I | 21600 | `1e8be1f2558aa1b3` | 0.7624 | 0.3952 |
| i-a | I | 21600 | `c1a84ecc39ab951c` | 0.4000 | 0.2795 |
| i-b | I | 21600 | `6b3e11188a8c7b02` | 0.4000 | 0.2795 |
| combined | A,C,D,E,F,G,H | 28800 | `abebadfac3953d62` | 0.1465 | 0.0607 |

## 3. 分析读数（`wav-analysis.json`，180/180 通过）

- **B 效果链**：`b-wrapped == b-flat`（sha256 全同）。封装内部是滤波+失真，混响留在宿主图内，因此展开后节点 ID 不变；
  实测说明：混响 IR 按节点 ID 派生种子，节点 ID 改变会改变 IR（见 §6 未覆盖/限制），所以 B 的字节对照刻意把混响放在封装外。
- **C 共享控制**：共享与独立两种接法的 WAV 相同（同速同深度，音频上不可区分），但查询证据不同：
  `sdk-report.controlObservations.shared` 两条控制连线来自同一 `sourceNodeId: "lfo"`；
  `independent` 两条分别来自 `lfoA`/`lfoB`，目标参数均为 `gain`。调制比检查 5 个窗口 RMS 最大值/最小值 ≥ 1.2。
- **D 控制输出**：`d-wrapped == d-flat`，封装内 LFO 的 control 输出经 call 端口驱动宿主 gain，audio 与平铺逐字节一致。
- **E 双向事件**：`e-in-*`（外部事件 → 子图 gate）与 `e-out-*`（子图内事件源 → 宿主 gate）各 3 份 WAV 逐字节一致；
  前 0.045 s 峰值 < 0.01（事件在 0.05 s），之后非静音。
- **F 多入多出**：`f-wrapped == f-flat`；封装定义 2 输入 / 2 输出，宿主两路经 call 后进 mixer，逐字节一致。
- **G 嵌套**：`g-nested == g-direct`（外层公开参数 `pitch=440` 经嵌套 call 映射到内层 `osc.frequency`，与直接调用内层 `pitch=440` 相同）；
  `sdk-report.queries.combinedInstancePathDepths` 有 2 层实例路径。
- **H 内部采样（v4 formal 读入）**：同一 0.3 s PCM 素材、0.3.0 定义、两个实例进 mixer；`h-sample-combined` 峰值 0.3662，
  `h-sample-single` 峰值 0.1831，比值 **2.000**（两个实例都实际发声）；formal 模式从 v4 文件读入素材。
- **I 实例隔离**：`i-combined` 与 `i-a + i-b` 逐帧相比最大 **1 LSB**（整数 PCM 各自取整），两音 220/330 Hz 的 Goertzel 占比均 > 0.1；
  单实例文件里另一频率占比 < 5%。
- **combined（组合）**：嵌套外层（2 层）→ 内层 voice（0.3.0 内部采样 + control 输入 + event 输入）→ gate；
  事件前静音、0.05 s 后发声，证明音频/控制/事件/嵌套/内部采样组合经公共 SDK 生成、经 v4 读入并实际工作。
- **事件轨迹（Node Fake OfflineAudioContext + 公共 plan renderer）**：`event-traces.json` 记录真实
  `AudioParam.setValueAtTime` 调度：两条 gate 打开事件均在 0.05 s（宿主事件源→子图事件输入、子图事件输出→宿主 gate），
  oscillator 在 0 启动；`allPassed: true`。
- **事务读数（`sdk-report.transactions`）**：新增 0.2.0 定义后旧实例仍为 `0.1.0`；影响分析命中 `["call"]`、0 条 breaking；
  显式升级后实例为 `0.2.0`、图修订 1；过期编辑返回 `REVISION_CONFLICT`；同 editId 重放 `replayed: true`；一步撤销回到图修订 0。
- **统一目录（`sdk-report.catalog`）**：默认 25 个内建定义 + 3 个插件模块；带子图时每条 `id@version` 一条，
  子图条目 `measured.status = "structural"` 且 `evidenceIds` 为空（不冒充实测）。

## 4. A–I 覆盖

| 用例 | 覆盖 | 证据 |
| --- | --- | --- |
| A 声源 | `a-source`, `combined` | 定义内 sine + 公开 `pitch`；无音频输入发声，peak 0.4 |
| B 效果链 | `b-flat`, `b-wrapped` | 滤波+失真+混响链封装后与平铺 sha 相同；尾音随渲染窗口 |
| C 共享控制 | `c-shared-control`, `c-independent-control` | 同源/独立源音频对照 + 查询 `controlObservations` |
| D 控制输出 | `d-flat`, `d-wrapped` | 子图内 LFO control 输出驱动宿主 gain，sha 相同 |
| E 双向事件 | `e-in-*`, `e-out-*`, `combined` | 两个方向各与平铺 sha 相同；WAV 窗口 + Node 调度轨迹 |
| F 多输入多输出 | `f-flat`, `f-wrapped` | 2 in / 2 out 定义与宿主图，sha 相同 |
| G 嵌套 | `g-nested`, `g-direct` | 两层定义，参数跨层映射，sha 相同；查询实例路径深度 2 |
| H 内部采样 | `h-sample-combined`, `h-sample-single` | v4 内嵌 PCM16 素材、两实例发声、峰值比 2.0 |
| I 实例隔离 | `i-combined`, `i-a`, `i-b` | 220/330 Hz 双实例，分路相加最大 1 LSB；参数独立 |
| L 事务/权限 | `sdk-report.transactions` + 专项测试 | 升级不静默改实例、冲突、重放、撤销、锁、原子回滚、草稿预检 |

## 5. 专项测试（`tests/anae-editor/public-subgraph-sdk.test.ts`，35/35）

覆盖：选区封装（端口/内部映射/多入多出/控制事件边界/拒绝样例）、定义编辑与复制、版本升级影响与显式升级、
跨子图接线、嵌套依赖闭包与实例路径、v4 读写往返与旧格式边界、内部采样 alias/content 解析与 handle 注入、
PCM16 WAV 解码与内容标识、统一目录四层与冻结、查询只读、工作区修订冲突/重放/原子回滚/草稿/撤销/锁、
公共 plan renderer 渲染与事件调度轨迹、严格执行准备。测试文件只 import `packages/contracts`、`packages/soundgraph`、
`packages/renderer-webaudio`、`packages/sdk`，不 import `apps/*`。
14a/14c/10a 累计追加 7 项：真实 v4 夹具公共读取与归一、默认写出保留原形状、显式迁移、0.1.0 presentation 编辑、
workspace provenance/layout 透传、definitionLayouts 往返与畸形拒绝、未知字段策略。当前专项 35/35。

## 6. M2-R-14a：已批准 v4 旧定义形状兼容（2026-12-06）

**缺陷**：公共 `parseV4Project` 拒绝有效 v4——(1) 0.1.0 定义用顶层 `output:{nodeId,portId}`、`outputs[]` 无 `source`；
(2) 定义输入 `targets:[{nodeId,portId}]` 被误当公开参数 target 字段表，`portId` 被判未知字段。

**修复**：输入 targets 按端点白名单；输出端口按 schemaVersion 分支（0.1.0 接受冻结端口 + 顶层 output，0.2.0/0.3.0
接受 `source`）；读取后 0.1.0 经 soundgraph `normalizeSubgraphDefinition` 归一到统一 0.2.0 端口视图
（id/version/节点/连线/参数/调用图不变，`output` → `outputs[0].source`），0.2.0/0.3.0 原样保留（0.3.0 的
`samples[]` 与 schemaVersion 保留）。14c 起默认写出**保留未迁移定义的原始形状**（0.1.0 保持 0.1.0 顶层 `output`；
0.2.0/0.3.0 原样），只有显式 `migrateDocumentDefinitions` 才写 0.2.0；targets 一律端点对象；图/布局/名称/绑定/素材不变。

**兼容矩阵**（`compat/compat-matrix.json`，8/8 全过；公共读成功、写出保留原形状、现有 app reader 接受写出、
app 展开图与原文相同、读→写→读逐字段相同）：

| 夹具 | 原定义版本 | 0.1.0 归一 |
| --- | --- | --- |
| `tests/fixtures/handoff/v4-pilot.soundgraph.json` | 0.1.0 | 1 |
| `work/m2-r-07-09/cases/chain-project.json` | 0.2.0（targets 端点） | 0 |
| `work/m2-r-07-09/cases/empty-mixer-project.json` | 0.2.0（targets 端点） | 0 |
| `work/batch2-20261206/evidence/m2r13/inputs/mixed-definitions-v4.json` | 0.2.0 + 0.3.0 | 0 |
| `work/batch2-20261206/evidence/m2r13b/inputs/wrapped-independent-v4.json` | 0.3.0 + samples | 0 |
| `work/batch3-20261206/evidence/m2r10/saved/anae-editor-revision-13-v4.soundgraph.json` | 0.2.0 ×4 | 0 |
| `tests/fixtures/handoff/m2r10-plan-mix-v4.soundgraph.json`（稳定副本；m2r10 saved 会被并行画布重存） | 0.1.0 | 1 |
| `work/batch3-20261206/evidence/m2r10/inputs/minimal-host-sample-v4.json` | 0.2.0 | 0 |

**Chrome formal 渲染对照**（现有 app v4 reader，48 kHz 单声道，退出 0，`compat/wav-analysis.json` allPassed）：

| pair | 原文 sha256 | round-trip sha256 | 帧 | peak |
| --- | --- | --- | --- | --- |
| `v4-pilot`（0.1.0 定义） | `623773166daebb8a78120e6c7167f828498c39fac1ac4796b1080153003ae675` | 相同 | 28800 | 0.5491 |
| `m2r10-plan-mix`（0.1.0 定义） | `1f30d35daf3f524e9592a59cdd127ef687587cf0a910b01ccc9e19810673b206` | 相同 | 28800 | 0.4031 |

**M2-R-10 影响**：公共 reader 可直接读这些旧定义 v4，且 14c 起默认写出保留旧定义形状，画布“公共 reader 读不了
旧定义→回退 app reader”的兜底对这些形状不再必要；只有 v1/v2/v3 旧格式仍由宿主/app reader 处理（公共 reader 返回
`UNSUPPORTED_CAPABILITY`）。

**剩余风险**：显式迁移会改变 schemaVersion（语义等价、已证）；默认保存已保留原形状；严格未知字段策略不变；0.1.0 定义不支持原地结构编辑；
不涉及 v1/v2/v3 迁移。M2-R-14 原证据重跑后 21/21 WAV、180/180 检查、逐用例 sha256 与修复前一致。

## 8. M2-R-14c：默认另存保留未迁移定义格式（2026-12-06）

第三批复验发现公共另存把 0.1.0 定义改写成 0.2.0，published `50cc31d7` 拒绝打开另存文件。修复后：`parseV4Project`
仍返回归一运行时视图，原始形状作为 in-memory `definitionFormats` 保留；默认 `serializeV4Project` /
`documentToV4Project` 按原 schemaVersion/字段形状写出（0.1.0 顶层 `output`、无 `source`）；显式
`migrateDocumentDefinitions()` 才写 0.2.0。固定读者矩阵 12/12（0.1.0 原文与另存均被 `50cc31d7`/`2a0de26` 接受；
0.2/0.3 的 published 拒绝为历史边界）、展开图/素材/采样槽/解析 handle 全部相同、源文件 sha 不变；Chrome formal
8/8 对 WAV 逐字节相同（`v4-pilot 62377316…`、`m2r10-plan-mix 1f30d35d…`、`legacy-project f54f2227…`、
`chain-0.2.0 f5094dcb…`、`wrapped-independent ecfcd5f9…`、13e/13c 等）。命令与完整读数见
[`../m2r14c/README.md`](../m2r14c/README.md)。

## 9. M2-R-10a：可选 `definitionLayouts` 字段（2026-12-06）

v4 顶层新增可选 `definitionLayouts: Record<"id@version", Record<localNodeId,{x,y}>>`；公共 reader 严格校验并保留，
writer 仅在非空时写出，不含字段的文件保持原样；其它未知字段仍拒绝。旧读者实测：published/previous 接受含该字段的
文件但其自身另存丢弃该字段（未知顶层字段被忽略）；当前 app reader 接受；当前公共 SDK 完整往返。专项测试覆盖
往返/畸形拒绝。画布接线方式见提案 §12 与 [`../m2r10a/README.md`](../m2r10a/README.md)。该字段对旧读者是
additive 兼容“可读不可保留”，作为 10a 兼容提案输入。

## 10. 未覆盖 / 边界（如实）

- **混响 IR 的种子依赖展开节点 ID**：同一图封装前后混响波形不一致（统计可比、非逐字节）。本证据的 B 用
  “封装内滤波+失真、混响留宿主”取得逐字节一致；若要求封装内混响也逐字节一致，需要后端把 IR 种子改为图级种子 + 定义内容，
  属渲染器改动，交后续卡评审。
- 证据为 48 kHz 单声道离线；立体声、实时试听点击与释放、设备切换未在本卡实测（M2-R-10/06 范围）。
- 公共 SDK 自带 PCM16 WAV 解码；MP3/其他容器需宿主解码后通过 `options.decode` 注入（边界见提案）。
- 16 MB 素材上限沿用 13c 的编辑器读取证据，本卡未重复浏览器边界实测。
- 公共 SDK 的内建模块定义是 `apps/anae-editor` 注册表的只读镜像（24 个 ID / 25 个定义 + 随附波形插件 3 个），
  由 `tests/anae-editor/module-catalog.test.ts` 继续核对应用侧注册表；建议 M2-R-10 改为应用从公共列表注册，消除重复。