# M2-R-13 子图内部采样与迁移：数据模型、旧读取器实测与 v4/v5 决策

- 任务：`task-10` / M2-R-13（候选实现与证据，未提交、未推送）
- 工作副本：`work/anae-batch2-20261206`（分支 `agent-real-model-validation`，基线 `2a0de26`；本机无 git 可执行文件，未做任何提交）
- 证据根目录：`work/batch2-20261206/evidence/m2r13/`
- 设计输入：`work/batch2-20261206/brief/m2-r-11-13-design.md` §4
- 状态：13a（定义内采样 + 展开注入 + 工程读写 + 迁移矩阵）候选完成；**13b（`anae.sample-player@0.2.0` 的 start/stop/loop 传输语义）未实现**，见 §9 未覆盖项

## 0. 结论摘要

1. **数据模型**：子图定义新增 `schemaVersion: "0.3.0"` 与可选 `samples: [{ localNodeId, assetId?, name? }]`。`assetId` 是素材原始字节的 SHA-256 内容身份（沿用 05f），不落任何会话 handle。SoundGraph 保持 0.2.0，工程封装**保留 v4**（`fileVersion: 4`）。
2. **旧读取器实测**：published 读取器（parser sha `50cc31d7…`）与上一批读取器（基线 HEAD，sha `e0ea0394…`）对含 0.3.0 定义的 v4 工程**都在 schemaVersion 处明确拒绝**，不生成工程值、不写源文件；两者都仍接受旧 v4（顶层采样）工程。反例实验证明：把 `samples` 塞进已被接受的 0.2.0 定义会被上一批读取器**静默丢弃且另存后消失**，这正是必须升定义版本、而不能沿用 0.2.0 的原因。
3. **决策**：按 brief §4.6 的判据保留 v4，只升定义版本，不升 v5。回退方式是撤回 `0.3.0` 识别；旧 v4 工程（不含 0.3.0 定义）完全不受影响。
4. **展开/引擎**：展开时按 `definitionId@version\0localNodeId` 把 assetId 解析为当前会话 handle 注入展开节点的 `sampleId`，展开结果 `SubgraphNodeSource.sample` 暴露 `{assetId, name, handle}`；`openTrialEngine(graph, catalog, bindings, sampleAssets)` 新增可选第 4 参。定义/工程文件永不持久化 handle。
5. **读数**：Node 全量 `595/595` 通过（基线 583 + 本卡 12）；`vue-tsc --noEmit` 通过；浏览器真实 Chrome WAV：封装工程与平铺参考**逐字节相同**（同 sha256），两个实例隔离渲染的逐样本和与合并渲染差 **445/12000 样本、最大 1 LSB**（16-bit 量化舍入），两次独立冷会话 7/7 渲染 sha256 全同；迁移/校验探针 28/28 通过。

## 1. 数据模型（C-7 候选）

### 1.1 定义 0.3.0

```jsonc
{
  "schemaVersion": "0.3.0",              // 0.1.0/0.2.0 读取行为不变
  "id": "anae.subgraph.impact",
  "version": "0.3.0",
  "description": "…",
  "inputs": [], "outputs": [], "parameters": [], "nodes": [], "connections": [],
  "samples": [                            // 可选；出现时按下列规则校验
    { "localNodeId": "hit", "assetId": "<64 位小写 sha256>", "name": "hit.wav" }
  ]
}
```

类型（`packages/soundgraph/src/subgraph.ts:99-123`）：

- `SubgraphSampleBinding { localNodeId: Id; assetId?: Id; name?: string }`
- `SubgraphDefinitionV3 { schemaVersion: "0.3.0"; …; samples?: readonly SubgraphSampleBinding[] }`
- `SubgraphDefinition` 联合类型加 V3；`NormalizedSubgraphDefinition`（`subgraph.ts:124-132`）把 0.3.0 归一为 0.2.0 端口模型并保留 `samples`，因此 SDK 等既有消费者不需要改类型。

与 brief 的差异及理由：

- 字段名用 `localNodeId`（brief 写 `nodeId`）：与 §4.4、任务要求的“定义、调用实例路径、local node”术语一致，避免与“调用节点 id”混淆。
- `assetId` 允许缺省（brief 也是可选）：区分“未绑定槽（编辑允许/执行拒绝）”与“声明了内容但本会话没有字节”两种诊断；任务卡失败样例表包含“未绑定槽”。
- `assetId` 只接受 64 位小写 SHA-256，或 `local-<16..64 hex>`（`samples.ts` 在无 SubtleCrypto 环境下的确定性回退指纹）；`isSubgraphSampleAssetId` 公开导出供工程读取器复用同一判定。

### 1.2 校验规则（实现在 `checkDefinition`，`subgraph.ts:470-560`；工程读取器 `subgraph-project.ts:392-448` 做同规则的带路径检查）

| 规则 | 结果 |
| --- | --- |
| 每个 `anae.sample-player` 局部节点必须有且仅有一条 `samples` 条目，缺省槽也要有（无 `assetId`） | `INVALID_GRAPH`，点名 `local sample-player node <id> has no samples entry` |
| 条目 `localNodeId` 必须是存在且 `moduleId === "anae.sample-player"` 的局部节点 | `INVALID_GRAPH`，分别报 `missing local node` / `not an anae.sample-player` |
| 同一 `localNodeId` 不得重复 | `INVALID_GRAPH` `declares samples for node <id> twice` |
| `assetId` 必须是内容身份 | `INVALID_SCHEMA`，工程读取器带 `subgraphDefinitions[i].samples[j].assetId` 路径 |
| 0.1.0/0.2.0 定义出现 `samples` 字段 | `INVALID_SCHEMA` `requires schemaVersion 0.3.0`（拒绝而非静默丢字段） |
| 0.1.0/0.2.0 定义出现 sample-player 节点 | `INVALID_GRAPH`，提示 `Upgrade the definition to schemaVersion 0.3.0 and declare its samples`；调用侧诊断还会带 `call <id>` |
| 0.3.0 无 sample 节点、无 `samples` | 合法（0.3.0 是加性版本） |

## 2. 展开、渲染与引擎（C-8 候选）

### 2.1 展开 API（`packages/soundgraph/src/subgraph.ts`）

- `ExpandSubgraphOptions` 新增（`subgraph.ts:145-163`）：
  - `sampleHandles?: ReadonlyMap<string, number>`：key 用公开辅助函数 `subgraphSampleHandleKey(definitionId, definitionVersion, localNodeId)` 生成，即 `` `${definitionId}@${definitionVersion}\u0000${localNodeId}` ``（`subgraph.ts:283-293`）。用精确版本 + 局部节点定位，嵌套实例因此不会串版本。
  - `requireSamplesBound?: boolean`：默认 **true**（执行准备 fail-closed）；工程读取/编辑显式传 false，保持“可以先打开编辑、执行时再报缺素材”。
- 嵌套展平（`flattenNestedCatalog`，`subgraph.ts:1038-1062,1187-1320`）保留 sample 槽：子定义的 `localNodeId` 按 `callId/localNodeId` 前缀嵌入父定义，assetId 原样传递；展平定义在含槽时以 0.3.0 形态再走一次 `checkDefinition`。M2-R-12 展平不再拒绝 sample 节点。
- 展开克隆节点时（`subgraph.ts:1479-1545`）：
  - 未绑定槽且 `requireSamplesBound` → `INVALID_GRAPH`：`Subgraph call a internal sample node hit (definition anae.subgraph.impact@0.3.0, instance path a) has no asset binding…`
  - 绑定但本会话无字节 → `INVALID_GRAPH`：同定位 + `needs content <sha256>, which is not available in this session`。
  - 解析到 handle → 展开节点 `parameters.sampleId = handle`（handle 只存在于本次展开的派生图，作者图与文件均不变）。
- 反向来源 `SubgraphNodeSource` 新增可选 `sample: { assetId?, name?, handle? }`（`subgraph.ts:972-996`），两实例的 `instancePath`、`definitionId/version`、`localNodeId` 原样暴露，供引擎建立“展开节点 → 本会话素材”映射，诊断不需要展开 id。

### 2.2 引擎（`apps/anae-editor/src/engine.ts`）

- 新会话状态：`trialSampleAssets`（assetId → SampleAsset，模块级、会话内）与 `activeExpandedBindings`（展开节点 id → SampleAsset，每次执行准备刷新）。
- `openTrialEngine(graph, catalog, bindings = new Map(), sampleAssets = new Map())`（`engine.ts:383-397`）：第 4 参向后兼容；`previewEngineFor`、import 回滚等重建路径都传当前 `currentTrialSampleAssets()`（`engine.ts:410-419`、`App.vue:2467,2495`）。
- `expandTrialGraph`（`engine.ts:161-207`）：从 catalog + `sampleAssets` 生成 handle 表，调 `expandSubgraphsWithSources`（默认严格），把 `sources[].sample.assetId` 解析回素材写入 `activeExpandedBindings`。
- `sampleResolver` 同时查作者图绑定表与展开绑定表（`engine.ts:305-320`）；render/preview/duration/export-duration 仍走同一个 `planForExecution`（`engine.ts:280-289,440-466`），因此四入口使用同一素材与实例映射。
- 两个实例各自创建独立 `AudioBufferSourceNode`（渲染器 `packages/renderer-webaudio/src/index.ts:1248-1264` 未改）：共享同一份不可变 PCM，播放/参数状态各自独立。

## 3. 工程读取/另存与迁移

### 3.1 打开 v4（`App.vue openFormalFile`，`App.vue:2752-2851`）

1. `parseFormalProject`（`formal-project.ts:154`）用 authoring 模式展开（`requireInputsConnected:false`、`requireSamplesBound:false`），读取行为保持宽松。
2. `loadProjectAssets(embedded, { verifyAssetId:false })` 按内容登记素材，沿用 05f 的 `resolved/remapped` 语义。
3. `remapDefinitionSampleAssets`（`formal-project.ts:131-152`）把定义槽里声明的 placeholder id **仅在内存中**改写为解析出的内容 id；源文件不动。
4. 定义引用但文件中缺字节：**允许打开**（便于先打开再补素材），`message` 提示缺 N 个内部素材；首次执行准备给出定位诊断（§2.1）。
5. `openTrialEngine(..., bindings, sampleAssets)`；`trialDefinitions` 存改写后的定义。

### 3.2 另存 v4（`App.vue:2266-2312`）

- 素材收集 = 顶层 `sampleBindings` ∪ `definitionSampleAssetIds(trialDefinitions)`（`formal-project.ts:113-128`），按 assetId 去重；16 MB 上限；声明了但本会话找不到字节 → **拒绝保存**并保留当前工程（不写缺字节工程）。
- 定义随 `trialDefinitions` 原样写入，**不自动改写 schemaVersion**（0.1.0/0.2.0/0.3.0 混合保留，见混合定义测试）。

### 3.3 迁移矩阵（实测）

| 输入 | 读取器 | 实测结果 |
| --- | --- | --- |
| v1 工程 | 当前 `parseProject` + `migrateLegacyToFormal` | 接受，转 v4 后可重开（`probe.json` migration） |
| v2 工程（含素材/绑定） | 同上 | 接受，素材/绑定/名称保留 |
| 合法 v3 试用工程 | `parseCandidateProject` + `migrateTrialToFormal` | 接受，调用图/定义/布局/计划不变（既有 `formal-project.test.ts` 亦覆盖） |
| 有损 v3（采样节点无资产字节） | `migrateTrialToFormal` | 拒绝：`graph.nodes[5] (sample-lossy) is an anae.sample-player, but the v3 trial candidate has no asset bytes or sample binding; migrating would lose the material.` |
| 旧 v4（顶层采样，无定义） | 当前 `parseFormalProject` + 浏览器渲染 | 接受；渲染非静音，sha256 与两次冷会话一致（`legacy-top-level`） |
| 新 v4（0.3.0 定义内采样） | 当前 `parseFormalProject` | 接受，`subgraphDefinitions[0].schemaVersion === "0.3.0"` |
| 混合 0.2.0 + 0.3.0 定义 | 当前 `parseFormalProject` / 另存 / 重开 / 渲染 | 接受，版本原样保留，两个实例都出声 |
| 不合法素材标识（`assetId:"not-a-content-id"`） | 当前 `parseFormalProject` | `INVALID_SCHEMA`，带 `samples[0].assetId` 路径 |
| 缺素材（定义引用但 assets 为空） | 当前打开 + 执行准备 | 打开成功；首次渲染 `INVALID_GRAPH`，含定义/实例路径/local node/assetId |

另：v3 试用封装不携带素材字节，所以含内部采样定义时**保存候选工程被拒绝**（`subgraph-project.ts:692-727`），`App.vue` 打开 v3 试用文件也给出改用 v4 的提示（`App.vue:2694`）；不存在“v3 静默丢素材”的路径。

## 4. 旧读取器实测矩阵（v4 vs v5 判据）

复跑命令：

```powershell
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs
```

读取器副本（字节原样，sha256 记录在矩阵里）：

| 编号 | 读取器 | parser sha256 | 输入：含 0.3.0 定义 + 内部采样 + assets 的 v4 | 判定 |
| --- | --- | --- | --- | --- |
| M1 | published（首批发布的旧读取器） | `50cc31d7cb0ef9a72e78fdeb8cf910d6838d74570df48eb9abd02b9c35ed53e9` | `INVALID_SCHEMA` · `subgraphDefinitions[0].schemaVersion must be 0.1.0` | **明确拒绝** |
| M2 | published | 同上 | 旧 v4（顶层采样、无定义） | 接受（与首批记录一致） |
| M3 | 上一批（基线 HEAD `2a0de26`） | `e0ea0394bc6cf4a9c894c159efe60443700b4e355de310cce8db534c06ba59a1` | 含 0.3.0 定义的 v4 | `INVALID_SCHEMA` · `subgraphDefinitions[0].schemaVersion must be 0.1.0 or 0.2.0` | **明确拒绝** |
| M4 | 上一批 | 同上 | 0.2.0 定义里塞 `samples` 字段（静默丢数据实验） | 接受，但解析结果无 `samples` 字段，重新序列化后同样没有 → **静默丢字段确认** |
| M5 | 当前读取器 | `e0ea0394…`+本卡改动 | v1/v2/v3 合法/有损/旧 v4/新 v4/混合/缺素材/错标识 | 见 §3.3，全部符合预期 |

结论与 caveat：

- 源文件在 probe 前后 sha256 不变（`sourceFilesUnchanged: true`），拒绝发生在解析阶段、不覆盖文件。
- 两个旧读取器副本按字节保存于 `evidence/m2r13/legacy-reader/{published-50cc31d7,previous-2a0de26}/`；运行时只把 `../../../packages/...` 的 import 说明符改写为当前工作副本的绝对 file URL（写入 `.patched/`），parser 逻辑本身未改。0.3.0 的拒绝发生在 schemaVersion 检查、早于任何图展开，因此当前 `packages/soundgraph` 的行为不影响该判定；此 caveat 已写入 `matrix.json`。
- M1 为**本次实测**（从 `work/anae-m2r-main-20261206` 取回与首批 `old-reader-result.json` 相同 sha 的副本），不是继承证据；与既有 `work/m2-r-07-09/legacy-reader/old-reader-result.json` 的 0.2.0 结论一致。

## 5. v4 / v5 决策

判据（brief §4.6，先写死再实测）：

- 保留 v4：旧读取器对含 0.3.0 定义的 v4 **明确拒绝**、旧 v4 仍可读、新读取器读 0.1.0/0.2.0/0.3.0 与旧 v4 均正常。
- 升级 v5：出现“静默接受后丢字段/丢绑定”，或需要改 `graph`/顶层既有语义。

实测满足保留 v4 的全部条件；静默丢字段只在 **沿用 0.2.0 携带 samples** 时发生（M4），而 0.3.0 版本门把它变成显式拒绝。因此：

**决策：保留 `fileVersion: 4` 工程封装，子图定义升为 0.3.0，不升 v5。**

- 不升 v5 的理由：(a) v4 顶层结构、`graph`、`assets`、`sampleBindings` 的语义都不需要改，内部采样是“定义自带资源依赖”，塞进定义版本即可；(b) 升 v5 会让所有既有 v4 工具/读取器拒绝整份文件，迁移面更大；(c) 旧工程不含 0.3.0 定义，零回归。
- 回退：删除/绕过 `0.3.0` 识别即可回到 07/12 状态（旧 v4 工程字节不变）；新工程若被旧读取器打开会得到显式 `INVALID_SCHEMA`，不会误读。
- 风险：若有第三方工具**只按 `fileVersion` 判断兼容性**而忽略定义版本，它会认为文件仍兼容；实测的两个读取器都会解析 `subgraphDefinitions`，所以都在定义处拒绝。若后续发现其他消费者只认 `fileVersion`，再评估 v5（把“定义含 0.3.0”作为升 v5 的触发条件，保持只读迁移/另存/保留原件规则）。

## 6. 公共契约变化清单（交 Developer A）

| 变更 | 位置 | 性质 | 兼容证据 |
| --- | --- | --- | --- |
| 定义 `schemaVersion: "0.3.0"` + 可选 `samples[]`（`SubgraphSampleBinding`、`SubgraphDefinitionV3`） | `packages/soundgraph/src/subgraph.ts:99-123`、`packages/soundgraph/src/index.ts` | 加性（新版本识别，旧版本读取不变） | 0.1.0/0.2.0 行为经既有 78 项子图/工程测试；旧读取器 M1/M3 显式拒绝 |
| `normalizeSubgraphDefinition` 返回类型 = `NormalizedSubgraphDefinition`（V2 + 可选 samples）；`SubgraphDefinition` 加 V3 | 同上 | 加性类型放宽 | `packages/sdk/src/query.ts` 未改即通过类型检查 |
| `ExpandSubgraphOptions.sampleHandles` / `requireSamplesBound`；`subgraphSampleHandleKey` / `subgraphSampleBindings` / `isSubgraphSampleAssetId` 导出 | `subgraph.ts:145-163,278-309` | 加性 | 现有 `expandSubgraphs*` 调用方零改动；sample-free 图行为不变 |
| `SubgraphNodeSource.sample?` | `subgraph.ts:972-996` | 加性可选字段 | 既有 12 来源测试不改仍绿 |
| `openTrialEngine` 第 4 可选参 `sampleAssets`、`currentTrialSampleAssets()` | `engine.ts:383-397,438-440` | 加性 | 旧 3 参调用（既有测试/工具）不改 |
| 工程读写语义：v4 定义内素材随文件携带；缺字节打开允许/执行拒绝；另存拒绝缺字节；候选 v3 拒绝含采样定义 | `formal-project.ts`、`subgraph-project.ts`、`App.vue` | 语义（v4 结构不变） | 05f 顶层采样回归、旧 v4 浏览器 WAV、两次冷会话 |

**未改**：SoundGraph 仍 0.2.0；模块目录不变（仍只有 `anae.sample-player@0.1.0`）；未改 `packages/sdk/src/module-behaviors.ts`、`docs/**`、已有 21 组 WAV 证据。

## 7. 测试与证据（实际读数）

```powershell
# Node 全量（基线 583，本卡 +12 = 595）
node --test --test-isolation=none tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts tests/agent/*.test.ts services/agent-runtime/test/*.test.ts services/api/test/*.test.ts
# -> tests 595 / pass 595 / fail 0

# 类型
node node_modules/vue-tsc/bin/vue-tsc.js --noEmit
# -> exit 0

# 本卡专项 Node 测试
node --test --test-isolation=none tests/anae-editor/subgraph-samples.test.ts
# -> 12/12 pass

# 证据装置（工作副本根目录执行）
node work/batch2-20261206/tools/build-m2r13-cases.mts      # 生成 v4/v3/v1/v2 夹具 + render 输入（确定性）
node work/batch2-20261206/tools/legacy-reader-m2r13.mjs    # M1–M4 旧读取器矩阵 + 静默丢字段实验
node work/batch2-20261206/tools/probe-m2r13.mts            # 28/28 检查通过（校验/注入/诊断/迁移/冷会话）
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input.json
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13/render-input-run2.json
node work/batch2-20261206/tools/analyze-m2r13.mts          # 10/10 检查通过
```

浏览器 WAV 实测（真实 Chrome，48 kHz 单声道，0.25 s）：

| 对照 | 读数 |
| --- | --- |
| 封装（0.3.0 定义内采样，2 实例 + mixer）vs 平铺（2 个顶层 sample-player + 同参数 gain + mixer） | sha256 相同 `32af584f6bf2…`，逐字节一致 |
| 同一封装工程在**新页面**重复渲染（`isolate:true`） | sha256 相同 |
| 两次独立 harness（新 Chrome + 新 vite）冷会话 7 组渲染 | 7/7 sha256 全同 |
| 实例 A 单独渲染 + 实例 B 单独渲染 vs 合并渲染 | 12000 帧中 445 个样本不同，**最大 1 LSB**（16-bit 各自量化后再相加的舍入），峰值 0.0687+0.2747≈0.3433 |
| 旧 v4 顶层采样工程 | 渲染非静音，跨冷会话 sha256 相同 |
| 混合 0.2.0/0.3.0 定义工程 | 渲染非静音，跨冷会话 sha256 相同 |
| 原始输入文件 | manifest 记录的每个夹具哈希不变；页面证据显示 `definitions:["anae.subgraph.m2r13-impact@0.3.0:0.3.0"]`, `sampleAssetCount:1` |

证据文件：`evidence/m2r13/{probe.json,wav-analysis.json,legacy-reader/matrix.json,inputs/manifest.json,render/run1,render/run2}`，复跑说明见 `evidence/m2r13/README.md`。

## 8. 实现文件清单（本卡改动）

- `packages/soundgraph/src/subgraph.ts`：0.3.0 类型/校验、samples 展平、handle 注入、来源暴露、诊断
- `packages/soundgraph/src/index.ts`：加性导出
- `apps/anae-editor/src/subgraph-project.ts`：0.3.0 解析、samples 路径校验、候选保存拒绝、读取展开宽松参数
- `apps/anae-editor/src/formal-project.ts`：迁移提示、`definitionSampleAssetIds`、`remapDefinitionSampleAssets`
- `apps/anae-editor/src/subgraph-author.ts`：0.3.0 定义的导入放宽（采样/事件/参数数量限制只对旧版本生效）
- `apps/anae-editor/src/engine.ts`：`trialSampleAssets`、handle 表、展开注入、resolver、四入口一致、`openTrialEngine` 第 4 参
- `apps/anae-editor/src/App.vue`：v4 打开装载定义内素材+内存 remap+缺素材提示、v4 另存携带定义素材+16MB+缺字节拒存、import/回滚重建传当前素材、v3 试用拒绝含采样定义
- `tests/anae-editor/subgraph-samples.test.ts`：12 项（校验正反例、展开注入/来源、两实例独立渲染、缺素材/未绑定诊断、干净会话重开、混合定义 v4 往返、旧 v4 顶层采样、目录未变）
- `work/m2-r-07-09/tools/render.mjs`：向后兼容的输入扩展（`mode:"formal"`，从 v4 工程装载素材后走与编辑器相同的 `openTrialEngine`；`preview`/`trial` 行为不变）
- `work/batch2-20261206/{tools,evidence/m2r13}`：夹具、探针、旧读取器矩阵、浏览器 WAV 与分析

## 9. 未覆盖项与风险（须在 13b/评审中处理）

1. **13b 未实现**：`anae.sample-player@0.2.0` 的 `start/stop` 事件输入与 `loop` 参数、真正的声音级停止/循环/复播尚未实现。本卡的“独立触发/合并/重开”证据是：两个实例各自独立 buffer source、独立参数、合并渲染 = 平铺、重复冷会话逐字节一致；**没有**“播放中 stop 再 start”的 WAV 证据。没有用 Gate 静音冒充停止（那是音频门限，不是 transport 停止）。
2. 模块目录未新增 0.2.0（避免与 lead 统一维护的 `module-behaviors.ts` 及 27 项对账冲突），因此本卡不改 `packages/sdk`。
3. 浏览器证据只覆盖 1 个素材、单声道、48 kHz、0.25 s；立体声素材、多素材不同 assetId、16 MB 上限边界未跑浏览器（Node 有上限/去重逻辑与 05f 既有测试）。
4. 冷会话 = 新 Chrome 进程 + 新 vite + 新页面，但同一 OS 会话；不是跨机器/跨版本。
5. `App.vue` 的打开/另存 UI 路径没有被浏览器点击级探针覆盖：`render.mjs` 的 `formal` 模式复刻了 `openFormalFile` 的纯函数步骤（parse→loadProjectAssets→remap→openTrialEngine→render），另存路径由 Node 测试覆盖（`definitionSampleAssetIds` + 重新 parse + 渲染）；真正的“下载文件→新一次点击打开”仍建议由 UI 探针补一轮。
6. UI 仍不能从画布选区直接产出 0.3.0 定义（选区封装仍写 0.1.0）；0.3.0 定义目前通过导入 JSON / 打开 v4 工程进入。这是有意的范围控制，不是缺陷隐瞒。
7. 保存闭包问题（brief R7，嵌套定义只写直接使用项）在本卡未修，属 M2-R-12 遗留；含内部采样的嵌套定义保存后可能仍丢间接依赖，需 12 收尾或 13b 处理。
8. 定义内采样的 assetId 若走 `samples.ts` 的 `local-…` 回退指纹（无 SubtleCrypto 的嵌入式浏览器），内容身份强度低于 SHA-256；读取器接受该格式以保兼容，评审需确认是否收紧。
9. `serializeFormalProject` 的类型仍是 `assets: readonly unknown[]`、`sampleBindings: Readonly<Record<Id, unknown>>`，本卡沿用；公共契约文档（C-7/C-8）需由 lead 回填 `docs/contracts/soundgraph.md`。

## 10. 需要 Developer A 评审的问题

1. C-7：`samples[]` 字段名/版本升级方案是否接受？`assetId` 可选（未绑定槽）+ `local-…` 回退格式是否同意？
2. C-8：v4 保留 + 定义 0.3.0 的决策证据是否足够？是否要求补做 v5 封装对照（即使实测无静默丢失）？
3. 缺素材策略：当前“打开允许、执行拒绝、另存拒绝缺字节、打开时提示缺 N 个”——是否同意，还是要求打开即拒绝？
4. `requireSamplesBound` 默认 true（执行 fail-closed）、读取显式 false 的默认值是否合适？
5. `SubgraphNodeSource.sample` 直接暴露会话 handle 是否可接受（仅内存、不进工程；查询层是否也需要公开）？
6. 13b 的 `anae.sample-player@0.2.0` 是否单独立项评审（模块目录 27→28、`module-behaviors.ts` 归 lead 统一改），本卡是否接受“transport 语义未实现、证据如实标注”？