# ANAE M2.5-10 总验收与 M3 准入报告

2026-12-10 · Programmer 自测 · 待 Tech Leader 复核

本报告在**没有模型服务或凭据**的环境下，对 M2.5 架构迁移做全量技术验收：普通 Studio 首页
`/`（FastAPI/Python + 轻量 TS client + 早期 Studio，不是旧 Web Audio）与 Python SDK 是否使用
同一个工程、同一修订和同一事件权威；28 个生产模块定义是否可加载、代表性图是否可渲染；
结构能力与事务边界是否成立；09 的 Windows 原生 / Chrome AudioWorklet 正式 Runtime 结果是否
成立；公共回归、冻结参考 WAV、旧实现退役是否完成。所有读数来自本轮实际运行。

## 1. 结论

- **双入口同一工程成立**：真实 Chrome 从 `/` 完成新建→编辑→保存→重开→试听→停止→导出
  **24/24** 检查通过（3.2 s）。页面导出的普通工程 WAV sha256
  `cbd6667ecfbbd8e3657166d631e0c3136915f63c351415694bd1e5484862f16c`、组合工程
  `d93f31ad713761c52f8f894879c325a505805bf64f5a0d2d0bbd9ae49c8bf514`，分别与同一保存
  文件的 Python SDK 渲染、HTTP `render/metadata` **逐字节相同**；SDK 与 HTTP 对同一文件
  的 graph、graphRevision、definitionRevision、事件序列一致（dual-entry **36/36**）。
- **节点目录对账成立**：生产目录 28 个版本定义 / 27 个模块 ID；24 个原 Studio 内建 ID、
  `anae.sample-player@0.1.0`/`@0.2.0`、triangle/square/sawtooth 全部在内；
  `GET /modules`、SDK 注册表、目录文件三者逐项一致；28 个版本由当前生产 runner 的 30 份
  05a 计划全部可加载且非静音。
- **结构与事务能力成立**：子图（2 个 `energy-pulse` 实例）、公开参数
  `pitchHz/intensity`、2 条时间线事件、嵌入 `quiet-tone.wav`、控制连线（LFO 计划在冻结
  矩阵内）、实例隔离（同工程两次独立 SDK 渲染 sha 相同）、事务失败保持、409 修订冲突、
  422 非法参数、`commandId` 重试去重、撤销、423 目标占用锁、事件续读全部实测通过。
- **Runtime 引用 09 正式结果**：当前生产构建 DLL `7e7f90d7…`、WASM `63ed67e1…` 与
  09 证据一致；Windows 原生（WASAPI 真实设备回调）与真实 Chrome AudioWorklet 的正式
  读数见 09 交付记录与复验报告；本卡重跑 `minimal` 计划 smoke，退出 0、PCM 非静音、
  `renderAllocations=0`。
- **兼容与回归成立**：M2-R 冻结参考 30 计划 **27/30 在容差内、4 份逐字节相同**，
  3 个超容差计划仍是 05c 已登记的 `square` / `fm` / `envelope-automation`，未放宽；
  Python Core **301/301**、Python SDK **90/90**、公共契约 **11/11**、API **51/51**、
  TS client **16/16**、Node **712/712**、契约类型检查 0 错误、`build:editor` 通过、
  生产目录导出 28/28 对账通过。
- **旧 Web Audio 已退役**：Vite 构建只有 `index.html`（普通 Studio，加载
  `src/migration/migration.ts` / 构建后的 `assets/migration-*`）；`dist` 中没有任何旧
  Web Audio 入口；`web-audio.html` 仅作为带“非生产”标注的源码归档保留。正常首页 `/`
  服务的是 FastAPI/Python 应用。
- **判定**：M2.5-10 技术验收通过，M3 准入门槛满足（最终结论待 Tech Leader 独立复核）。

## 2. 基线、环境与允许面

- 工作区：`D:/Intern/ANAE/sonic-kiln-starter/work/anae-architecture-migration`，分支
  `architecture-migration`，HEAD `04828fe`（M2.5 整批未提交；本卡不提交、不推送）。
- 环境（`work/m2-5-runtime/feasibility/09-formal/results/environment.json`）：Windows 11
  10.0.22631、Python 3.12.7、Node v24.18.0、Chrome 158.0.8127.108、Zig 0.15.2、
  miniaudio 0.11.26；真实 WASAPI 输出端点
  `Headphones (High Definition Audio Device)`。
- 生产构建：`work/m2-5-native-engine/build/build.json`（2026-12-10 重建）：
  `anae-native.dll` `7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06`
  （801,792 B）、`anae-native.wasm` `63ed67e14a58748a210cdf50f1707264f4e71d4d140be99ce38fe2b2a5cb76dc`
  （4,111,727 B）、runner `7c7171e5…`、selfcheck `a6efc940…`。
- 允许修改面：本卡、本报告、`work/m2-5-acceptance/`、`docs/STATUS.md`、
  `docs/PROGRESS.md`。实施中未改公共 Schema/TS、SoundGraph/v4、C ABI、Core、SDK、
  Studio 生产代码；只运行既有构建/服务/浏览器驱动。
- 本卡新增的执行交接见任务卡「M2.5-10 执行交接（2026-12-10）」。

## 3. 复跑命令（迁移根目录）

```powershell
$env:PYTHONPATH=".migration-local/python;packages/anae-core/python"

# 0) 生产构建 + 09 正式 Runtime（本卡引用，见 09 交付/复验）
powershell -File packages/native-engine/build.ps1
work/m2-5-native-engine/build/anae-selfcheck.exe work/m2-5-runtime/feasibility/09-formal/engine-selfcheck
python -B work/m2-5-runtime/feasibility/09-formal/verify-build.py

# 1) 普通 Studio 首页 /：真实 Chrome 全流程（自起 uvicorn，24 项检查）
$env:ANAE_BROWSER_PAGE='/'; $env:ANAE_BROWSER_SUFFIX='-10'
node work/m2-5-acceptance/run-browser-evidence-10.mjs

# 2) 双入口同一工程：SDK + HTTP + 浏览器结果比对（36 项）
python -B work/m2-5-acceptance/collect-dual-entry.py

# 3) 模块目录/旧入口退役对账
python -B work/m2-5-acceptance/collect-catalog.py

# 4) 冻结参考 WAV 回归（30 份 05a 计划 → 当前 runner → 冻结容差矩阵）
python -B work/m2-5-acceptance/collect-frozen-05a.py

# 5) 全量回归（Core/SDK/契约/API/TS/Node/类型/构建/目录导出）
python -B work/m2-5-acceptance/collect-regressions.py

# 6) 汇总 + Runtime smoke
python -B work/m2-5-acceptance/aggregate.py
```

关于 `run-browser-evidence-10.mjs`：它是 `work/m2-5-fastapi/run-browser-evidence.mjs`
的**本卡副本**，只把 `ANAE_SESSIONS_DIR` 改到 `work/m2-5-acceptance/sessions`、输出留在
本卡目录，避免覆盖 08 交付证据；页面路径、24 项检查与 WAV 对照逻辑不变。

## 4. 双入口同一工程

### 4.1 真实 Chrome 普通首页 `/`

| 项 | 读数 |
| --- | --- |
| 页面/服务 | `/`（FastAPI 静态挂载 `apps/anae-editor/dist`，`/api/anae/v1`） |
| 检查 | **24/24**，3.2 s；Chrome 158.0.8127.108，headless=new（真实 Chrome，CDP 可信点击驱动） |
| 新建→编辑→保存→重开 | 修订 0→1→2；保存后重开修订 2，图与保存文件相等 |
| 试听/停止 | 用户点击触发，音量 0.2，blob 音源 `play()` 成功；停止后音源清空、状态保持 |
| 普通导出 | 12000 帧 / 1 声道 / 0.25 s，sha `cbd6667ecfbbd8e3657166d631e0c3136915f63c351415694bd1e5484862f16c` |
| 组合工程 | 修订 10、7 节点/6 连线、子图 `energy-pulse`×2、公开参数、2 事件、嵌入采样；试听/停止/导出 |
| 组合导出 | 24000 帧 / 2 声道 / 0.5 s，sha `d93f31ad713761c52f8f894879c325a505805bf64f5a0d2d0bbd9ae49c8bf514` |
| 页面 = 同修订 SDK/HTTP | 普通与组合均与 `render-sdk.py`、HTTP `render/metadata` 逐字节相同 |
| 浏览器与 SDK 同状态 | 修订 2、节点 2、游标 1、事件 `project.opened`/seq 1 完全一致 |
| 冲突 | 外部推进到修订 11 后页面编辑 → 409 `REVISION_CONFLICT`，提示刷新、恰 1 次 POST、刷新到 11 |
| 失败保留工程 | 失败命令后图/修订/事件/画布不变 |
| 重试去重 | 同 `commandId`+payload 重试 `replayed:true`，修订只推进一次；改 payload 422 |
| 并发渲染/事件续读 | 2 s 渲染报告快照修订 11、`revisionAfter` 12；事件 `[14,15]` 连续，空尾保持游标 |
| 证据 | `work/m2-5-acceptance/results-10.json`、`screenshots-10/{plain-canvas,combined-canvas,conflict-refresh}.png`、`logs/10/` |

### 4.2 SDK / HTTP 对同一保存工程

`collect-dual-entry.py` **36/36** 通过（服务在 `work/m2-5-acceptance/sessions` 上自起，
SDK 在独立进程打开同一文件）：

| 比较 | 读数 |
| --- | --- |
| 浏览器 / SDK / HTTP 修订 | 普通 2 / 2 / 2；组合 10 / 10 / 10；定义修订均 0 |
| graph 结构 | SDK 与 HTTP 的 graph 规范化 JSON 完全相同（普通 sha `8756b614…`、组合 `6145d968…`，本轮值） |
| 事件序列 | 三者均 `[project.opened]` / seq 1（同一权威会话） |
| 渲染 WAV | 普通 `cbd6667e…`、组合 `d93f31ad…` 三方一致；HTTP `render/metadata` 与 WAV 响应头 sha 一致 |
| 同一文件重复打开 | `reused:true`，同一 `sessionId`（一个权威会话） |
| SDK 编辑跨入口可见 | SDK 修订 2→3 保存后，新 HTTP 打开读到修订 3 |

## 5. 节点目录与 28 个定义

`collect-catalog.py` 实测（`evidence/catalog.json`）：

| 项 | 读数 |
| --- | --- |
| 生产目录 `module-catalog.json` | 28 个版本定义、27 个模块 ID，sha `509036a2…` |
| 24 个原 Studio 内建 ID | 全部存在（27 IDs 去掉 triangle/square/sawtooth 三个波形插件） |
| `sample-player` | 0.1.0 / 0.2.0 两个版本都在 |
| 波形插件 | `anae.triangle@0.1.0`、`square@0.1.0`、`sawtooth@0.1.0` 都在 |
| `GET /modules` | 200，28 条定义，与目录文件逐项相同；服务 `/healthz` 的目录 count 28、sha 相同 |
| SDK 注册表 | `list_modules()` 28 条，与目录文件逐项相同；28 条均可 `describe_module` |
| 原生可加载 | 05a 30 份逐版本计划经当前 runner 渲染：30/30 退出 0、峰值 > 0；28/28 版本可加载可出声 |
| 冻结参考声音 | 见 §7。 |

## 6. 结构能力与事务

| 能力 | 本轮读数 / 证据 |
| --- | --- |
| 子图 | 组合工程 1 个定义、2 个实例 `pulse-a/pulse-b`，展开 9 节点/8 连接渲染成功 |
| 公开参数 | `pitchHz`、`intensity` 可在页面/查询读取并参与渲染 |
| 时间线事件 | `gate-open@0.05s`、`gate-close@0.3s`（2 条）；09 原生 gate-events 计划事件帧 2880/6721/10560/15360 与 PCM 跳变完全一致 |
| 嵌入采样 | 组合工程 1 个嵌入资产 `quiet-tone.wav`，`sample-player` 参与渲染；05a 两个 sample-player 版本在容差内 |
| 控制连线 | LFO 计划（`lfo`）在冻结矩阵容差内；组合夹具本身无控制线（记录中区分，不冒充） |
| 实例隔离 | 同一组合工程两次独立 SDK 渲染 sha 相同；09 原生两实例 PCM 逐字节相同 |
| 事务/回滚 | 合法修订 2→3；非法参数 422 `INVALID_GRAPH`、失败后图不变；409 `REVISION_CONFLICT` 保持原图 |
| 重试去重 | 同 id+payload 重放 `replayed:true`，修订不重复推进；改 payload 拒绝 |
| 撤销 | 撤销后修订 5、定义修订 1，事件 `graph.undone(4)` |
| 锁 | 同一文件重复打开复用会话；另一会话保存到其目标路径 423 `LOCKED_SCOPE` |
| 事件续读 | 游标 4 之后空尾 `[]`，`lastSequence` 保持 5；重开/切换游标归零（页面回归） |

## 7. 兼容与回归

### 7.1 M2-R A–L 矩阵（本轮重跑映射）

| 矩阵 | 本轮证据与读数 |
| --- | --- |
| A 声源 | 冻结计划 sine/white-noise 等在容差内；普通工程 SDK 渲染峰值 0.35 非静音；05a 30/30 非静音 |
| B 效果器链 | 冻结 30 计划 27/30 容差内，reverb/modal/pink-noise/noise-burst 逐字节相同；`complex-new-modules` 1 LSB |
| C 共享控制 | `lfo` 计划容差内；组合工程结构与渲染通过；09 原生 two-instances 共享调制 PCM 逐字节一致 |
| D 控制输出 | LFO→gain modulation 计划通过（容差内）；事件/采样计划同上 |
| E 双向事件 | `gate` 计划容差内；09 gate-events 时间线事件帧 0 偏差；组合工程 2 条时间线事件渲染 |
| F 多路 I/O | `pan-stereo`（1 LSB）、`mixer`（1 LSB）通过；API 51/51 覆盖必选/非法端口错误 |
| G 嵌套 | 组合工程 1 层子图展开；Python SDK 90/90 中嵌套/版本用例通过 |
| H 内部采样 | 组合工程嵌入采样渲染 `d93f31ad…`；`sample-player` 两版本均在容差内 |
| I 实例隔离 | §6 两次独立渲染同 sha；09 双实例 PCM 相同 |
| J 工程兼容 | 普通修订 2 / 组合修订 10 的 v4 工程打开、另存、重开；Python Core 301/301、SDK 90/90 |
| K 公共 SDK 重建 | 浏览器 24/24 + SDK/HTTP 36/36，同一工程 graph/修订/事件/WAV 一致 |
| L 事务和权限 | §6 的事务、冲突、重试、撤销、锁、事件游标全部实测通过 |

### 7.2 冻结参考 WAV

`collect-frozen-05a.py`：用**当前生产 runner**渲染 `plans-05a` 全部 30 份计划，再调用冻结
容差矩阵权威 `compare-wav.py --set 05a`（参考目录保持 `reference-05a` 冻结，输出写本卡）：

| 项 | 读数 |
| --- | --- |
| 30 份计划渲染 | 30/30 退出 0，`renderAllocations=0` |
| 容差内 | **27/30** |
| 逐字节相同 | **4**：`modal-resonator`、`noise-burst`、`pink-noise`、`reverb` |
| 超容差 | **3**：`square`（3 LSB）、`fm`（4 LSB）、`envelope-automation`（5 LSB） |
| 与 05c 登记状态 | 完全一致（未放宽、未新增；均为 05 README §9 已登记的宿主差异） |

### 7.3 公共回归

`collect-regressions.py`：9 条命令全部退出 0，无计数不一致：

| 项 | 读数 |
| --- | --- |
| Python Core | **301/301** |
| Python SDK | **90/90** |
| 公共契约 unittest | **11/11** |
| FastAPI API | **51/51** |
| TS client | **16 pass / 0 fail** |
| Node 全量 | **712 pass / 0 fail** |
| `tsc --project packages/contracts/tsconfig.json` | 0 错误 |
| `npm run build:editor` | 通过（`vue-tsc` 0 错误，构建成功） |
| `node scripts/export-module-catalog.mts --check` | `{"definitions":28,"matches":true}` |

## 8. Runtime（引用 09 正式验收 + 本卡 smoke）

### 8.1 引用 M2.5-09 正式 Runtime 验收（Tech Leader 独立复验通过）

09 用当前生产构建在两个正式宿主实测，证据在
`work/m2-5-runtime/feasibility/09-formal/`，复验见
[09 复验](m2-5-09-review.md)：

| 宿主 | 关键读数 |
| --- | --- |
| Windows 原生 | 真实 WASAPI（Headphones，48 kHz、128 帧 period）设备回调驱动生产 `anae-native.dll`；11/11 场景 PCM16 与同一构建 runner 参考逐字节相同、plain/combined 与同修订 SDK 参考逐字节相同；`renderAllocations=0`、超预算 0、释放 3.8–39.2 µs；换图首块 0 LSB、gate 时间线事件帧与参考一致、两实例 A/B 逐字节相同；30/30 模块计划 host-buffer smoke 逐字节相同 |
| 真实 Chrome AudioWorklet | Chrome 158.0.8127.108，生产 `anae-native.wasm` 在 `AudioWorkletGlobalScope` 内执行；CDP 可信点击（无 autoplay 绕过）+ 0.2 增益；24/24 断言、离线 41/41 逐样本对照、换图首块 0 LSB、事件帧/两实例/销毁重建/实时全部通过；headless 实时 750 块/96,000 帧/2.17 s、端口 PCM 与参考逐字节相同；有头 Chrome 实际放音 `outputLatency=0.04`、2.16 s、Analyser RMS 0.0498；跨宿主 11/11 场景 PCM 逐字节相同、30/30 模块计划在容差内 |
| 指纹 | `anae-native.dll` `7e7f90d7…`、`anae-native.wasm` `63ed67e1…`；构建、Python 绑定实际装载、Chrome 页面内 sha256 一致 |

### 8.2 本卡 Runtime smoke（实际重跑）

| 项 | 读数 |
| --- | --- |
| 命令 | `anae-native-run.exe 09-formal/plans/m2-5-05/minimal.json`（生产 runner，当前构建） |
| 结果 | 退出 0；188 块 / 24,000 帧；最慢块 12.5 µs（预算 2,666.7）；超预算 0；`renderAllocations=0`；peak 0.45、RMS 0.3148；WAV sha256 `2a905d036b2cea5efb019a45e94e87d2f1f2bc63350d37b9b651bb954f0932aa` |
| 指纹 | DLL `7e7f90d7…` 与 WASM `63ed67e1…` 均与 09 正式验收一致 |
| 声音容差 | 冻结参考矩阵 27/30 在容差内、4 份逐字节相同（见 §7.2），未放宽 |
| 判定 | 通过；Runtime 未发现迁移引入的回归 |


## 9. 旧 Web Audio 退役

| 检查 | 读数 |
| --- | --- |
| Vite 构建输入 | 仅 `migration: "index.html"`（`vite.anae-editor.config.ts`，源码注释明确旧 Web Audio 不再构建） |
| 源码首页 | `apps/anae-editor/index.html` 加载 `/src/migration/migration.ts`（FastAPI/Python 应用） |
| 构建产物 | `dist` 只有 `index.html` + `assets/migration-*.js/css`；无 `web-audio.html` / 旧入口 chunk |
| 正常首页 `/` | 200，返回迁移应用 bundle（`assets/migration-`）；24/24 交互检查通过 |
| `/web-audio.html` | 不构建、不作为产品入口；源码归档保留并标注“旧 Web Audio 编辑器 · 迁移对照入口（非生产）” |
| `/migration.html` | 作为 08 历史证据别名，200 返回同一应用（不再是产品入口） |

## 10. 未覆盖项、产品 UI 待办与残余风险

- **早期 Studio 的产品 UI 尚未完成**：本卡验收的是服务/SDK/API 后端能力与现有可点击简版
  页面；完整 24+ 节点目录画布、拖拽/框选、参数表单、子图内部编辑、撤销重做 UI、
  产品视觉与交互属于前端后续开发（`docs/frontend/README.md`）。报告不把后端能力当成
  已完成前端。
- 28 个模块的**声音行为**以冻结容差矩阵为准，不是全部与旧 Web Audio 逐样本相同：
  `square` 3 LSB、`fm` 4 LSB、`envelope-automation` 5 LSB 为已登记差异；其余 27/30
  在容差内、4 份逐字节相同。
- 单进程单 worker：HTTP 会话/所有权锁为进程内；跨进程/多 worker 文件锁、SSE/长渲染
  流式、鉴权不在本卡。
- 浏览器回归的试听仍由页面点击触发、音量 0.2；headless Chrome 无物理声卡，实际声音
  由 09 的 Windows 原生 WASAPI 设备与 Chrome worklet PCM 证据支撑。
- 冻结矩阵/回归读数受机器负载影响的是耗时字段；WAV/结构/计数类读数可复算。
- 旧版 Studio 兼容边界沿用 M2-R 已批准结论（旧读者忽略布局/未迁移定义字段等），本卡
  未扩大兼容承诺。

## 11. 证据索引

| 路径 | 内容 |
| --- | --- |
| `work/m2-5-acceptance/results-10.json` | 真实 Chrome `/` 24 项检查与读数 |
| `work/m2-5-acceptance/screenshots-10/` | plain/combined/conflict 三张截图 |
| `work/m2-5-acceptance/evidence/dual-entry.json` | SDK/HTTP/浏览器同一工程 36 项比对 |
| `work/m2-5-acceptance/evidence/catalog.json` | 28 定义/27 ID/24 内建/旧入口退役对账 |
| `work/m2-5-acceptance/evidence/frozen-05a.json` + `native-05a/` | 冻结参考 WAV 回归 |
| `work/m2-5-acceptance/evidence/regressions.json` + `logs/m2-5-10/` | 9 条公共回归命令与日志 |
| `work/m2-5-acceptance/evidence/m2-5-10-results.json` | 汇总、A–L 矩阵、Runtime smoke |
| `work/m2-5-runtime/feasibility/09-formal/` | 09 正式 Runtime 证据（构建自检、原生宿主、Chrome worklet、跨宿主/参考对照） |
| `work/m2-5-acceptance/`（`collect-*.py`、`aggregate.py`、`run-browser-evidence-10.mjs`、`render-sdk.py` 等） | 上述证据的生成脚本 |
