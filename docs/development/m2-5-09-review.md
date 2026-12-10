# M2.5-09 正式 Runtime 验收 · Tech Leader 独立复验

2026-12-10 13:30–13:50（Asia/Hong_Kong）。在共享 worktree
`work/anae-architecture-migration`（分支 `architecture-migration`，HEAD
`04828fecaf64aa1cd957bd6960d4e9efa08888a9`，M2.5 整批未提交）独立复验
[M2.5-09](tasks/plan/m2-5-architecture-migration.md#m25-09-runtime-提前验证) 的正式
Runtime 验收：Windows 原生宿主（真实 WASAPI 设备回调驱动生产 `anae-native.dll`）与真实
Chrome AudioWorklet（`AudioWorkletGlobalScope` 内执行生产 `anae-native.wasm`）。对照 02
提前验证记录、任务卡执行交接/交付记录、Programmer 证据与 07c/08b 前置复验。

主机 `XiaoQing`（Windows 11 10.0.22631）、Python 3.12.7、Node v24.18.0、Chrome
158.0.8127.108、Zig 0.15.2、miniaudio 0.11.26；真实 WASAPI 输出端点
`Headphones (High Definition Audio Device)`。

## 1. 快照与改动范围

- **Programmer 交付面**：`work/m2-5-runtime/feasibility/09-formal/`（421 个文件、
  25,373,312 B：脚本、计划、参考 WAV、结果 JSON、宿主源码、Chrome 宿主、日志、截图、
  PCM 文件）、任务卡 M2.5-09 正式执行交接与交付记录、`docs/PROGRESS.md`、
  `docs/STATUS.md`；重建了 `work/m2-5-native-engine/build/` 产物。
- **本轮只写**：本文件与 `work/m2-5-runtime/tl-review-20261210/`（复核快照副本、
  自己的宿主构建、复核脚本与读数/日志/截图）。未改生产代码、公共 Schema/TS、
  SoundGraph/v4、C ABI、Core、SDK、Studio，未改 Programmer 证据目录；未提交、未推送
  （HEAD 与复验前相同）。
- **复核快照**：把 `09-formal/{scenarios.json,plans/,reference/,chrome/{page.html,
  processor.js,run-chrome.mjs},cross-check.py,native-host/host.cpp}` 复制到
  `tl-review-20261210/09-formal/`，在副本上重建宿主、跑 Windows/Chrome/跨宿主；所有
  复核输出写在 `tl-review-20261210/` 内，避免污染交付证据。
- **复核中修正的文档数字**：交付记录/README 的三处抄录误差（释放耗时范围、Chrome
  断言数、gate 关帧措辞）按本轮实测修正（见 §6 F1、F2）；修正只改数字/措辞，不改结论、
  真实读数或证据文件。
- **公共契约未改**：与 07c/08b 复验基线逐项相同的 15 个文件哈希（SHA-256 前 16）：
  `packages/contracts/src/index.ts 8c2c51af…`、`docs/contracts/anae-0.2.0.schema.json
  f1bb76d4…`、`docs/contracts/README.md 21991f1d…`、`packages/sdk/src/builtin-modules.ts
  4f3dc5b2…`、SoundGraph `index.ts b0250395…` / `validation.ts e83b269b…` /
  `subgraph.ts 08808122…`、`anae_native.h 21037e99…`、`NATIVE_PLAN.md e9b3d263…`、
  `ABI.md 45665a03…`、`native_binding.py e5192542…`、`errors.py 8a2f813c…`、
  `project_v4.py 941f45c2…`、`core.py d9d54bc3…`、`anae_sdk/events.py 613b10ee…`。
  原生引擎源码 mtime 仍为 2026-12-09 14:23/14:55，本批未改。
- `git status --short` 83 行：18 个 tracked `M` 文件与复验前基线集合逐一相同（本批
  原有改动），其余为 M2.5 未跟踪交付与证据；没有新增 tracked 生产文件。

## 2. 复跑命令与读数（迁移根目录）

| 命令 | 本轮独立读数 |
| --- | --- |
| `powershell -File packages/native-engine/build.ps1` | 退出 0；5 个产物 sha256 与交付记录**逐字节相同**（下表） |
| `anae-selfcheck.exe work/m2-5-runtime/tl-review-20261210/09-formal/engine-selfcheck` | 退出 0；17 组全部通过、`failures=0`；28/28 版本 `loadable`；全部 `renderAllocations=0` |
| `python -B tl-review-20261210/review-native.py` | 自查构建宿主（Zig，独立构建目录）+ 11 个 device 场景 + 30 个模块计划：**11/11、30/30 PCM16 与交付参考逐字节相同**，无失败 |
| `node tl-review-20261210/09-formal/chrome/run-chrome.mjs` | **pass=true**，24/24 断言通过；离线 41/41；headed 实际放音 ok=true |
| `python -B tl-review-20261210/09-formal/cross-check.py` | 11/11 场景跨宿主 float32 PCM **逐字节相同**；30/30 模块计划在容差内（27 份逐字节相同，compressor/limiter/complex 最大 0.003–0.004 LSB） |

### 2.1 构建与指纹（独立重建）

`build.ps1` 于 13:31:53 重建，`build.json` 5 个产物 sha256 与交付记录完全一致；
实际装载的 DLL 与 Python 绑定 `native_library()` 均为同一文件
`work/m2-5-native-engine/build/anae-native.dll`，sha256
`7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06`，`loaded=true`、
28 个生产模块：

| 产物 | 字节 | sha256 |
| --- | ---: | --- |
| `anae-native-run.exe` | 815,616 | `7c7171e5bdbc754ae55b7feba6d865b05ace33fcc0a49a1fda9b121912025b73` |
| `anae-selfcheck.exe` | 1,474,048 | `a6efc94005f8f850dddd6cdfa5bad8b8db9fc53269f2a2c3c16e108c8954ea8a` |
| `anae-native.wasm` | 4,111,727 | `63ed67e14a58748a210cdf50f1707264f4e71d4d140be99ce38fe2b2a5cb76dc` |
| `anae-native-run.wasm` | 4,279,325 | `956853bd3ee5f7ad31f60d3675ccb67992b10e8737885208845382f67c31da6d` |
| `anae-native.dll` | 801,792 | `7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06` |

Chrome 侧复核运行记录页面内 `crypto.subtle` 计算的 wasm sha256 亦为
`63ed67e1…`，与文件、`build.json` 三处一致。

### 2.2 硬自检（复核副本）

17 组检查全部通过、`failures=0`；`moduleCoverage` 28 个版本 `loadable=true`；每个
`renderAllocations` 读数为 0；`performance` 3 轮 375 块最慢块均 < 预算 2666.7 µs、
超预算 0；`swapDuration`/`swapBlockSchedules`/`fractionalDelay`/`delayHistory` 通过。
复核自检文件：`tl-review-20261210/results-selfcheck.json`。

## 3. Windows 原生宿主独立复跑

复核侧用**自己的构建**（`review-native.py` 调 zig 编译 `host.cpp` + pinned miniaudio，
产出 `82c8ae49…`）`LoadLibrary` 生产 DLL，由真实 WASAPI（`Headphones`，48 kHz、
periodSize 128 帧）回调驱动；11 个 device 场景 + 30 个模块 host-buffer smoke：

| 场景 | 块数 | 播放墙钟 | 实时比 | 最慢块 µs | 超预算 | 分配 | 与交付参考 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| plain | 94 | 242.2 ms | 1.032 | 21.6 | 0 | 0 | PCM16 逐字节相同 |
| plain-gain-swap | 94 | 243.9 ms | 1.025 | 23.8 | 0 | 0 | 逐字节相同；换图首块 0 LSB |
| combined-subgraph | 188 | 503.2 ms | 0.994 | 34.7 | 0 | 0 | 逐字节相同 |
| lfo | 188 | 498.4 ms | 1.003 | 23.0 | 0 | 0 | 逐字节相同 |
| noise | 188 | 496.2 ms | 1.008 | 19.9 | 0 | 0 | 逐字节相同 |
| filter | 188 | 494.5 ms | 1.011 | 26.2 | 0 | 0 | 逐字节相同 |
| events | 375 | 993.1 ms | 1.007 | 25.8 | 0 | 0 | 逐字节相同 |
| sample | 375 | 996.3 ms | 1.004 | 22.6 | 0 | 0 | 逐字节相同 |
| stereo-pan | 188 | 496.4 ms | 1.007 | 30.4 | 0 | 0 | 逐字节相同 |
| two-instances | 375 | 1000.6 ms | 0.999 | 29.2 | 0 | 0 | A/B 逐字节相同、均等于参考 |
| gate-events | 188 | 495.7 ms | 1.009 | 26.1 | 0 | 0 | 逐字节相同 |

- `plain`、`combined-subgraph` 的 PCM16 与交付 SDK 参考 WAV 也**逐字节相同**
  （`41a85ff2…` / `d93f31ad…`）；`ane_engine_destroy` 实测 3.8–39.2 µs；所有场景
  `renderAllocations=0`、超预算 0。
- 30 份模块计划（28 个版本 + 组合负载）全部退出 0、非静音、PCM16 与交付参考逐字节相同。
- 复核原始读数：`tl-review-20261210/09-formal/results/native-review.json`。

## 4. 真实 Chrome AudioWorklet 独立复跑

复核侧在副本目录运行同一 Chrome 宿主（真实 Chrome 158，headless=new 主路径 + 无头外
有头实放尝试；**不带** `--autoplay-policy` 绕过；CDP `Input.dispatchMouseEvent` 可信
点击 Start）：

| 项 | 复核读数 |
| --- | --- |
| 断言 | **24/24 pass**，`failedAssertions=[]` |
| 生产 wasm | 4,111,727 B、sha256 `63ed67e1…`，页面/文件/build.json 一致 |
| worklet 作用域 | `typeof window=undefined`、`globalConstructor=AudioWorkletGlobalScope`、48 kHz、首个量子 128 帧、`_initialize`+WASI 导入 |
| 用户手势 | 点击前 `AudioContext.state=suspended`、userActivation 未激活；`isTrusted=true`、handler 内 `isActive/hasBeenActive=true`、构造即 `running`、resume 0 ms |
| 低音量 | `gain.value=0.200000003`，路径 `workletNode -> GainNode(0.2) -> Analyser -> destination` |
| 离线对照 | **41/41**（11 device + 30 module）；39 个用例整段 PCM16 逐字节相同，`two-instances` 以独立断言 A/B 逐字节相同且等于参考，`compressor` 1 个样本 1 LSB（已登记宿主差异）；最大差 1 LSB |
| 换图 | 块 50/帧 6400，`swap` 返回 0、块边界精确、`plan_info` 12000→12000、`swapsPublished=1`；换图首块 128 帧与参考逐字节相同；整段 12,000 帧与 runner `--swap` 参考逐字节相同；整数周期长窗增益比 0.5714285887 vs 期望 0.5714285714（偏差 0.000003%） |
| 事件帧 | events 开 `[4801,14401,24001]`、关 `[11999,21599]`；gate-events 开 `[2880,10560]`、关 `[6720,15359]`；端口 PCM 与参考逐项一致 |
| 两实例 | 两个独立 node/engine 端口 PCM 逐字节相同且等于参考；`renderAllocations=[0,0]`；worklet `created=2/destroyed=2/live=0` |
| 实时 | 750 块 / 96,000 帧；`audioSecondsPulled` 2.16 s、墙钟约 2.157 s、实时比约 1.001；端口 48,000 样本与参考逐字节相同、两遍位相同；Analyser maxRms 0.0498 非静音；计时 `Date.now` 1 ms 量化、overBudget 0、8 块分组最大 21,000 µs < 21,333 µs 预算、最大分组平均块 2,625 µs |
| 释放/重建 | 每 engine destroy 无异常、`live=0`；close 后 `state=closed`，再建第二个 AudioContext+node 渲染 plain 94 块并 destroy（created/destroyed/live=1/1/0） |
| **有头 Chrome 实际放音** | `ok=true`：`state=running`、`outputLatency=0.04`、`audioSecondsPulled=2.16`、750 块、Analyser maxRms 0.0498、PCM 与参考逐字节相同；截图 `chrome-headed-realtime.png` |
| 清理 | headless/headed Chrome 进程树结束、临时 profile 删除、端口关闭、PCM 47 个文件写入副本目录 |

复核原始结果：`tl-review-20261210/09-formal/results/chrome-formal.json`；截图 4 张
（已 `read_image` 目视核对页面标题、41/41、实时读数与有头窗口读数）；日志在
`tl-review-20261210/09-formal/logs/`。

### 4.1 跨宿主 PCM

复核侧把 Chrome 端口 float32 PCM（`09-formal` 副本的 `chrome/pcm`）与自己在 Windows
原生宿主采集的 float32 PCM 逐样本比较：**11/11 场景逐字节相同**；30 份模块计划
30/30 在 ≤1 LSB 容差内，其中 27 份逐字节相同，`compressor`/`limiter`/
`complex-new-modules` 最大 0.003–0.004 LSB（wasm 与 x86 浮点边界差异，远小于 1 LSB）。
读数：`tl-review-20261210/09-formal/results/cross-host.json`。

## 5. 与 02 提前验证的对照、范围与证据复用检查

- **不是旧探针复用**：02 证据是探针 wasm `491ab8da…`（1,587,230 B）+ 最小探针计划 +
  headless `--autoplay-policy=no-user-gesture-required`；本轮是生产
  `anae-native.wasm` `63ed67e1…`（4,111,727 B）+ 生产 `native_plan` 管线计划（真实工程
  子图/公开参数/事件/嵌入采样 + 30 份 05a 逐版本计划）+ CDP 可信点击、无 autoplay 绕过。
  两个新宿主都实际加载当前生产构建并另建参考；02 历史目录未改（`results.json`
  2026-12-08、`chrome/results/` 最后写于 2026-12-07/08、`godot/results/` 与
  `linux/results/` 2026-12-08），本轮未读取其读数作为成绩。
- **范围正确**：Linux 原生未执行（无环境，历史记录明确暂停）；Godot 归 M6-02。
  `09-formal/` 没有 linux/godot 子目录，任务卡交付记录也明确写“不在本卡”。
- **证据路径**：全部落在本卡允许面（`work/m2-5-runtime/feasibility/`、任务卡、
  `docs/PROGRESS.md`、`docs/STATUS.md`；`build.ps1` 产物写 `work/m2-5-native-engine/build/`）。
  复核未发现生产代码、SDK、Studio 或公共契约改动。
- **任务卡/文档一致性**：执行交接（目标/允许路径/依赖/验收办法）与交付记录均存在；
  逐项核对构建表、原生表、Chrome 表、与 02 差异、未覆盖项、复跑命令与证据索引，
  修正 F1 的三处数字/措辞后一致；`docs/STATUS.md` 与 `docs/PROGRESS.md` 的 09 条目与
  证据一致；命令可按 README 复跑（复核用副本等价命令逐条执行成功）。

## 6. 发现

| 编号 | 严重度 | 位置 | 内容与状态 |
| --- | --- | --- | --- |
| F1 | 低（文档数字，已修） | 任务卡 M2.5-09 交付记录 / `09-formal/README.md` | ① 释放耗时写“3.8–8 µs”，实测范围 3.8–39.2 µs；② Chrome 断言数写 25/25，实际 24/24；③ gate 关帧写“6721/15360 全部命中”，Chrome 阈值检测为 6720/15359（原生包络检测为 6721/15360，端口与参考均完全一致）。已按证据修正数字/措辞，未改结论。 |
| F2 | 提示（计数口径） | Chrome 结果 summary / 交付记录 | `offlineByteIdentical` 在不同宿主产物里为 39 或 40：差异只来自 `two-instances` 是否并入“整段逐字节”计数。逐用例数据一致：39 个主比较逐字节相同 + `two-instances` 独立 A/B 逐字节相同 + `compressor` 1 样本 1 LSB。已在文档中按“41/41 一致、39 份主比较逐字节、two-instances 独立位相同、compressor 1 LSB”表述。 |
| F3 | 提示（计时边界，已有文档） | Chrome worklet 内计时 | `AudioWorkletGlobalScope` 无 `performance`，逐块计时用 `Date.now` 1 ms 量化；per-block `overBudget` 只是上限，因此补充 8 块分组计时（最大 21,000 < 21,333 µs）。亚毫秒余量以 Windows 原生宿主/runner 微秒计时为准，交付记录已如实说明。 |
| F4 | 提示（量化边界，已有文档） | Chrome 两实例 float 对照 | 对 16-bit 参考做 float 解码比较时 26 个样本 >1 LSB（最大 1.06 LSB），但主判据是端口 float32 按生产编码量化后的 PCM16 逐样本/逐字节比较（0 mismatch）；断言使用 `withinQuantizationBound`，公式与交付说明一致。 |
| F5 | 提示（测试宿主边界） | `native-host/` | Windows 宿主是验收用测试程序：miniaudio 带设备 I/O 编入宿主、`LoadLibrary` 生产 DLL；生产引擎自身仍 `-DMA_NO_DEVICE_IO`，产品级设备集成归后续/正式宿主范围。任务卡与 README 已明确标注，不计为产品集成。 |

没有发现阻断问题：生产构建可逐字节复现、DLL/WASM 指纹与绑定/Chrome 页面一致；
Windows 原生 11/11 场景与 30/30 模块计划 PCM 与交付参考逐字节相同、分配为 0、
换图/事件/两实例/释放行为成立；真实 Chrome 24/24 断言通过、41/41 离线逐样本对照、
换图/事件/两实例/销毁重建/实时/有头实际放音均成立；跨宿主 PCM 11/11 逐字节相同、
30/30 在容差内；02 证据未被复用，Linux/Godot 范围正确；公共契约与生产代码未改。

## 7. 边界与未覆盖

- 仅 Windows 11 x64 + Python 3.12.7 + Node v24.18.0 + Chrome 158.0.8127.108 复验；
  Linux 原生（缺环境）与 Godot（M6-02）不在本卡。
- 无人工听感与物理声卡回环：有头 Chrome 的“实际播放”以 `AudioContext` running、
  `outputLatency=0.04`、真实时间推进、Analyser 非静音与 PCM 逐字节一致为证据。
- Chrome worklet 计时受 1 ms 时钟量化限制（F3）；`destroy` 在 worklet 内同样只能量化到
  0–1 ms，原生侧释放耗时另以微秒读数记录。
- 换图在设备回调/worklet `process()` 的块边界执行（引擎单线程约定），不是跨线程无锁
  换图的产品化实现；交付记录已注明该块耗时。
- 复核修正了 F1 的文档数字（任务卡/README），未改任何证据文件或真实读数；复核本身只写
  本文件与 `work/m2-5-runtime/tl-review-20261210/`。

**M2.5-09 正式 Runtime 验收通过**
