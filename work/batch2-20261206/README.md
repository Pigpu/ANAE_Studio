# ANAE 第二批收尾交付包 · M1-06 目录订正、M2-R-12a、M2-R-13b、M2-R-13c

2026-12-06 · Programmer 交付 · 分支 `agent-real-model-validation` · 基线 `2a0de26` · 工作副本 `work/anae-batch2-20261206`

## 0. 背景与开工核对

- Tech Leader 第二批独立复验（`work/anae-batch2-tl-20261206/docs/development/m2-r-second-batch-review.md`）结论：M1-06 事件、M2-R-11 子图事件通过；发现 3 个反例/缺口并转四张收尾卡：M1-06 目录证据归类错误、M2-R-12 深度限制随目录顺序变化、M2-R-13 播放状态与跨工程素材规则（13b/13c）。
- 远端 `https://github.com/cks-aoba/ANAE_Studio.git`；最新已推送基线 `2a0de2684b1e80f4ac2552782a68b5c8ee58af16`。本机无 git 可执行文件（dulwich 读 refs/status）；本批**未提交、未推送**，由 Tech Leader 统一复验后提交。
- 保留旧工作区与并行改动；`work/anae-agent-real-model-20261204` 未动。

## 1. 四张收尾卡结果

| 卡 | 修复 | 证据 | 测试 |
| --- | --- | --- | --- |
| M1-06 目录证据订正 | 枚举脚本不再硬编码 23/3 分组，改为从实际注册来源生成：插件组= `waveformPlugin.manifest.modules`，其余= `baseDefinitions`；`anae.event-source` 归内建。输出新增 `groups`/`reconciliation`（分组计数、清单一致、每定义恰好一个来源、event-source 内建、定义覆盖），任一布尔失败脚本退出 1。当前 **24 个内建模块 ID + 3 个随附插件 = 27 个模块 ID；28 个注册定义**（sample-player 0.1.0/0.2.0 两版）。矩阵、目录测试、原始枚举数据同步订正。 | `evidence/m1-06/catalog-reconciliation.json`（allPassed）、`work/m2-r-09/registry-enumeration.json` | `module-catalog.test.ts` 新增来源对账 1 项（14/14） |
| M2-R-12a 嵌套深度 | 复现 TL 探针：10 层链（含根）默认 `maxDepth 8` 下，目录顺序不同结果不同。修复：展平定义记录子树高度，缓存命中/兄弟复用时按当前实例深度重新核对整条子树；两种目录顺序一致拒绝。覆盖上限内（9 层含根允许）、恰好边界、超限、自定义 maxDepth、缓存子树、兄弟共用依赖。 | `evidence/m2r12/depth-limit.json`（12/12 检查）、`depth-order-after.json`；TL 探针两种排列均 UNSUPPORTED；原 5 组 WAV 对照仍 allPassed | `nested-subgraphs.test.ts` 11 项（新增 2 项） |
| M2-R-13b 采样独立起停与循环 | 先交提案（模块版本、start/stop 事件端口、loop 参数、播放/同刻/复播规则），再实现 `anae.sample-player@0.2.0`：普通图与 0.3.0 子图内均支持；无 start 连线保持 0.1.0 自动开始兼容；同一 PCM 两实例独立开始、播放中停止、循环、复播；一个停止另一继续；同刻顺序沿用 M1-06。 | `evidence/m2r13b/README.md`：两次冷会话各 10/10 渲染、20 份 WAV、跨会话 sha256 全同；wrapped=flat 同 hash；A 停止后 A 单路 12480/12480 帧静音、mix 与 B 单路逐样本相同；loop 4 窗口与 replay 2 段 PCM 逐字节相同；旧 0.1.0 工程 hash 不变；事件轨迹 27/27、WAV 分析 19/19 | `sample-player-transport.test.ts` 13/13；行为记录新增 sample-player@0.2.0（limited） |
| M2-R-13c 采样依赖与会话一致性 | 复现 TL 普通界面探针：冷页面缺素材提示+定位 `INVALID_GRAPH`，热会话（先开完整工程）被会话缓存补入素材。修复：抽出纯函数 `resolveFormalProjectSampleUsage`，v4 打开与 formal 渲染只从本文件 embedded assets 解析，不读会话素材缓存；冷/热一致。补多层定义+素材闭包转移、干净会话、另存重开 WAV；多素材/立体声；16 MB 边界。 | `evidence/m2r13c/ui-session.json`（9/9：cold/warm status 与 render 逐字段相同、保存重开同 sha、原文件不变）；`wav-analysis.json`（15/15：两层定义 vs 平铺 byte-identical、转移/重开同 sha、立体声 L/R 独立且 2 声道）；旧读取器矩阵重跑退出 0 | `formal-project-samples.test.ts` 5 项（含 16 MB 恰好/超过边界） |

## 2. 实际读数（本机 2026-12-06）

```text
node --test --test-isolation=none <全部测试文件>        # tests 616 / pass 616 / fail 0
python -m unittest discover -s tests/contracts -p "test_*.py"   # Ran 11 tests, OK
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit        # exit 0
npm run build:editor                                     # exit 0（仅既有包体积提示）
node work/m2-r-09/scripts/enumerate-registry.mjs         # exit 0（来源对账）
node work/m2-r-09/scripts/check-measured-cases.mjs       # exit 0
```

Chrome 158.0.8127.108 离线 48 kHz（默认单声道，13c 立体声工程 2 声道）：

- M1-06：8 个渲染请求 / 8 份 WAV；3 组对照 byte-identical；事件轨迹 12/12；目录对账 allPassed。
- M2-R-12a：10 个渲染请求 / 10 份 WAV（5 组 WAV 对照全部 byte-identical）；深度探针 12/12；TL 探针两种目录排列一致拒绝。
- M2-R-13b：两次独立冷会话各 10/10 渲染，共 20 份 WAV，跨会话 sha256 全同；WAV 分析 19/19；事件轨迹 27/27。
- M2-R-13c：单声道 4 个 + 立体声 2 个渲染请求，全部成功；WAV 分析 15/15；真实编辑器 UI 会话探针 9/9。
- 首批 21 组 WAV 对照：07 批 11 组 + 08 批 10 组，`m2r07-analysis.json` / `m2r08-analysis.json` 均 `allPassed: true`，差异样本 0；48 个渲染请求 / 45 份 WAV，3 个预期拒绝（必选音频、必选控制、全空混音器），渲染命令退出码 1 属预期。

## 3. 公共契约与格式变化（候选，待 Developer A 评审）

- **12a 深度语义**：嵌套深度按实际实例深度 + 定义子树高度判定，与目录顺序、缓存、兄弟复用无关；默认限制值不变（maxDepth 8、每定义 400 节点、总展开 2000）。
- **13b 采样 transport**：新增 `anae.sample-player@0.2.0`（`start`/`stop` event 输入、`loop` 0/1 参数）；0.1.0 与旧 v4 工程行为不变；同刻顺序沿用 M1-06。模块目录：28 个注册定义 / 27 个模块 ID，`sample-player@0.2.0` 为 `limited`（有匹配实测）。提案 [m2-r-13b-sample-transport.md](proposals/m2-r-13b-sample-transport.md)。
- **13c 会话素材规则**：打开 v4 工程不读取会话素材缓存，宿主绑定与定义 `samples[]` 只从本文件 embedded assets 解析；缺素材冷/热一致；另存按全部定义（含多层）`samples[]` 闭包嵌入 assets。候选纯函数 `resolveFormalProjectSampleUsage`。提案 [m2-r-13c-sample-session.md](proposals/m2-r-13c-sample-session.md)。
- **M1-06 目录订正**：模块分组由实际注册来源生成（24 内建模块 ID + 3 插件；28 定义/27 ID），`event-source` 归内建；无持久化格式变化。
- 文档：`docs/contracts/{soundgraph,plugin-sdk}.md` 已加候选说明；矩阵、任务卡、任务索引、STATUS/PROGRESS 已回填。

## 4. 复跑命令

```text
# 全量回归
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
npm run build:editor

# M1-06 目录订正 + 原事件证据
node work/m2-r-09/scripts/enumerate-registry.mjs
node work/m2-r-09/scripts/check-measured-cases.mjs
node work/batch2-20261206/tools/build-m1-06-cases.mts
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m1-06/render-input.json
node work/batch2-20261206/tools/analyze-m1-06.mts
node work/batch2-20261206/tools/probe-m1-06-events.mts

# M2-R-12a
node work/batch2-20261206/tools/tl-probe-depth-order.mjs
node work/batch2-20261206/tools/probe-m2r12a-depth.mjs
node work/batch2-20261206/tools/build-m2r12-cases.mts
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r12/render-input.json
node work/batch2-20261206/tools/analyze-m2r12.mts

# M2-R-13b
node work/batch2-20261206/tools/build-m2r13b-cases.mts
node work/batch2-20261206/tools/probe-m2r13b.mts
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13b/render-input.json
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13b/render-input-run2.json
node work/batch2-20261206/tools/analyze-m2r13b.mts

# M2-R-13c
node work/batch2-20261206/tools/build-m2r13c-cases.mts
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input.json
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13c/render-input-stereo.json
node work/batch2-20261206/tools/analyze-m2r13c.mts
node work/batch2-20261206/tools/probe-m2r13c-session.mjs

# 首批 21 组 WAV 回归
node work/m2-r-07-09/tools/build-07-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r07-render.json
node work/m2-r-07-09/tools/analyze-07.mts
node work/m2-r-07-09/tools/build-08-cases.mts
node work/m2-r-07-09/tools/render.mjs work/m2-r-07-09/inputs/m2r08-render.json
node work/m2-r-07-09/tools/analyze-08.mts
```

注意：包含预期拒绝样本的渲染批次退出码 1，判定以 `results.json` 逐样本与 `analyze-*.mts` 的 `allPassed` 为准；Chrome 需完全访问 shell（5193/9356 端口），写完中文文档用 UTF-8 工具。

## 5. 失败样例与诊断

| 场景 | 结果 |
| --- | --- |
| 10 层定义链，两种目录顺序 / 缓存子树 / 兄弟共用依赖 | 均 `UNSUPPORTED_CAPABILITY`，消息含 `exceeds 8` 或 `9 levels`；9 层边界两种顺序允许 |
| sample-player 0.2.0 loop 非 0/1、未知时间线事件端口、非事件生产者驱动 start | 定位诊断（`INVALID_GRAPH` / `UNSUPPORTED_CAPABILITY`） |
| 缺素材 v4（冷/热会话） | 打开提示 + 渲染定位 `INVALID_GRAPH`（internal sample node `a / hit`，含内容 ID 与实例路径） |
| 16 MB 工程素材边界 | 恰好 16 MB 接受，超 1 字节拒绝（`超过 16 MB`） |
| 0.2.0 定义携带 samples 的旧读取器 | 仍为静默丢字段反例（13a 矩阵保留）；0.3.0 被旧读取器明确拒绝 |
| 有损 v3 / 穷举旧格式 | 13a 迁移矩阵重跑退出 0，行为不变 |

## 6. 未覆盖与待确认

- 13b 未覆盖：真实可听实时试听、真实立体声素材的 transport、嵌套定义内的 0.2.0 transport、UI 面板双版本切换/点击级连线。
- 13c：16 MB 边界在工程读取/保存层测试，未在浏览器灌 16 MB 素材；多素材/嵌套定义的“点击另存”仅由 formal 渲染与 roundtrip 覆盖，UI 下载→再打开只覆盖单素材完整工程。
- 模块目录：18 个注册定义仍无模块级数值证据；实时/44.1 kHz/legacy 路径无模块测量（沿用前批结论）。
- 四份公共契约仍待 Developer A 评审；12a 深度限制契约、13b 播放控制契约、13c v4 自包含素材规则需要正式确认。
- 本批未提交未推送；由 Tech Leader 统一复验后提交。

## 7. 文件清单（本收尾批相对基线 2a0de26）

**修改**：`packages/soundgraph/src/subgraph.ts`（12a 深度）；`packages/renderer-webaudio/src/index.ts`、`apps/anae-editor/src/engine.ts`（13b transport 与 0.2.0 注册）；`apps/anae-editor/src/{App.vue,formal-project.ts}`（13c 会话隔离与纯函数）；`packages/sdk/src/{module-behaviors.ts,query.ts}`（0.2.0 记录与能力说明）；`tests/anae-editor/{module-catalog,nested-subgraphs,subgraph-ports}.test.ts`；`work/m2-r-09/scripts/enumerate-registry.mjs`；`work/m2-r-09/README.md`；`work/m2-r-07-09/tools/render.mjs`（formal 模式用纯解析函数）；`docs/contracts/{soundgraph,plugin-sdk}.md`；`docs/development/module-catalog-matrix.md`；`docs/development/tasks/{README.md,plan/m1-core.md,plan/m2-r-soundgraph.md}`；`docs/{STATUS.md,PROGRESS.md}`；`work/m1-06-repro/result.json`。

**新增**：`tests/anae-editor/{formal-project-samples,sample-player-transport}.test.ts`；`work/batch2-20261206/tools/{tl-probe-depth-order.mjs,tl-probe-sample-ui.mjs,probe-m2r12a-depth.mjs,build-m2r13b-cases.mts,probe-m2r13b.mts,analyze-m2r13b.mts,build-m2r13c-cases.mts,probe-m2r13c-session.mjs,analyze-m2r13c.mts,...}`；`work/batch2-20261206/{proposals/m2-r-13b-sample-transport.md,proposals/m2-r-13c-sample-session.md,evidence/m2r13b,evidence/m2r13c,evidence/m2r12/depth-limit.json,evidence/tl,...}`。

**未改动**：SoundGraph 0.2.0 持久化格式、工程 v4 封装字段、0.3.0 定义字段（13b/13c 均未改格式）；旧工作区与首批提交历史。文件级清单见 `git-state/batch2-changes.json`。

## 8. Tech Leader 复验建议

1. 在基线 `2a0de26` 干净副本上覆盖本批文件（清单见 `git-state/batch2-changes.json`），保留 Programmer 副本与 TL 复验副本。
2. 跑 §4 全量回归：616/616、Python 11/11、vue-tsc 0、build 0；目录枚举/对账退出 0。
3. 复跑四卡证据：核对 `catalog-reconciliation.json`、`depth-limit.json`、`m2r13b/{wav-analysis,event-traces}.json`、`m2r13c/{ui-session,wav-analysis}.json` 的 `allPassed` 与 §2 读数；TL 探针（depth-order、sample-ui）复跑。
4. 复跑首批 21 组 WAV（48 请求/45 WAV，3 个预期拒绝，两个分析脚本 allPassed、差异样本 0）。
5. Developer A 评审四份契约/格式提案后，由 Tech Leader 提交并推送；第二批关口通过后进入 M2-R-14 → M2-R-10 → M2-R-06。

## 9. M2-R-13d 收尾补丁（2026-12-06）

- **问题**：v4 内嵌素材与子图采样槽使用旧声明 ID（如 `local-1234567890abcdef`）时，`loadProjectAssets` 的 resolved 以声明 ID 为键；槽先被 remap 成内容 ID，随后用内容 ID 查同一映射会漏，导致普通打开误报定义内部素材缺失、渲染 `INVALID_GRAPH`。
- **修复**：`resolveFormalProjectSampleUsage` 用本文件 resolved 值建立内容 ID 索引，素材解析顺序为“本文件声明 ID → 本文件内容 ID”，只在本文件已核对素材内查找，不读会话缓存（13c 规则保持）。无格式版本变化。
- **验证**：`evidence/m2r13d/` —— formal 4 组旧标识 vs 内容标识工程 WAV byte-identical（5/5 检查）；真实编辑器 UI 13/13（冷/热打开同 sha、另存 v4 后干净页面重开同 sha、定义槽/loadedIds 归一为内容 ID、原文件不变）；TL 原探针修复后 aliasCold/aliasWarm 渲染成功且与 canonical 同 sha256；同内容多标识去重为 1 个内容 ID；嵌套槽与旧 v4 宿主绑定归一；真正缺素材冷/热诊断逐字段一致（13c 探针重跑）。
- **测试**：`tests/anae-editor/formal-project-samples.test.ts` 10 项（新增 5 项旧标识/多标识/嵌套+宿主/内容槽别名文件/缺素材 warm）。
- **复跑**：`node work/batch2-20261206/tools/build-m2r13d-cases.mts` → `node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json` → `node work/batch2-20261206/tools/analyze-m2r13d.mts` → `node work/batch2-20261206/tools/probe-m2r13d-session.mjs`；TL 探针 `node work/batch2-20261206/tools/tl-probe-embedded-alias.mjs`。
- **回归读数**：Node 621/621、Python 11/11、vue-tsc 0、build 0；四卡证据重跑 allPassed；首批 21 组 WAV 对照 allPassed、差异样本 0（48 请求/45 WAV、3 个预期拒绝）。
- **未覆盖**：UI 点击级只覆盖单层旧标识工程的打开/另存/重开；嵌套与同内容多标识另存由 formal 渲染与 Node 测试覆盖；真实可听试听/立体声素材组合未额外跑浏览器。

## 10. M2-R-13e 单独交付

文件内别名与内容标识重叠的修复已在独立 Programmer 副本完成。这里保留补丁、真实普通界面和离线 WAV 对照，以及原反例和缺素材回归。待 Tech Leader 独立复验及第二批公共契约评审。 [13e 交付](evidence/m2r13e/README.md)
