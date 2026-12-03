# M2-50c · 按实际输出区分子图并校验导入内容

- **负责人** Developer A。
- **前置** [M2-50b](m2-50b-subgraph-export-identity.md)。
- **状态** Tech Leader 独立复验通过。换输出端可生成不同定义，坏文件路径提示及历史保护通过。旧参考 WAV 逐字节一致；新增高电平四声部案例的输出对照见 [复验记录](../../PROGRESS.md#2026-12-03--core-收尾与-agent-离线独立验收)。

## 复现与影响

- 打开同一份 FM → 增益工程的两个保存版本。一个输出从增益节点接出，另一个从 FM 节点直接接出。框选相同节点并分别导出定义。两份定义的输出节点不同，WAV 峰值分别为 0.4 和 1.0，但当前导出使用同一 ID 和版本，第二份无法导入同一工程。定义身份计算未纳入实际输出。
- 通过文件入口导入 `nodes: [null]` 的定义，浏览器抛出未处理异常，编辑器没有显示当前文件的错误。缺整项 `nodes` 的上一轮复现已修复。 [浏览器复现](../../../work/tech-leader-m2-52-edge/edge-result.json)

## 执行交接

- 范围为 `apps/anae-editor/src/` 的试用定义导出和导入、对应测试、样例和任务记录。从已验证、将实际写出的定义算新 ID，纳入输出端点和实际序列化内容。重新打开并导入时以文件自带 ID 和版本为准，现有定义保持可读。
- 文件与粘贴共用结构校验，覆盖数组内的 `null`、错误端点、参数映射和定义字段路径。需要移除重复校验时优先复用工程读取器的定义校验。失败保留画布、修订、定义目录及撤销记录。
- 实际导出同图不同输出的定义，验证两个 ID 不同，能在同一画布导入、保存和重开。测量实际 WAV，复跑 220／330 Hz 双定义共存、旧 ID 可读和坏文件。运行定向测试、全套测试、契约、类型检查和编辑器构建。公共 SDK 与文件版本沿用现状。回退只撤本次定义导出与校验改动。

## 2026-12-03 · 实施与验证记录

### 改了什么

- `subgraph-author.ts`：新增 `definitionContentId`，按即将写出的定义内容计算编号，内容包括 schemaVersion、version、description、输入输出端口、公开参数与目标、节点（含 layer、参数、包络、locked）、内部连线和 `output` 端点。输出端点换了，编号就换。`definitionFromSelection` 的 `id` 改为可选；省略时用内容编号，显式给定则沿用原编号。参数值越界改为返回失败，不再抛异常。
- `subgraph-project.ts`：新增 `parseDefinitionValue` 和 `validateDefinitionModules`。前者做带路径的结构校验，逐项检查端口、`nodes[i]`、`connections[i].from/to`、`parameters[i].targets[j]` 和 `output`，不会因为 `null` 或错误类型抛异常；后者检查模块已注册、公开参数目标确实由该模块声明。工程读取器 `parseDefinitions` 改为复用这条校验，导入按钮复用同一函数。
- `App.vue`：导出直接用定义自带的编号；导入的文件与粘贴共用 `validateImportedDefinition`，并传入当前模块表；文件读取、JSON 解析和后续处理各自捕获异常，失败时提示带路径，画布、定义目录和历史不动。
- 旧文件按文件自带 `id`／`version` 读取，不按内容重算，因此 M2-50b 及更早的定义文件继续可用。

### 复现步骤

```powershell
# 1. 启动开发服务（本机实测端口 5212）
npm.cmd exec -- vite --config vite.anae-editor.config.ts --host 127.0.0.1 --port 5212 --strictPort
# 另开终端，用独立用户目录启动 Chrome 并开放 CDP 9266
& "C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --remote-debugging-port=9266 `
  --user-data-dir="D:\Intern\ANAE\sonic-kiln-starter\work\github-m2-22c-publish\work\m2-50c\chrome" `
  --no-first-run --no-default-browser-check --disable-gpu --autoplay-policy=no-user-gesture-required about:blank
# 2. 跑完整流程
node work/m2-50c/run-m2-50c.mjs
```

脚本用同一份 `work/m2-50/author-source.soundgraph.json` 派生出输出接在 FM 节点上的版本，分别打开、框选 `fm` 和 `amp`、导出定义，再导入 `work/m2-50c/host.soundgraph.json` 组成四实例工程。

### 实际结果

- 复现：两份定义的 `output` 分别为 `{nodeId:"amp"}` 和 `{nodeId:"fm"}`，编号分别为 `anae.subgraph.user-2cd00fd6e9904801` 和 `anae.subgraph.user-dc2e24579cd1ea96`，不再相同。两份源工程 48 kHz 立体声 0.5 秒 WAV 峰值 13107（0.4 增益）和 32768（直出），字节不同。
- 同工程导入：两份定义都提示「已导入」，各放置两份实例，共 4 个调用节点加混音节点；连线到 `in1`–`in4` 后调 `call-3e03f6a6…` 的 `frequency` 220→316，修订 0→7，WAV 随之改变。
- 坏定义（文件与粘贴各两例）：`nodes:[null]` 提示 `nodes[0] is not an object`；坏端点提示 `output.portId is missing`；坏参数映射提示 `parameters[0].targets[0].parameterId 'nope' is not declared by anae.fm@0.1.0`；坏连线提示 `connections[0].to.nodeId 'nope' does not reference a node`。四次失败后修订仍为 7、卡片数仍为 5、无未处理异常；随后 Ctrl+Z 恢复 220、Ctrl+Y 回到 316。
- 保存重开：另存 `work/m2-50c/downloads/m2-50c-mixed.soundgraph.json`，含两份定义（输出分别为 `amp` 和 `fm`）与 4 个调用；新开页面重开后修订 9，调过的值仍为 316，导出 WAV 与保存前最大差 1 LSB（96,000 个采样中 4 个）。
- 已有四实例工程复测：`tests/fixtures/handoff/multi-project.soundgraph` 导出与 `tests/fixtures/handoff/multi-reference.wav` **逐字节相同**（96,044 字节，`12c38179…`）。
- 产物：[结果](../../../work/m2-50c/m2-50c-result.json) · `work/m2-50c/downloads/`（定义、工程、WAV） · `work/m2-50c/source-bypass.soundgraph.json`

### 测试与命令

```powershell
node --test tests/anae-editor/subgraph-author.test.ts tests/anae-editor/subgraph-project.test.ts tests/anae-editor/formal-project.test.ts   # 21 项通过
npm.cmd test                                                                                                                                # 346 项通过
python -m unittest discover -s tests/contracts -p 'test_*.py'                                                                               # 11 项通过
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json                                                                      # 通过
npm.cmd run build:editor                                                                                                                     # 通过
```

新增测试 4 项：同一选区不同输出得到不同编号并能共存保存；内容相同编号稳定且重复导出被拒；参数越界返回失败；`null` 条目、坏端点、坏参数映射共 10 个路径各自命中；未知模块与未声明目标参数带路径。本轮自测时全套 339 项通过；M4-01 加入 7 项本地替身测试后，全套 346 项通过。11 项契约测试、契约类型检查和编辑器构建通过。

### 需要 Tech Leader 确认的一点

同一修订连续导出时，这个四声部混音工程的 WAV 会出现最多 1 LSB 的差异（实测 96,000 个采样中 4 到 8 个，偏差为 1）。同一页面连续导出三次，两次结果互不相同。作为对照，未改动的 M2-50b 四实例工程连续导出三次逐字节相同，且与仓库参考 WAV 完全一致。这条差异来自 Chrome 离线渲染的浮点求和顺序，不是本次改动的功能差异；上面「保存重开」的比较按 ±1 LSB 判定，并同时给出逐字节结果。是否把 1 LSB 作为后续 WAV 对照的统一口径，需要统一复验时确认。

### 已知限制

- 导入失败的提示改成了带路径的英文结构描述（例如 `nodes[0] is not an object`），界面外层仍是中文「无法导入子图：」。缺整项 `nodes` 的提示也由「子图定义缺少 nodes 数组」变为 `nodes is missing`，行为仍是拒绝。
- 编号按内容计算，同一选区导出两次得到同一编号，第二次导出会提示「已存在，相同内容无需重复导出」。这是有意的重复保护。
- 回退：只撤 `subgraph-author.ts`、`subgraph-project.ts` 和 `App.vue` 的本次改动及 4 项测试，旧定义文件仍按自带编号读取。
