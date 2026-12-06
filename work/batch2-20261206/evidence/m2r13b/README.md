# M2-R-13b 证据：采样播放器独立起停、循环与复播

- 任务：`task-15` / M2-R-13b（候选实现与证据，未提交、未推送）
- 工作副本：`work/anae-batch2-20261206`（分支 `agent-real-model-validation`，基线 `2a0de26`；本机无 git 可执行文件）
- 设计/规则：`work/batch2-20261206/proposals/m2-r-13b-sample-transport.md`
- 实现：`anae.sample-player@0.2.0`（`start`/`stop` event 输入、`loop` 0/1 参数）；`0.1.0` 定义、注册与渲染分支保持不变
- 状态：候选完成；17 个真实 Chrome WAV 对照 + 27 项 Node 事件轨迹 + 19 项 WAV 分析通过。模块目录/行为目录的 27→28 对账与 `vue-tsc` 的最终确认见 §7（由 lead 统一处理）

## 0. 复跑顺序（在仓库根目录执行）

```powershell
# 1) 生成确定性素材、v4 工程与 render 输入（幂等：重跑字节相同）
node work/batch2-20261206/tools/build-m2r13b-cases.mts
# 2) Node 探针：注册表/定义/展开/事件轨迹/时长/诊断（写 event-traces.json）
node work/batch2-20261206/tools/probe-m2r13b.mts
# 3) 真实 Chrome 离线 WAV，两次独立冷会话（新 Chrome + 新 vite 各一次）
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13b/render-input.json
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13b/render-input-run2.json
# 4) 对照分析（写 wav-analysis.json）
node work/batch2-20261206/tools/analyze-m2r13b.mts
# 5) 专项测试
node --test --test-isolation=none tests/anae-editor/sample-player-transport.test.ts
```

注意：

- 步骤 3 需要**完全访问的 Windows shell**（render 装置用命名管道驱动隔离 Chrome）。本机 Chrome：`C:\Program Files\Google\Chrome\Application\chrome.exe`；端口 5193/9356 需空闲，harness 结束会清理（本轮两次都 `portsClosed: true`、`processesGone: true`）。
- `mode: "formal"` 是 13a 已有的输入扩展：页面内走与编辑器相同的 parse v4 → 装载素材 → `openTrialEngine` → render。13b 渲染的工程里顶层采样节点是 `0.2.0`，`formal` 打开逻辑按 `moduleId` 处理绑定，未改动。
- 本文所有读数来自本轮实跑（2026-12-06，`work/anae-batch2-20261206`）。

## 1. 用例与预期（v4 工程在 `inputs/`）

| 用例 | 图形 | 预期 |
| --- | --- | --- |
| `flat-independent` | 同一 assetId 的两个 `sample-player@0.2.0`：A loop=1、start 0.02、stop 0.22；B loop=1、start 0.02、无 stop；增益 0.25 / 1；mixer | A 在 0.22 s 后静音，B 继续到渲染窗口结束 |
| `flat-independent-a` / `-b` | 同上的单实例分路 | 用于「停止后 mix == B 单路」「A 单路静音」的 PCM 对照 |
| `flat-loop` | 单实例 loop=1，start 0.05，stop 0.45（素材 0.1 s） | 4 个 0.1 s 循环段逐字节相同；0.05 s/0.45 s 起止 |
| `flat-replay` | 单实例 loop=0；start 0.05 与 0.35（同一事件源 count=2），stop 0.15 | 第一段被 stop 截断、第二段复播；两段 PCM 相同 |
| `wrapped-independent` | 0.3.0 定义 `anae.subgraph.m2r13b-transport`（内部 `sample-player@0.2.0`，公共 `start`/`stop` event 输入、`loop`/`level` 数值参数、`samples[]` 声明 assetId）两个 call 实例，事件从顶层 event-source 跨边界 | 与 `flat-independent` **逐字节相同**；公共 `loop` 分别控制两个实例 |
| `autoplay-020` | 0.2.0 实例，**未接 start**，loop=0 | 与 13a 的旧 0.1.0 工程 **逐字节相同**（0.1.0 兼容默认） |
| `legacy-010` | 13a 旧 v4 顶层采样 0.1.0 工程（`../m2r13/inputs/legacy-top-level-v4.json`） | sha256 与 13a 记录相同 |
| `same-instant` | 时间线 start 0.2 s + 事件连线 stop 0.2 s | 同刻先时间线后连线 → start 后 stop，整段静音 |
| `stereo-loop` | `flat-loop` 渲染到 2 声道 | 48 kHz 双声道，L/R 与单声道 PCM 相同 |

## 2. 实际读数（真实 Chrome 158.0.8127.108，headless-new，48 kHz）

两次冷会话（新 Chrome + 新 vite）各 10/10 渲染成功，全部 sha256 一一相同；`run1`/`run2` 的 WAV 均已落盘。

| 用例 | 帧 | 声道 | sha256（run1 = run2） | 峰值 |
| --- | --- | --- | --- | --- |
| flat-independent | 24000 | 1 | `c781e5dba365a693a0d88a281eee9dc3d70bc2c160bf47948546b559a2e72e79` | 0.343323 |
| flat-independent-a | 24000 | 1 | `585f7cb10c3041553b046f2177331c10662250dd0be7fb3a2cd37c080c19db50` | 0.068665 |
| flat-independent-b | 24000 | 1 | `7b2b446662305a05de2be8168b917bef6ec6fa2053868725b4a5e820a2840667` | 0.274658 |
| flat-loop | 24000 | 1 | `90897baa362faec823df22f3103f757614495a616a822a87be7969549259ca2f` | 0.274658 |
| flat-replay | 24000 | 1 | `40fcb13a170c288505dc4c858ad26cc2c8ce8f51e782a0da78747383d89d69fe` | 0.274658 |
| **wrapped-independent** | 24000 | 1 | **与 flat-independent 相同** `c781e5db…` | 0.343323 |
| same-instant | 24000 | 1 | `92e19540f656c3af507bd038e72cfb6c1279bf1ddf21cf8c5002090691323a4b`（全零，peak 0） | 0 |
| autoplay-020 | 12000 | 1 | `9c8f63d4066b5c3e9d10f0578965873f2669b42f1e4bf7808a04742fa79c698d` | 0.137329 |
| legacy-010 | 12000 | 1 | `9c8f63d4066b5c3e9d10f0578965873f2669b42f1e4bf7808a04742fa79c698d` | 0.137329 |
| stereo-loop | 24000 | 2 | `8fc8c354026194ffffd2d9b20832fe17bd70dd3da45726f9c444f2e88e3586b4` | 0.274658 |

关键对照读数（`wav-analysis.json`，19/19 项通过）：

- **一个停止、另一个继续**：`flat-independent` 在 A 的 stop（0.22 s）之后，A 单路从 0.24 s 到窗口结束的 **12480/12480 帧全部为 0**；B 单路有 **12324** 帧非零；混合与 B 单路逐样本 **完全相同（0 个样本不同、最大 0 LSB）** —— A 的停止没有影响 B。
- **两实例线性可分离**：`flat-independent` 与「A 单路 + B 单路」逐样本相加相比，24000 帧中 **140 帧不同、最大 1 LSB**（16-bit 各自量化的舍入），与 13a 同量级。
- **循环重复**：`flat-loop` 的 4 个 0.1 s 窗口 `[0.05,0.15) [0.15,0.25) [0.25,0.35) [0.35,0.45)` PCM 逐字节相同，sha256 均为 `267975a8223a16d37acf4df27397014dd833de3bfb56f462ff4f0282712c7b50`；首个非零帧 = 2401（0.05 s × 48000 = 2400，素材首帧本身为 0）。
- **复播一致**：`flat-replay` 两段 `[0.05,0.15)` 与 `[0.35,0.45)` PCM 逐字节相同；两段起点 2401 / 16801（对应 0.05 s / 0.35 s）。
- **子图跨边界**：`wrapped-independent` 与平铺 `flat-independent` sha256 完全相同（`c781e5db…`），说明 0.3.0 定义内两个 `sample-player@0.2.0` 的事件输入映射与公共 `loop` 参数在展开后与手工平铺等价。
- **0.1.0 兼容**：`legacy-010`（旧 v4 顶层采样 0.1.0）sha256 = `9c8f63d4…` = 13a 证据 `render/run1` 中 `legacy-top-level` 的 sha256（**旧工程 WAV 未变**）；`autoplay-020`（0.2.0 未接 start）与它逐字节相同，说明 0.2.0 的默认行为回退到 0.1.0。
- **同刻顺序**：`same-instant` 整段 24000 帧全零（renderer `nonSilent: false`），对应 Node 轨迹里的零长度声部 `start=stop=0.2`。
- **立体声输出**：`stereo-loop` 为 2 声道 48 kHz，L/R 逐字节相同，且 L 与单声道 `flat-loop` 的 PCM 逐字节相同（素材是单声道，这里证明的是 2 声道输出路径，不是立体声素材）。

## 3. 事件轨迹（`event-traces.json`，Node Fake OfflineAudioContext）

探针把 `inputs/` 里的真实 v4 工程按与页面相同的 `openTrialEngine` 入口打开并 render，记录每个实例实际得到的 `AudioBufferSourceNode` 调度：

| 用例 | 实例轨迹（startAt / stopAt / loop） |
| --- | --- |
| flat-independent | A: `0.02 / 0.22 / true`；B: `0.02 / 0.5 / true`（连续循环被 0.5 s 渲染窗口裁剪） |
| flat-loop | `0.05 / 0.45 / true` |
| flat-replay | `0.05 / 0.15 / false`，`0.35 / 0.45 / false` |
| same-instant | `0.2 / 0.2 / false`（零长度） |
| autoplay-020 | `0 / 0.25 / false`（隐式 start，0.1.0 行为） |
| legacy-010 | `0 / 0.25 / false`（未改的 0.1.0 单 source 路径） |
| wrapped-independent | 与 flat-independent 的轨迹完全相同（A `0.02/0.22/true`，B `0.02/0.5/true`） |

探针 27/27 检查通过，包含：注册表（0.1.0 未动 + 0.2.0 start/stop/loop）、0.3.0 定义校验、展开注入（两个 call 得到同一 assetId/handle、不同展开节点与实例路径）、上述轨迹、时长语义（loop 无 stop = `continuous`；stop 结束处 0.45/0.2/0.25/0.3 等）、反例（loop=0.5、缺素材、非事件生产者驱动 start、未知时间线端口）。

## 4. 测试读数（本卡）

```powershell
# 本卡专项：13/13 pass
node --test --test-isolation=none tests/anae-editor/sample-player-transport.test.ts
# Node 全量：616 tests / 608 pass / 8 fail
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
# -> 8 个失败全部在 tests/anae-editor/module-catalog.test.ts（27→28 与行为记录，见 §7），其余全过
```

`tests/anae-editor/sample-player-transport.test.ts` 覆盖：普通图两实例独立 start/stop（一个停止另一个继续）、循环、复播、同刻顺序（时间线优先 + 连线项目顺序）、未连接 start 的默认行为、0.1.0 兼容路径、0.3.0 子图内 0.2.0 经事件输入跨边界独立控制（含与平铺轨迹逐项相同）、参数/诊断（loop 0/1、缺素材、非事件生产者、未知端口、连续/有限时长）。

13a 的 `tests/anae-editor/subgraph-samples.test.ts` 末条断言只做了最小更新：`anae.sample-player` 版本列表由 `["0.1.0"]` 变为 `["0.1.0", "0.2.0"]`（13b 既定版本扩展），其余 13a 断言未改。

## 5. 文件清单

```
evidence/m2r13b/
├── README.md                     # 本文件
├── inputs/
│   ├── manifest.json             # 素材/工程/render 输入的 sha256
│   ├── m2r13b-hit.wav            # 0.1 s 300 Hz 确定性素材（本卡）
│   ├── m2r13-hit-13a.wav         # 13a 素材字节副本（与 m2r13 内容一致）
│   ├── flat-independent-v4.json / flat-independent-a-v4.json / flat-independent-b-v4.json
│   ├── flat-loop-v4.json / flat-replay-v4.json / same-instant-v4.json
│   ├── wrapped-independent-v4.json   # 0.3.0 定义 + 两个 call 实例
│   └── autoplay-020-v4.json          # 0.2.0 未接 start
├── event-traces.json             # Node 探针 27 checks + 各用例实例轨迹
├── wav-analysis.json             # 两次冷会话 + 19 checks + 窗口读数
├── render-input.json / render-input-run2.json
├── render/run1/ run2/            # results.json + 10 个 WAV/次
└── logs/
    ├── node-full.log             # 全量 Node 输出（含 8 个 module-catalog 失败明细）
    ├── render-run1-console.log / render-run2-console.log
```

## 6. 正例/反例口径

- 正例：`flat-independent`（独立起停、一个停止另一个继续、两实例同一 assetId）、`flat-loop`（循环重复逐字节一致）、`flat-replay`（stop 后再次 start 复播一致）、`wrapped-independent`（子图跨边界与平铺逐字节一致）、`autoplay-020`（未接 start 的 0.1.0 兼容默认）、`legacy-010`（旧工程 WAV 哈希不变）、`stereo-loop`（2 声道输出）。
- 反例/边界：`same-instant`（同刻 start+stop = 静音，符合规则而不是故障）；探针里的 `loop=0.5`（`INVALID_GRAPH`）、缺素材（`UNSUPPORTED_CAPABILITY`）、非事件生产者驱动 start、未知时间线端口都必须报定位错误而不是静默。
- 没有用 Gate 静音冒充停止：以上「停止」是 `AudioBufferSourceNode.stop(t)` 的声音级停止（事件轨迹 + WAV 静音窗口双证）。

## 7. 待 lead 统一对账（本卡未改这些文件）

Node 全量 8 个失败全部来自 `tests/anae-editor/module-catalog.test.ts`，原因均为新增 `anae.sample-player@0.2.0`：

1. `the registry exposes exactly the 27 expected modules…`：`definitions.length` 28 ≠ 27（第 88 行）。
2. `the registry enumeration groups every module…`：`registry-enumeration.json` 的 `builtinCount` 25 ≠ 记录的 24（第 114 行）→ 需用 `work/m2-r-09/scripts/enumerate-registry.mjs` 重新生成该证据（builtin 24→25、total 27→28、groups 含 `anae.sample-player@0.2.0`）。
3. `the behavior catalog covers the registry one-to-one…`：行为记录 27 ≠ 28（第 137 行）。
4. `every catalog port, parameter and timing reference…`：`anae.sample-player has no behavior record`（第 184 行）。
5. `a module without a numeric artifact is never verified`：0.2.0 的 `unverifiedReason` 为 `no-record`（第 234 行）。
6. `run conditions scope the catalog…`：0.2.0 无记录导致 reason 不合法（第 436 行）。
7. `an external consumer reaches the same catalog…`：catalog total 28 ≠ 27（第 553 行）。
8. `the M3-first-batch and M2-R key modules are present…`：`anae.sample-player role null ≠ 'source'`（第 586 行）。

需要 lead 的改动：`module-catalog.test.ts` 的 27→28 与 `sample-player@0.1.0/@0.2.0` 显式清单、重新生成 `work/m2-r-09/registry-enumeration.json`、在 `packages/sdk/src/module-behaviors.ts` 增加 0.2.0 记录（建议 `role:"source"`、`timing.continuity:"gated"`、`start/stop` event、`limitedBackend` + source evidence；不要标 `verified`）。具体建议见提案 §9。

`vue-tsc --noEmit`：本卡改动文件无类型错误；当前树里 `tests/anae-editor/formal-project-samples.test.ts:39` 有一个**不属于本卡**的在写文件类型错误（`SubgraphDefinitionV2` 上写了 `schemaVersion:"0.3.0"`，应为 `SubgraphDefinitionV3`），由该文件作者/lead 收尾。在写范围外，本卡未修改。

## 8. 未覆盖项（如实）

1. **UI**：未做模块面板/画布/连线的点击级验证。新增版本会让「采样播放器」在面板出现两个条目（同名不同版本）；`App.vue` 不在本卡写范围，`loop` 参数会以普通数值输入显示。事件端口的画布连线可用性只到定义/引擎级。
2. **目录对账**：见 §7，由 lead 统一处理；在完成后重跑全量 Node 才能得到 616/616。
3. **浏览器素材范围**：单一 0.1 s 素材（300 Hz）、单声道；立体声用例只验证 2 声道输出路径（L/R 相同），**没有真正的立体声素材**。
4. **实时试听**：只验证了离线渲染 + Fake 上下文；真实实时播放的停止/循环/复播听感与设备时钟未测量。预览路径复用同一编译逻辑，但本卡没有真实实时 WAV 证据。
5. **嵌套定义**：0.3.0 定义嵌套包含 0.2.0 内部采样时的事件映射/保存闭包沿用既有展平实现，本卡未新增嵌套证据（M2-R-12 遗留）。
6. **多素材/多个 assetId**：本卡所有实例共享同一 assetId；不同内容、16 MB 上限边界仍按 13a 的 Node 证据。
7. **旧读取器矩阵**：模块版本只在运行时注册表/渲染器分支，不写入工程 Schema，旧读取器结论不变；本卡未重跑 13a 的旧读取器矩阵。