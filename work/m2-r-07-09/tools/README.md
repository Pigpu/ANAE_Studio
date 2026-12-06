# M2-R 证据装置：确定性 Chrome 离线 WAV 渲染

本目录是 M2-R-07/08/09 首批卡的证据基础设施：在真实 Chrome 里通过与编辑器相同的 WebAudio plan 渲染路径，把 SoundGraph 离线渲染成 PCM16 WAV，并产出可逐字节/逐样本比较的结构化证据。装置自己启动和清理 vite 与隔离 Chrome，同一输入可复跑。

## 1. 文件与职责

| 文件 | 职责 |
| --- | --- |
| `browser.mjs` | 最小 CDP 客户端（connect / send / evaluate / navigate / waitFor）。改编自 `work/prog-m408-quality/browser.mjs`（M4-08 质量轮的驱动），补了单次调用超时、页面加载事件等待、控制台捕获和只关自己的 WebSocket。 |
| `harness.mjs` | `startHarness(options)`：以子进程启动 vite dev（127.0.0.1:5193 strictPort）与隔离 Chrome（CDP 9356、独立 `--user-data-dir`），等待两者就绪，返回 `{ page, pageUrl, vite, chrome, logPaths, close(), status() }`。`close()` 关闭 Chrome 与 vite 进程树、关闭端口、删除临时 profile，并返回 closeReport。 |
| `render.mjs` | `render.mjs <input.json>`：按 JSON 输入渲染多个命名图。页面内动态 `import("/src/engine.ts")`，普通图用 `previewEngineFor`、带子图目录的图用 `openTrialEngine` + `currentTrialCatalog` 校验；`engine.render` 后 `takeWav` 取回 WAV base64 写盘，输出 sha256/帧数/采样率/声道/峰值/RMS。 |
| `wav.mjs` | WAV 解析与比较：严格 header 校验、`getChannelData` 等价读取、逐样本最大差、差异样本数、RMS/峰值、`byteIdentical` 与容差判定。也可单独 CLI 比较两个 WAV。 |
| `validate.mjs` | 装置自验证：同页重复渲染、跨页重复渲染、复跑 M2-R audit 参考图并与 `manual.wav` 对照、重放 audit 的 reference-vs-rebuilt 对比、trial 模式重复与展开对照、清理核查。结果写 `results/harness-validation.json`。 |
| `inputs/` | 可直接复跑的输入 JSON 示例（reference-render、trial-render）。 |
| `results/` | 运行产物：`harness-validation.json`、`reference-render/`、`trial-render/`、`validation/wav/`、`logs/`。 |

运行期还会在当前目录生成 `.chrome-profile/`（隔离 Chrome 的临时用户目录），`close()` 成功后自动删除；调试时可加 `--keep-profile` 保留。

> 并行任务提示：本目录还放着 M2-R-07 实施者的分析脚本（`analyze-07.mts`、`build-07-cases.mts`、`check-duration.mts`、`debug-control.mjs`）。它们与本装置无关，请勿删除或混用；本装置只依赖上表中的文件与 `inputs/`。

## 2. 环境要求

- Windows 10/11 x64；Node.js 24（实测 v24.18.0）。
- Google Chrome 158.0.8127.108，默认路径 `C:\Program Files\Google\Chrome\Application\chrome.exe`；可用环境变量 `ANAE_CHROME_EXE` 覆盖。
- 仓库基线：分支 `agent-real-model-validation`，提交 `57f0dacffbe4caa5f182fc4332518f3479cc6149`（工作区无 git 可执行文件时以 `harness-validation.json` 的 `environment.baseline` 为准）。
- 端口 5193（vite）与 9356（Chrome CDP）必须空闲。装置启动前会探测；被占用时直接失败并提示，不会换成别的端口（`--strictPort`，保证证据可复跑）。
- **需要非受限的 Windows 会话**：Chrome 依赖命名管道做 mojo IPC。在 DSH 的 `workspace-write` 受限令牌沙箱里 Chrome 会以 `platform_channel.cc: Check failed: . : 拒绝访问 (0x5)` 自终止；本装置的真实渲染步骤需在完全访问（full access）的 shell 中运行。

## 3. 快速开始

在仓库根目录执行：

```powershell
# 自验证（会渲染 audit 参考图、trial 示例并写 results/harness-validation.json）
node work\m2-r-07-09\tools\validate.mjs

# 复跑 M2-R audit 的两个图（reference 与 rebuilt），写 results/reference-render/
node work\m2-r-07-09\tools\render.mjs work\m2-r-07-09\tools\inputs\reference-render.json

# trial 模式示例（内联子图目录 + 调用节点），写 results/trial-render/
node work\m2-r-07-09\tools\render.mjs work\m2-r-07-09\tools\inputs\trial-render.json

# 单独比较两个已有的 WAV（容差判定 + 原始逐字节读数）
node work\m2-r-07-09\tools\wav.mjs <expected.wav> <actual.wav>
```

命令失败时退出码非 0；`validate.mjs` 和 `render.mjs` 都会把控制台输出镜像到 `results/logs/`，harness 另外记录 vite/Chrome 的日志，便于失败复盘。

## 4. render.mjs 输入格式

顶层字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `renders` | 是 | 非空数组，每项一个命名渲染。 |
| `durationSeconds` | 是 | 默认时长（秒），0.001–600。 |
| `sampleRateHz` | 是 | 默认采样率，渲染器只支持 44100 / 48000。 |
| `channels` | 是 | 默认声道数，1 或 2。 |
| `outputDir` | 否 | 输出目录，**相对仓库根**解析；默认 `work/m2-r-07-09/results/renders`。 |
| `isolate` | 否 | 默认 `true`：每个渲染前重新加载页面，保证从干净的模块状态开始；`false` 时复用页面（同一模式下连续渲染，状态可能残留，仅供顺序对照实验）。 |
| `harness` | 否 | 透传 `startHarness` 选项：`vitePort`、`chromePort`、`chromePath`、`chromeMode`（`headless-new`/`headless-old`/`windowed`）、`profileDir`、`logDir`、`keepProfile` 等。 |

`renders[]` 字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `name` | 是 | 输出文件名，`[A-Za-z0-9][A-Za-z0-9._-]{0,79}`，同一输入内唯一。 |
| `mode` | 否 | `preview`（默认，`previewEngineFor`）或 `trial`（`openTrialEngine` + 子图目录）。 |
| `graph` / `graphFile` | 二选一 | 内联 SoundGraph 对象，或指向 SoundGraph／含顶层 `graph` 的项目文件（相对输入 JSON 所在目录解析）。 |
| `catalog` / `catalogFile` | trial 必填 | 内联子图定义数组，或指向子图定义数组／含顶层 `subgraphDefinitions` 的项目文件。只允许 trial 模式携带。 |
| `durationSeconds` / `sampleRateHz` / `channels` | 否 | 覆盖顶层默认值。 |

示例（`inputs/reference-render.json`，复跑 M2-R audit 的两个图）：

```json
{
  "durationSeconds": 5,
  "sampleRateHz": 48000,
  "channels": 1,
  "outputDir": "work/m2-r-07-09/results/reference-render",
  "renders": [
    { "name": "washer-rhythm-reference", "mode": "preview",
      "graphFile": "../../../../tests/fixtures/agent/washer-rhythm.soundgraph" },
    { "name": "washer-rhythm-rebuilt", "mode": "preview",
      "graphFile": "../../../../work/m2-r-audit/rebuilt.soundgraph" }
  ]
}
```

`inputs/trial-render.json` 演示 `mode: "trial"`：调用节点 `anae.subgraph.tone` + 内联 `catalog`，参数 `pitchHz` 通过子图定义映射到内部 `anae.sine.frequency`。

每个渲染的输出：

- `<outputDir>/<name>.wav`：PCM16 WAV。
- `<outputDir>/results.json`：本次运行的结构化结果，字段包括 `name`、`mode`、`wav`、`sha256`（整文件）、`bytes`、`frames`、`durationSeconds`、`sampleRateHz`、`channels`、`peak`/`peakDbfs`、`rms`/`rmsDbfs`、`renderPath`（plan/legacy）、`planTrace`、`tookMs`、`engine`（trial 是否激活及目录大小）、以及 `cleanup`（进程/端口/profile 清理报告）。CLI 可用 `--results <path>` 改结果 JSON 路径。

峰值与 RMS 口径：WAV 存的是 int16，统计时按 `sample/32768` 归一化；`peak` 取所有声道所有帧的最大绝对值，`rms` 取全部采样的均方根。

## 5. 装置内部流程

1. 预检端口空闲 → 启动 vite：`node node_modules/vite/bin/vite.js --config vite.anae-editor.config.ts --host 127.0.0.1 --port 5193 --strictPort`（cwd=仓库根，`stdio: ["ignore", 日志fd, 日志fd]`，记录 pid）。
2. 轮询 `http://127.0.0.1:5193/`，再请求一次 `/src/engine.ts` 预热 transform 管线（确认 config / TS / 依赖图可用）。
3. 启动隔离 Chrome：`--headless=new --remote-debugging-port=9356 --user-data-dir=<tools>/.chrome-profile --no-first-run --no-default-browser-check --autoplay-policy=no-user-gesture-required`（另加后台计时器/渲染降频禁用等稳定项；完整参数见 `harness.mjs` 的 `chromeArguments()`）。`chromeMode` 可换 `headless-old` 或 `windowed`（离屏独立窗口）作回退。
4. 轮询 `http://127.0.0.1:9356/json/version`，CDP 连接页面并 `Page.navigate` 到 `http://127.0.0.1:5193/`。
5. 渲染（每个 render 一个 `Runtime.evaluate`，`awaitPromise` + `userGesture`）：
   - `const m = await import("/src/engine.ts")`；
   - preview：`m.previewEngineFor(graph)`；trial：`m.openTrialEngine(graph, catalog)`，并校验 `m.currentTrialCatalog().length === catalog.length`、`m.isTrialEditor() === true`；
   - `await engine.render({ graph, channels, sampleRateHz, durationSeconds })`（编辑器默认 plan 渲染路径，与 M2-R audit 脚本一致）；
   - `m.takeWav(artifact.id)` → `arrayBuffer()` → base64 回传 Node 写盘；
   - 断言实际帧数 = `round(duration × rate)`、声道/采样率与请求一致。
6. `close()`：CDP `Browser.close` → 最多等 8 s → `taskkill /PID <pid> /T /F` 兜底；vite 等 3 s → tree kill；复查 5193/9356 已关闭；删除临时 profile（失败保留并记录原因）。closeReport 写入每个结果 JSON。

日志：`results/logs/<时间戳>-harness.log`（生命周期 JSON 行）、`-vite.log`、`-chrome.log`，以及 `validate-*.log`、`render-*.log` 控制台镜像。

## 6. wav.mjs 与容差

```powershell
node work\m2-r-07-09\tools\wav.mjs expected.wav actual.wav
node work\m2-r-07-09\tools\wav.mjs expected.wav actual.wav --expect-within-tolerance
```

模块 API：`parseWav(bytes)`（严格校验 RIFF/fmt/data、PCM16、声道/采样率/帧数一致性）、`readWavFile(path)`、`getChannelData(wav)`（等价于 `AudioBuffer.getChannelData`，按 `/32768` 归一化）、`wavStats(wav)`、`compareWavs(a, b)`、`sha256File(path)`、`describeComparison(result)`。

`compareWavs()` 同时给出：

- 原始逐字节读数：`byteIdentical`、`headerIdentical`、`byteLength`；
- 逐样本差：`differentSamples`、`differentFrames`、`differentPercent`、`maxAbsDifference`（int16 LSB）、`meanAbsDifferenceLsb`、`rmsDifferenceLsb`、前若干处 `firstDifferences`（含帧号与时间）；
- 容差判定：`withinTolerance`、`verdict`（`byte-identical` / `within-tolerance` / `outside-tolerance`）、`tolerance`、`outsideToleranceReasons`。

容差标准（`DEFAULT_WAV_TOLERANCE`，与任务卡约定一致）：**优先逐字节一致**；否则必须同时满足结构一致（声道数、采样率、header 字节、帧数相同）、差异样本数 ≤ `floor(总样本 × 0.01%)`（5 s 单声道 48 kHz 即 24 个样本）、最大差 ≤ 1 LSB（PCM16）。超出容差或任何结构性差异判失败。原因：同一张复杂图在 Chrome WebAudio `OfflineAudioContext` 的不同实例间会出现极少量 ±1 LSB 的 PCM16 量化抖动（历史 M2-R audit 已记录 17/240000 样本、max 1 LSB；简单 trial 图可逐字节一致），逐字节读数始终保留，便于后续卡按同一口径复核。

## 7. 自验证结果

<!-- VALIDATION_SUMMARY_START -->
最近一次运行：**2026-12-06 13:49:27 (+08:00)**，Chrome/158.0.8127.108，`--headless=new`，Node v24.18.0，`conclusion.passed = true`，`requiredFailures = []`。证据文件：`results/harness-validation.json`（含全部逐样本读数与前 20 处差异）、`results/validation/wav/*.wav`、`results/logs/validate-*.log`。

两层读数：`byteIdentical` 是原始逐字节结果，`within tolerance` 是任务卡约定的验收口径（0.01% 样本数 + 1 LSB 上限；5 s 单声道 48 kHz 允许 24 个样本）。所有渲染均走 `renderPath = plan`。

| 检查 | 逐字节读数 | 样本残差（/240000） | 最大差 | 容差判定 |
| --- | --- | --- | --- | --- |
| 同页连续两次渲染（reference） | 否 | 14 | 1 LSB | within tolerance |
| 跨页（两次页面加载各自首次渲染） | 否 | 16 | 1 LSB | within tolerance |
| `manual.wav` vs 新首次渲染 | 否 | 14 | 1 LSB | within tolerance |
| `manual.wav` vs 同页第二次渲染 | 否 | 2 | 1 LSB | within tolerance |
| `sdk-rebuilt.wav` vs rebuilt 图（audit 顺序） | 否 | 17 | 1 LSB | within tolerance |
| trial 同页连续两次（1 s） | **是**（sha256 `48a9611b…`） | 0/48000 | 0 | byte-identical |
| trial 子图展开 vs 手铺等价图（1 s） | **是**（sha256 `48a9611b…`） | 0/48000 | 0 | byte-identical |

复跑 audit 对照：本次 reference-vs-rebuilt（audit 顺序）为 24/240000、max 1 LSB（within tolerance）；历史 `work/m2-r-audit/render.json` 记录 17/240000、max 1 LSB。两者同一 Chrome 版本（158.0.8127.108），说明这类 ±1 LSB 残差在本机 Chrome 的 WebAudio 离线渲染中早已存在，属于量化抖动而非本装置引入的错误；简单的 trial 图可做到完全逐字节一致，也说明渲染路径本身是确定的。

装置命令行产物（同一轮完全访问 shell 运行）：

- `node tools/render.mjs tools/inputs/reference-render.json` → `results/reference-render/`：reference 240000 帧、sha256 `acbef7a8…`；rebuilt 240000 帧、sha256 `83c124e4…`；两者 peak 0.338684、rms 0.12412，均 `renderPath = plan`。
- `node tools/render.mjs tools/inputs/trial-render.json` → `results/trial-render/`：trial-tone 48000 帧、sha256 `48a9611b…`、peak 0.5，`renderPath = plan`。
<!-- VALIDATION_SUMMARY_END -->

## 8. 清理核查

`close()` 返回的 closeReport 记录在每次运行的结果 JSON 里：`chrome.pid/exited/exitCode/forcedKill/aliveAfterClose`、`vite.pid/...`、`portsClosed`（5193/9356）、`profileRemoved`、`processesGone`。validate 只有在 `cleanupPassed === true` 时才算通过（Chrome 正常退出、vite 被 tree kill、两个端口都关闭、profile 删除成功）。

装置只杀自己启动的 pid；不会动用户已开的 Chrome 或别的 5193/9356 服务。外部核查（运行结束后）：

<!-- PROCESS_CHECK_START -->
最近一次 validate（2026-12-06 13:49）的 closeReport：Chrome pid 4420 `exited=true, exitCode=0, forcedKill=false, aliveAfterClose=false`；vite pid 40640 `exited=true, exitCode=1（被 taskkill /T /F 结束）, forcedKill=true, aliveAfterClose=false`；`portsClosed = {5193: true, 9356: true}`；`profileRemoved=true`；`cleanupPassed=true`（close 全程 3605 ms）。

运行结束后在普通 shell 复核（同一工作区）：

```
Get-Process chrome,vite,node → 仅剩 5 个 13:31:51 启动的用户 Chrome 浏览器进程（与本装置无关），
                                无 vite、无 node、无装置 Chrome 子进程。
Get-NetTCPConnection -State Listen -LocalPort 5193,9356 → 无监听。
Get-CimInstance Win32_Process 过滤 remote-debugging-port=9356 / vite.anae-editor.config.ts / .chrome-profile
                                → 无匹配进程。
```

结论：装置退出后没有遗留的 Chrome/vite 进程，两个端口均已释放，临时 profile 已删除。
<!-- PROCESS_CHECK_END -->

## 9. 已知限制

- **受限沙箱无法运行 Chrome**：Windows 受限令牌下 Chrome 需要命名管道，DSH `workspace-write` 沙箱会报 `mojo platform_channel` / crashpad `OpenProcess` 拒绝访问并自终止；本装置必须在完全访问 shell 中运行。
- **端口占用**：5193/9356 被占用时直接失败（strictPort + 预检），不自动换端口，避免证据不可复跑。需要并行跑多个装置时请在输入 JSON 的 `harness` 里显式换端口。
- **headless 差异**：只验证了 `--headless=new`。`headless-old` 依赖该 Chrome 版本是否仍支持（新版本已移除旧 headless，若不可用会记录实际错误），`windowed` 为最后的回退方式，会打开离屏独立窗口但仍是独立 profile。
- **跨版本/跨机器不保证逐字节一致**：装置承诺“同 Chrome 版本 + 同装置可复跑，残差在容差内”。Chrome 版本升级后建议用 `validate.mjs` 重新标定容差，不要假设旧 WAV 仍逐字节一致。
- **不是实时渲染**：`OfflineAudioContext` 只支持 44.1/48 kHz；渲染在几十毫秒级完成，与听感/实时播放无关。
- **额外进程清理用 Windows `taskkill`**：非 Windows 平台会退回 `process.kill(-pid)`（未在本项目验证）。
- **base64 回传**：5 s 立体声 48 kHz WAV 约 1.9 MB base64，远低于 CDP 上限；极长渲染需要留意 Chrome 与 Node 内存。
- **vite 冷启动**：首次 `/src/engine.ts` transform 依赖较多，harness 默认给 180 s 超时。
- **产物位置**：`.chrome-profile/` 与 `results/logs/` 是运行期产物；提交证据时只应保留 `results/harness-validation.json`、`results/*/results.json`、`results/validation/wav/` 和日志。

## 10. 复跑命令（完整）

```powershell
cd <仓库根>
node work\m2-r-07-09\tools\validate.mjs
node work\m2-r-07-09\tools\render.mjs work\m2-r-07-09\tools\inputs\reference-render.json
node work\m2-r-07-09\tools\render.mjs work\m2-r-07-09\tools\inputs\trial-render.json
```

失败时按控制台提示查看 `results/logs/`；Chrome 启动失败会把 chrome/vite 日志尾部直接放进错误信息。