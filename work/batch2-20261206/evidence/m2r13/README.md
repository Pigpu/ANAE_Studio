# M2-R-13 证据：子图内部采样与迁移

- 任务：`task-10` M2-R-13（候选实现，未提交、未推送）
- 工作副本：`work/anae-batch2-20261206`，基线 `2a0de26`（本机无 git 可执行文件）
- 设计/决策文档：`work/batch2-20261206/proposals/m2-r-13-sample-and-migration.md`
- 实现范围：13a（定义 0.3.0 + 展开 handle 注入 + v4 工程读写 + 迁移矩阵）；13b（`anae.sample-player@0.2.0` start/stop/loop）**未实现**，见提案 §9

## 0. 复跑顺序（在仓库根目录执行）

```powershell
# 1) 生成确定性夹具（样例 WAV + v4/v3/v1/v2 工程 + render 输入）
node work/batch2-20261206/tools/build-m2r13-cases.mts
# 2) 读取→另存→重开 v4 往返（写出 inputs/wrapped-v4-saved.json 与 roundtrip.json）
node work/batch2-20261206/tools/roundtrip-m2r13.mts
# 3) 旧读取器矩阵 + 静默丢字段反例（写 legacy-reader/matrix.json）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
# 4) Node 探针：校验/注入/诊断/迁移/冷会话（写 probe.json）
node work/batch2-20261206/tools/probe-m2r13.mts
# 5) 浏览器真实 Chrome WAV，两次独立冷会话（新 Chrome + 新 vite 各一次）
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input.json
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input-run2.json
# 6) WAV 对照分析（写 wav-analysis.json）
node work/batch2-20261206/tools/analyze-m2r13.mts
```

注意：

- 步骤 5 需要**完全访问（full access）的 Windows shell**：render 装置启动隔离 Chrome 依赖命名管道；DSH `workspace-write` 受限令牌下 Chrome 会自终止（工具目录 README 已记录）。本机 Chrome：`C:\Program Files\Google\Chrome\Application\chrome.exe`，端口 5193/9356 需空闲。
- render 输入中的 `mode: "formal"` 是本卡新增的向后兼容输入扩展：页面内 import `/src/formal-project.ts` 与 `/src/samples.ts`，按编辑器同一路径 parse v4 → `loadProjectAssets` → `remapDefinitionSampleAssets` → `openTrialEngine(graph, defs, bindings, sampleAssets)` → `engine.render`。`preview`/`trial` 两种旧模式的行为未改。
- 步骤 1/2 只写 `evidence/m2r13`，不修改 `tests/`、`docs/` 或任何已有 21 组 WAV 证据。

## 1. 本卡实际读数（2026-12-06）

| 项目 | 命令 | 读数 |
| --- | --- | --- |
| Node 全量（基线 583 + 本卡 12） | `node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts` | **595 / 595 pass，0 fail**（基线 583 已知；本卡新增 `tests/anae-editor/subgraph-samples.test.ts` 12 项） |
| 类型检查 | `node node_modules/vue-tsc/bin/vue-tsc.js --noEmit` | exit 0 |
| 本卡专项 | `node --test --test-isolation=none tests/anae-editor/subgraph-samples.test.ts` | 12/12 pass |
| Node 探针 | `node work/batch2-20261206/tools/probe-m2r13.mts` | `allPassed: true`，**28/28 checks** |
| v4 往返 | `node work/batch2-20261206/tools/roundtrip-m2r13.mts` | `allPassed: true`，5/5 checks；源文件 sha256 不变 |
| 旧读取器 | `node work/batch2-20261206/tools/legacy-reader-m2r13.mjs` | 见 §2 |
| 浏览器 WAV | 两次 `render.mjs` | run1/run2 各 8/8 渲染成功；wrapped vs flat 同 sha256；两次冷会话 8/8 sha256 相同；另存重开同 sha256 |
| WAV 分析 | `node work/batch2-20261206/tools/analyze-m2r13.mts` | `allPassed: true`，10/10 checks（本卡实际：wrapped-saved 与原始渲染 sha256 相同，见 wav-analysis.json） |

浏览器 WAV 关键读数（48 kHz 单声道 0.25 s = 12000 帧）：

- 封装 `wrapped-mixed` 与平铺 `flat-mixed`：**sha256 完全相同**（`32af584f…`），即展开后的音频图与手工平铺参考逐字节一致。
- 两实例隔离 vs 合并：`wrapped-a`（level 0.25）与 `wrapped-b`（level 1）各自单独渲染，逐样本相加与 `wrapped-mixed` 相比 **445/12000 样本不同、最大 1 LSB**（16-bit 分别量化后相加的舍入误差）。
- 冷会话：`wrapped-mixed-repeat`（同一次 run 内新页面）与 run1/run2 全 8 项 sha256 全同。
- 另存重开：`wrapped-saved`（由 `roundtrip-m2r13.mts` 读取原工程后用 App 相同的 v4 序列化路径写出）渲染 sha256 与原始 `wrapped-mixed` 相同。
- 旧 v4（顶层采样）与混合 0.2.0/0.3.0 定义工程均非静音且跨冷会话 sha256 相同。

## 2. 旧读取器矩阵摘要（完整见 `legacy-reader/matrix.json`）

| 读取器 | 含 0.3.0 定义的 v4 | 旧 v4（顶层采样） | 0.2.0 + `samples` 字段 |
| --- | --- | --- | --- |
| published `50cc31d7…`（首批发布） | `INVALID_SCHEMA`：`subgraphDefinitions[0].schemaVersion must be 0.1.0` | 接受 | `INVALID_SCHEMA`（只认 0.1.0） |
| previous `e0ea0394…`（基线 HEAD `2a0de26`） | `INVALID_SCHEMA`：`subgraphDefinitions[0].schemaVersion must be 0.1.0 or 0.2.0` | 接受 | 接受但**静默丢弃 `samples`**，重新序列化后字段消失 |
| 当前（本卡） | 接受（0.3.0） | 接受 | `INVALID_SCHEMA`：`requires schemaVersion 0.3.0` |

两个副本按字节保存于 `legacy-reader/{published-50cc31d7,previous-2a0de26}/`（sha256 见 matrix.json）。运行时把 package import 说明符改写为当前工作副本的绝对 file URL 写入 `.patched/`，parser 源码逻辑未改；0.3.0 拒绝发生在 schemaVersion 检查、早于展开，因此当前 `packages/soundgraph` 行为不影响结论。探针前后源文件 sha256 不变（`sourceFilesUnchanged: true`）。该矩阵**本次实跑**，不是继承证据；与既有 `work/m2-r-07-09/legacy-reader/old-reader-result.json` 的 0.2.0 拒绝结论一致。

## 3. 文件清单

```
evidence/m2r13/
├── README.md                       # 本文件
├── probe.json                      # Node 探针 28 checks（校验/注入/诊断/迁移/冷会话）
├── roundtrip.json                  # v4 读取→另存→重开 5 checks + 文件哈希
├── wav-analysis.json               # 浏览器 WAV 10 checks + 每次渲染 sha256/帧数
├── legacy-reader/
│   ├── matrix.json                 # 旧读取器 M1–M4 实测 + 静默丢字段反例
│   ├── published-50cc31d7/         # 首批发布读取器字节副本（subgraph-project/formal-project/project-file + 依赖）
│   ├── previous-2a0de26/          # 基线 HEAD 读取器字节副本
│   └── .patched/                   # 运行时生成：仅 import 说明符改写的可执行副本
├── inputs/
│   ├── manifest.json               # 确定性夹具与 render 输入 sha256
│   ├── m2r13-hit.wav               # 0.25 s 220 Hz / 48 kHz 单声道样例素材
│   ├── wrapped-v4.json             # 0.3.0 定义内采样，2 实例 + mixer（封装图）
│   ├── wrapped-v4-saved.json       # roundtrip 工具写出的另存工程（重开渲染输入）
│   ├── wrapped-a-v4.json / wrapped-b-v4.json   # 两个实例各自单独输出
│   ├── flat-v4.json / flat-a-v4.json / flat-b-v4.json  # 平铺参考
│   ├── legacy-top-level-v4.json    # 旧 v4：顶层 sample-player + sampleBindings + assets
│   ├── mixed-definitions-v4.json   # 0.2.0 无采样定义 + 0.3.0 含采样定义共存
│   ├── expected-missing-asset-v4.json       # 定义引用素材但 assets 为空
│   ├── expected-bad-asset-id-v4.json        # assetId 非内容身份
│   ├── expected-legacy-version-sample-v4.json # 0.2.0 定义含 sample-player
│   └── legacy-v1.json / legacy-v2.json / legacy-v3-trial.json / legacy-v3-lossy.json
├── render/
│   ├── run1/ run2/                 # 两次独立 harness 的 results.json + 8 个 WAV
│   ├── run1-console.log            # render 控制台/日志副本
│   └── run2-console.log
└── build-console.log               # 夹具生成输出
```

## 4. 已知 caveat（如实标注，不夸大）

1. **13b 未实现**：`anae.sample-player@0.2.0` 的 start/stop/loop transport 未做，本卡没有“播放中停止/循环/复播”的 WAV 证据；本卡证明的是“同一不可变 PCM 的两个实例各自独立 buffer source、独立参数、合并渲染=平铺、重复冷会话一致”。没有用 Gate 静音冒充停止。
2. 浏览器证据只有 1 个素材、单声道、48 kHz、0.25 s；立体声/多素材/16 MB 边界未跑浏览器（Node 侧有去重与上限逻辑）。
3. “冷会话”= 新 Chrome 进程 + 新 vite + 新页面，同一 OS/同一份源码；不是跨机器或跨版本。
4. `App.vue` 的点击级打开/另存未被浏览器 UI 探针覆盖：`render.mjs` 的 `formal` 模式复刻 `openFormalFile` 的纯函数步骤，另存由 `roundtrip-m2r13.mts` 用同一 `serializeFormalProject` 复刻。真正的“UI 下载→再次点击打开”建议由 lead 的 UI 探针补一轮。
5. 模块目录仍为 27（仅 `anae.sample-player@0.1.0`）；本卡未新增模块版本，`packages/sdk/src/module-behaviors.ts` 未改（由 lead 统一维护）。
6. UI 仍不能从画布选区直接产出 0.3.0 定义；0.3.0 定义通过打开 v4 工程或导入 JSON 进入（导入时自动放宽旧版限制）。
7. 嵌套定义保存闭包问题（brief R7）未修，属 M2-R-12 遗留。

## 5. 未修改项

- 未改 `docs/**`（任务卡/STATUS/PROGRESS/契约文档由 lead 回填）。
- 未改 `packages/sdk/src/module-behaviors.ts`。
- 未改已有 21 组 WAV 证据输入/结果；本卡只新增 `work/batch2-20261206/**` 与 `work/m2-r-07-09/tools/render.mjs` 的向后兼容输入扩展。
- 未运行 Chrome 21 组 WAV 全量回归（由 lead 统一跑）；本卡只跑新增的 `render-input.json` / `render-input-run2.json`。