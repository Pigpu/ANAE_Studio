# M2.5 · Architecture Migration & Native DSP Integration

以 `04828fecaf64aa1cd957bd6960d4e9efa08888a9` 为 M2-R 对照，在 `architecture-migration` 上迁移。项目负责人确认 02 的候选评估。Programmer 实施，Developer A 评审公共契约，Tech Leader 独立复验并记录结果。按技术依赖安排实施顺序，各编号均有交付和验收。

## M2.5-00 端到端最小原型

在 `work/architecture-migration/` 实现 Vue、FastAPI、Python Core 和 LabSound 的离线切片。复用仓库 JSON Schema、SoundGraph 0.2.0、`graph.apply` 和模块声明。前端经带预计修订的命令修改频率和增益，服务端渲染固定修订并返回 WAV。验收包括真实浏览器编辑和播放、测出两个音高、参数拒绝、修订冲突、重试和原子失败。修改范围为原型目录与迁移文档。依赖 01 的接口审计、02 的 Windows LabSound 探针和现有 Vue 构建依赖。

Windows Chrome 实测通过。两份 WAV 实测 220.01 Hz 和 440.03 Hz，浏览器拿到与直接 API 请求相同的字节。回归保留 Node 696/696、Python 契约 11/11 与原 Studio 构建。 [实测与复跑](../../../../work/architecture-migration/README.md)

## M2.5-02 四路线复验

范围是 LabSound、miniaudio + 成熟算法、Elementary C++ Runtime 和最小自有执行器。沿用首轮实测与 M2.5-00 已确认的边界。在 `work/m2-5-dsp-selection/` 放实验、复跑步骤和证据，在开发文档与 ADR 记录结论。输入由宿主提供，检查共享控制、跨块与同刻事件、换图首块、并行实例、释放、回调最大耗时及平台状态。按实际源码与依赖审许可证。选择单个生产执行架构，生产准入与原型验证分别记录。

项目负责人确认 miniaudio Node Graph 加按需引入的 DSP 算法为优先生产候选。Windows 与浏览器 WASM 的缓冲、样本和换图探针已通过，Linux 交叉编译已完成。后续宿主准入证据归入 09，完整声音行为归入 05 和 10。 [四路线报告](../../m2-5-dsp-route-evaluation.md) · [批准记录](../../../adr/0010-native-dsp-route-evaluation.md)

## 十项迁移任务

| 任务 | 依赖 | 交付与验收 | 状态 |
| --- | --- | --- | --- |
| M2.5-01 架构和依赖审计 | M2-R-06 | 映射保留、迁移、退役路径，盘点 27 模块 ID、28 版本及许可证，锁定公共兼容范围 | 两份审计完成 |
| M2.5-02 原生音频引擎选型 | 01 | 完成四路线比较，确定优先生产候选，列出正式准入缺口 | 候选已确认，生产准入待验证 |
| M2.5-03 Python Core 迁移 | 00、01 | 事务、去重、原子失败、锁、修订、快照和撤销复验 | 技术复验通过，接口差异待 A 复核 |
| M2.5-04 SoundGraph 与子图迁移 | 03 | 验证、展开、依赖、素材、公开参数、事件和版本全量复验 | 04a 技术复验通过 |
| M2.5-05 C++ Native Engine 整合 | 02、04a；批量迁移前验证 Windows 和 AudioWorklet 的原生切片 | 整合 27 个模块 ID 及对应的 28 个已验收版本定义，核对模块声音行为、离线与实时运行、调度、实例和回收 | 05d 静态延迟通过，兼容换图历史转 05e |
| M2.5-06 Python/C++ Binding | 05d 自测和 ABI 证据 | 验证 ABI、错误映射、所有权、缓冲区和线程模型 | 06c 技术复验通过 |
| M2.5-07 ANAE Python SDK | 03、04、05e 与 06c 及相关契约验收 | 通过同一 Core 创作、查询、保存、分析、试听和渲染，复验扩展入口 | 07b 通过复验；07c 技术复验与契约确认通过 |
| M2.5-08 FastAPI 与前端接口迁移 | 07 系列 SDK 和既有契约评审 | Studio 通过统一 API 操作工程，验证持久化、事件、错误和既有浏览器交互 | 08a 通过复验；08b 技术复验通过 |
| M2.5-09 最小跨平台 Runtime | 提前验证用 02 探针，正式验收依赖 05、06 | 用同一版本化运行资产验证 Windows 原生和 Chrome AudioWorklet，覆盖参数、事件、隔离、连续性和回收 | Chrome 提前验证通过，正式验收待前置 |
| M2.5-10 M2-R 全量回归与架构验收 | 03–09 | 验收无 AI 声音创作、同工程双入口、M2-R A–L 全量回归和旧实现退役，提交完整验收报告 | 待前置 |

## M2.5-03 Python Core 迁移

### 执行交接

- **目标**：迁移当前 Core 的公共编辑行为，使 Python 从同一工程快照执行 `graph.apply`，处理读取、批量事务、修订、锁、命令重试、单步撤销和提交事件。按普通图已有命令迁移，验证节点、连线、参数、包络、时间线、层、输出等操作。复用已验收的版本规则和 JSON Schema。
- **允许修改**：Python 实现放在 `packages/anae-core/python/`，测试放在 `tests/python-core/`，复跑材料放在 `work/m2-5-core-migration/`。可以调整 `work/architecture-migration/` 的 Python 接线，让原型使用这套 Core。结果写回本卡和 `docs/PROGRESS.md`。正式 Studio 接线归 08，完整子图和工程文件迁移归 04，执行和音频算法归 05。
- **源码基线**：[现有 TypeScript Core](../../../../packages/anae-core/src/index.ts) · [已有撤销语义](../../../../packages/sdk/src/subgraph-workspace.ts) · [公共契约](../../../contracts/README.md) · [端到端原型](../../../../work/architecture-migration/README.md)
- **实现顺序**：先建立从相同初始图和命令序列读取证据的对照，再把通用 Python Core 从单音原型的渲染准备中拆出。以现有基本类型、模块校验和错误契约为准。完成普通图编辑事务后，将原型调用改用同一套 Core，保持原型回归可复跑。
- **验收**：同样的图和操作序列得到一致的快照、修订和错误。失败整批回滚，保留原状态且不发提交事件。同一命令重试只提交一次，复用 ID 改内容会被拒绝。并行提交同一修订只成功一次。锁须覆盖参数和会影响锁定范围的结构变更，并对照同批解锁路径。撤销恢复数据、修订单调推进，已撤销命令 ID 无法重新写入。普通图域以此验收，跨定义的撤销和版本保护在 04 接续。另测调用方无法借快照引用改写 Core，以及原型继续能改参、返回修订和试听。
- **复跑命令**：从迁移根目录运行 `python -m unittest discover -s tests/python-core -v`、`python -m unittest discover -s tests/contracts -v`、`node --test packages/anae-core/src/index.test.mts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/subgraph-version-guards.test.ts` 和 `npm test`。按原型 README 启动服务后复跑 `verify-api.py`。对照工具实际命令与读数写入交付。
- **交付证据**：文件清单、兼容与差异清单、同输入的 Python 与基线结果、失败诊断及一次可运行的原型操作。发现经批准的语义无法在当前范围内复用时，提供最小复现交 Tech Leader 和 Developer A 核对。

### 交付记录 · Programmer，2026-12-07

**文件清单**

- 新增 `packages/anae-core/python/anae_core/`：`__init__.py`、`core.py`（`create_anae_core`、`apply`、读取、模块查询、`last_commit`、`undo`）、`validation.py`（`packages/soundgraph/src/validation.ts` 的移植）、`errors.py`、`schema.py`；使用说明 `packages/anae-core/python/README.md`。
- 新增 `tests/python-core/`：`support.py`、`fixtures.json` 与 9 个测试模块，分别是 `test_core_queries`、`edits`、`transactions`、`locks`、`idempotency`、`revisions`、`snapshots`、`undo`、`validation`。
- 新增 `work/m2-5-core-migration/`：`README.md`、`results.json`、`run-scenario.mts`（TypeScript 基线驱动）、`run_scenario.py`（Python 驱动）、`compare.py`、`scenarios/` 下 5 个场景文件、`evidence/` 与 `logs/`。
- 修改 `work/architecture-migration/core.py`，让原型使用这套 Core；修改 `work/architecture-migration/verify-api.py` 中随错误形状变化的断言。

**复跑命令**

```powershell
python -m unittest discover -s tests/python-core -v
python work/m2-5-core-migration/compare.py
python work/m2-5-core-migration/fuzz.py
node --test packages/anae-core/src/index.test.mts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/subgraph-version-guards.test.ts
python -m unittest discover -s tests/contracts -v
npm test
```

原型的启动与验证命令见 `work/m2-5-core-migration/README.md`。浏览器探针要在 API 探针之后运行，它对比两者下载到的负载。

**实际读数**

| 项目 | 结果 |
| --- | --- |
| Python Core 套件 | 125 项通过 |
| Python 与 TypeScript 同输入对照 | 5 个场景文件、22 个场景、126 步，快照与错误码差异 0，错误消息差异 0 |
| 随机差分对照 | 3 个种子共 240 个场景、2160 步，差异 0 |
| Core 专项 | 38/38 |
| Python 公共契约 | 11/11 |
| `npm test` | 696/696 |
| 原型 API，修订 1 | 220.0127 Hz，峰值 0.1200，`sha256 5bffdf46…338a6d` |
| 原型 API，修订 2 | 440.0280 Hz，峰值 0.0800，`sha256 a5410f9b…32dc5` |
| 原型 Chrome 158，修订 3、4 | 与 API 相同字节，播放进度分别推进 0.0871 秒和 0.0353 秒 |

开工前先复跑了 Core 专项 38/38、Python 契约 11/11 和 `npm test` 696/696，所以上表是同一套命令的前后对比。两份 WAV 的 SHA-256 与 M2.5-00 记录相同，替换 Core 没有改变一个渲染字节。撤销以 `SubgraphWorkspace`（空子图定义）为基线；并发提交与调用方改写快照两项没有可顺序对照的形状，由 Python 套件单独覆盖。

**兼容影响**

- 公共契约未改：JSON Schema、TypeScript 类型、错误码和 `graph.committed` 形状保持原样。
- Python Core 与 TypeScript Core 的已知差异列在 `packages/anae-core/python/README.md`：进入时按 JavaScript 单一数字类型归一化；非对象输入返回契约错误而不抛异常；Core 内不做 Schema 校验，另留边界入口；`undo` 归属 Core 并只覆盖图。
- 原型失败响应不再带操作级 JSON Pointer。共享 Core 与 TypeScript 基线都只返回稳定错误码和点名参数的消息，契约里的 `path` 仍为可选字段，`verify-api.py` 改为断言错误码、原子性和参数名。
- 原型目录原有的 LabSound 库是平滑修复前的构建，实测 225.26 Hz。按原型 README 的命令重建后才作上表测量。

**未覆盖项**

- 完整子图、工程文件与跨定义撤销归 M2.5-04；DSP 执行与模块声音行为归 05；公共 SDK 归 07；正式 Studio 接线归 08。
- 多步撤销与重做未做，现有 `SubgraphWorkspace` 只支持一步，Python Core 与它保持一致。
- 对照工具按顺序重放，并发只在 Python 套件内验证。

**项目负责人可亲手操作的原型验收步骤**

1. 打开 PowerShell 7，进入迁移根目录 `D:\Intern\ANAE\sonic-kiln-starter\work\anae-architecture-migration`。
2. 设置三个环境变量并启动服务（依赖已装在 `.migration-local/`，无需重新安装）：

```powershell
$env:PYTHONPATH=(Resolve-Path .migration-local/python).Path
$env:ANAE_MIGRATION_NATIVE=(Resolve-Path .migration-local/build/anae_native.dll).Path
$env:ANAE_MIGRATION_UI=(Resolve-Path .migration-local/ui).Path
python -m uvicorn app:create_app --factory --app-dir work/architecture-migration --host 127.0.0.1 --port 5195
```

3. 浏览器打开 `http://127.0.0.1:5195`。页面显示一张正弦振荡器接到增益的图，下方有频率与增益两个输入框和「应用并试听」按钮。
4. 把频率改成 `440`、增益改成 `0.08`，点「应用并试听」。页面上的修订号从 0 变成 1，Chrome 播放约半秒的 440 Hz 低音量音，下载按钮给出该修订的 WAV。
5. 再把频率改成 `220`、增益改成 `0.12`，点「应用并试听」。修订号变成 2，听到约 220 Hz 的音。
6. 想确认服务端状态，可在浏览器打开 `http://127.0.0.1:5195/api/prototype/v1/project`，`value.graph.revision` 与页面修订号一致，`parameters` 是刚才改的值。
7. 回到 PowerShell 按 `Ctrl+C` 停止服务。

### M2.5-03a 数字参数键换序重试

Tech Leader 在独立副本复跑 Python Core 125/125、Node 696/696、Python 契约 11/11、差分对照和单音原型。补充探针中，同一命令的 `node.add` 参数由 `{"1":220,"2":440}` 换成 `{"2":440,"1":220}` 后，TypeScript 返回修订 1 的原回执，Python 返回 `INVALID_GRAPH`。 [独立复验和可执行探针](../../m2-5-03-review.md)

- **Programmer 返修**。让 Python 的命令去重签名沿用 TypeScript 对整数索引键的处理。按两端现有行为检查普通字符串键的顺序。公共字段、错误码和 schemaVersion 沿用现状。
- **验收**。两端对首次提交、换序重试、同 ID 改值给出一致结果。成功重试返回原回执，修订只推进一次，提交事件保持原值。实际改值、旧修订或撤销作废 ID 仍按契约拒绝。补充差分用例后复跑 03 的测试和单音原型。
- **状态**。Tech Leader 复验确认换序修复通过。补充探针发现两处签名边界问题，转 03b。Developer A 的公共契约评审另记。

#### 交付记录 · Programmer，2026-12-08

**改动文件**

- 新增 `packages/anae-core/python/anae_core/jsjson.py`：`js_json_dumps` 先按 JavaScript 的键枚举规则重排对象的键，再序列化。整数索引键按 ECMA-262 的数组索引定义识别（`0..2**32-2` 的规范十进制串），排在前并按数值升序；其余字符串键保持插入顺序；数组元素顺序不变；不做字母排序。
- 修改 `packages/anae-core/python/anae_core/core.py`：`_command_signature` 改用 `js_json_dumps`，并去掉不再使用的 `json` 导入。
- 新增 `tests/python-core/test_js_json_order.py`（17 项）与 `tests/python-core/test_core_numeric_keys.py`（13 项）。
- 扩充 `tests/python-core/fixtures.json`：新增 `modules.numeric` 模块集与 `numericKeys` 图，参数 ID 覆盖 `"0"`、`"1"`、`"2"`、`"01"`、`"4294967294"`、`"4294967295"` 和 `"plain"`；`tests/python-core/support.py` 加对应构造器。
- 新增 `work/m2-5-core-migration/scenarios/06-numeric-parameter-keys.json`（4 个差分场景）、`probe-numeric-keys.ps1`（原探针逐字保存）、`check-regression-sensitivity.py`（新旧签名对照）。
- 修改 `work/m2-5-core-migration/run-scenario.mts` 与 `run_scenario.py`：支持场景级模块集和场景自带 graphId，供新夹具复用。
- 更新 `work/m2-5-core-migration/README.md`、包 README、本卡、任务索引、`docs/STATUS.md` 与 `docs/PROGRESS.md`。

**复现与复跑命令（迁移根目录）**

```powershell
& .\work\m2-5-core-migration\probe-numeric-keys.ps1
python -m unittest discover -s tests/python-core -v
python work/m2-5-core-migration/compare.py
python work/m2-5-core-migration/fuzz.py
python work/m2-5-core-migration/check-regression-sensitivity.py
node --test packages/anae-core/src/index.test.mts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/subgraph-version-guards.test.ts
python -m unittest discover -s tests/contracts -v
npm test
```

本机 `pwsh` 不在 PATH 上，探针改用当前 PowerShell 会话以 `&` 调用；内嵌的 TypeScript 与 Python 程序与复验文档一致。单音原型按 `work/m2-5-core-migration/README.md` 的步骤重启服务后运行。

**修复前后结果**

| 请求（同一 commandId，预期修订 0） | TypeScript | Python 修复前 | Python 修复后 |
| --- | --- | --- | --- |
| `{"1":220,"2":440}` | 成功，修订 1 | 成功，修订 1 | 成功，修订 1 |
| `{"2":440,"1":220}` | 原回执，修订 1 | `INVALID_GRAPH` | 原回执，修订 1 |
| `{"2":880,"1":220}` | `INVALID_GRAPH` | `INVALID_GRAPH` | `INVALID_GRAPH` |

**实际读数**

| 项目 | 结果 |
| --- | --- |
| Python Core 套件 | 155 项通过（03 交付时 125 项，本轮新增 30 项） |
| 固定差分 | 26/26 个场景、146 步，差异 0、消息差异 0（03 交付时 22 个场景、126 步） |
| 随机差分 | 种子 20261207、20261208、424242，240 个场景、2160 步，差异 0 |
| 回归灵敏度 | 修复后 0/4 场景与基线不符；换回旧签名 3/4 场景不符 |
| Core 专项 / Python 契约 / Node 全量 | 38/38、11/11、696/696 |
| 单音原型 API | 修订 1 得 220.0127 Hz／峰值 0.1200，修订 2 得 440.0280 Hz／峰值 0.0800 |
| 单音原型 Chrome 158 | 修订 3、4 播放同一批字节；两份 WAV 的 SHA-256 与 M2.5-00 相同 |

**未覆盖项**

- 序列化输出（图快照与提交事件的 JSON 文本）仍按数据构造顺序打印对象键，本轮只统一了去重签名。JSON 对象键顺序不参与语义比较，两端按值比较。
- 随机差分的生成器没有产出数字参数键，数字键场景由固定差分与 Python 专项覆盖。
- 公共 Schema、字段、错误码和 TypeScript 基线未改；`path` 可选与 `undo` 归属 Core 等 03 已记录的差异继续交 Developer A 复核。


### M2.5-03b 命令签名的数值与键长度边界

- **复现**。运行 `& .\work\m2-5-core-migration\probe-receipt-number-boundaries.ps1`。同一合法数值 `9007199254740992` 和 `9007199254740992.0` 使用同一个命令 ID 时，TypeScript 返回原回执，Python 拒绝。在直接调用 Core 的路径，4301 位数字键使 Python 抛出 `ValueError`，03 原交付和 TypeScript 均返回 `INVALID_GRAPH`。 [独立复验](../../m2-5-03-review.md#m25-03b-补充复现)
- **Programmer 返修**。只改 Python Core 的命令签名、相关输入规则和回归夹具。命令去重以 JavaScript 读取后的数值为准。整数索引识别先排除超过范围的键，再做数值转换。保留 03a 的合法键顺序、公共 Schema、错误码和 TypeScript 基线。
- **验收**。同值重试返回原回执，确实变值仍拒绝。超长键经 Schema 边界按原规则拒绝，直接调用 Core 返回 `INVALID_GRAPH`。验证两类输入都不会多推进修订或改写提交事件。补上差分、Python 专项和相邻的合法键边界，复跑 03a 探针、项目测试和单音原型。
- **状态**。Tech Leader 确认同值重试和长键修复通过。数值校验与提交的一致性转 03c。

#### 交付记录 · Programmer，2026-12-08

**改动文件**

- 修改 `packages/anae-core/python/anae_core/jsjson.py`：新增 `number_text`，把每个数值按其 IEEE-754 双精度值渲染（整值不带小数、`-0` 打印为 `0`、溢出双精度打印为 `null`）；`js_json_dumps` 改为自带编码器，按该规则输出数值，字符串转义仍用 `json.dumps`。`is_array_index` 先比较文本长度与 `4294967294`，再决定是否调用 `int()`，Python 的整数转换位数限制保持默认。
- 新增 `tests/python-core/test_core_signature_boundaries.py`（11 项）。`tests/python-core/test_js_json_order.py` 增加数值指纹与超长键两组共 12 项。
- 扩充 `tests/python-core/fixtures.json`：新增 `modules.largeNumber`（参数上限 `1e20`）与 `graphs.largeNumber`；`tests/python-core/support.py` 加 `create_large`、`large_node` 等构造器。
- 新增 `work/m2-5-core-migration/scenarios/07-command-signature-boundaries.json`、生成脚本 `make-03b-scenarios.py`（4301 位键无法手写）、`check-03b-sensitivity.py`。
- 更新 `work/m2-5-core-migration/README.md`、包 README、本卡、任务索引、`docs/STATUS.md` 与 `docs/PROGRESS.md`。

**复现与复跑命令（迁移根目录）**

```powershell
& .\work\m2-5-core-migration\probe-receipt-number-boundaries.ps1
& .\work\m2-5-core-migration\probe-numeric-keys.ps1
python -m unittest discover -s tests/python-core -v
python work/m2-5-core-migration/compare.py
python work/m2-5-core-migration/fuzz.py
python work/m2-5-core-migration/check-regression-sensitivity.py
python work/m2-5-core-migration/check-03b-sensitivity.py
node --test packages/anae-core/src/index.test.mts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/subgraph-version-guards.test.ts
python -m unittest discover -s tests/contracts -v
npm test
```

本机 `pwsh` 不在 PATH 上，两个探针都用当前 PowerShell 会话以 `&` 调用，内嵌程序与复验文档一致。生成差分场景时用 `python work/m2-5-core-migration/make-03b-scenarios.py`。

**修复前后结果**

| 输入 | TypeScript | Python 修复前 | Python 修复后 |
| --- | --- | --- | --- |
| 首次提交 `9007199254740992` | 成功，修订 1 | 成功，修订 1 | 成功，修订 1 |
| 同 ID 重试 `9007199254740992.0` | 修订 1 的原回执 | `INVALID_GRAPH` | 修订 1 的原回执 |
| 同 ID 重试 `9007199254740993`（双精度舍入到同一值） | 修订 1 的原回执 | `INVALID_GRAPH` | 修订 1 的原回执 |
| 同 ID 改值 `9007199254740994` | `INVALID_GRAPH` | `INVALID_GRAPH` | `INVALID_GRAPH` |
| 直接调用 Core，4301 位纯数字参数键 | `INVALID_GRAPH` | `ValueError` | `INVALID_GRAPH` |

**实际读数**

| 项目 | 结果 |
| --- | --- |
| Python Core 套件 | 178 项通过（03a 交付时 155 项，本轮新增 23 项） |
| 固定差分 | 29/29 个场景、160 步，差异 0、消息差异 0（03a 时 26 个场景、146 步） |
| 随机差分 | 种子 20261207、20261208、424242，240 个场景、2160 步，差异 0 |
| 03a 回归灵敏度 | 修复后 0/4 场景与基线不符；换回旧签名 3/4 场景不符 |
| 03b 灵敏度 | 修复后 0/3 场景不符；换回旧数值格式 1 个场景不符；换回旧索引判定抛 `ValueError` |
| Core 专项 / Python 契约 / Node 全量 | 38/38、11/11、696/696 |
| 类型检查与构建 | 公共契约 `tsc` 0 错误、原型 `vue-tsc` 0 错误、`npm run build:editor` 通过 |
| 单音原型 API | 修订 1 得 220.0127 Hz／峰值 0.1200，修订 2 得 440.0280 Hz／峰值 0.0800 |
| 单音原型 Chrome 158 | 修订 3、4 播放同一批字节；两份 WAV 的 SHA-256 与 M2.5-00 相同 |

**未覆盖项**

- 存储的图值仍保留 Python 精确整数，只有去重签名按双精度读取。真正提交双精度无法表示的值时，Python 会存 `9007199254740993`，TypeScript 存 `9007199254740992`。参数值受模块范围约束，本轮只在测试夹具里把上限提到 `1e20` 才能触达这个量级；对齐存储值超出本次返修范围。
- 随机差分生成器仍不产出数字参数键与大数值，这两类边界由固定差分、探针与 Python 专项覆盖。
- 03 记录的两项差异（失败响应不带操作级 JSON Pointer、`undo` 归属 Core）继续交 Developer A 复核。


### M2.5-03c Core 数值校验与提交一致

- **复现**。运行 `& .\work\m2-5-core-migration\probe-command-number-ingress.ps1`。补测覆盖首次写入时的快照和提交事件、参数上限、包络时间同刻和双精度溢出。四项均有实际 TypeScript/Python 对照。 [读数与说明](../../m2-5-03-review.md#m25-03c-数值进入-core-后的行为差异)
- **Programmer 返修**。在 Python Core 边界复用一套 JavaScript 数值读取规则，校验、命令签名、写入、事件和回执使用一致的输入值。检查初始图和注入模块的数值范围也按同一规则读取。防止双精度溢出被提交为有限数或空值。范围为 Python Core、专项测试、差分夹具和交付记录。沿用公共 Schema、错误码和 TypeScript 对照基线。
- **验收**。四条原探针结果与 TypeScript 一致，失败保持图、修订和事件不变。补测普通数值、安全整数边界和初始图读取，复跑 03a 与 03b 的同值重试、真改值、长键和撤销作废用例。把首次写入结果、参数和时间校验加入差分，再复跑 03 的完整回归与单音原型。
- **状态**。Tech Leader 已复验。四条原探针和补充 18 条数值对照均通过，03 技术复验通过。 [复验记录](../../m2-5-03-review.md#m25-03c-独立复验)

#### 交付记录 · Programmer，2026-12-08

**改动文件**

- 修改 `packages/anae-core/python/anae_core/jsjson.py`：新增 `js_number`，按 `JSON.parse` 的规则把 Python 数值读成 IEEE-754 双精度值。整值且低于 `1e21` 时返回 `int`，其余返回 `float`；超出双精度有限范围的整数返回对应符号的 `inf`；布尔值和非数值原样返回。`number_text` 复用该规则，`is_array_index` 保持 03b 的文本长度预判。
- 修改 `packages/anae-core/python/anae_core/errors.py`：`normalize_numbers` 改为对每个数值调用 `js_number`，不再只折叠安全整数范围内的整值浮点。该函数已被 `create_anae_core`（初始图与模块声明）和 `Core.apply`（命令）三处入口共用，因此校验、签名、写入、快照、提交事件与回执使用同一数值。
- 新增 `tests/python-core/test_core_number_ingress.py`（20 项）。新增差分场景 `work/m2-5-core-migration/scenarios/08-command-number-ingress.json`（5 个场景）与生成脚本 `make-03c-scenarios.py`（溢出用例需要 310 位整数）。
- 新增 `work/m2-5-core-migration/check-03c-sensitivity.py`，并更新 `check-03b-sensitivity.py`：缺陷机理已从签名格式化前移到入口读取，灵敏度脚本改为替换入口规则，否则测不出差异。
- 更新 `work/m2-5-core-migration/README.md`、包 README、本卡、任务索引、`docs/STATUS.md` 与 `docs/PROGRESS.md`。

**复现与复跑命令（迁移根目录）**

```powershell
& .\work\m2-5-core-migration\probe-command-number-ingress.ps1
& .\work\m2-5-core-migration\probe-numeric-keys.ps1
& .\work\m2-5-core-migration\probe-receipt-number-boundaries.ps1
python -m unittest discover -s tests/python-core -v
python work/m2-5-core-migration/compare.py
python work/m2-5-core-migration/fuzz.py
python work/m2-5-core-migration/check-regression-sensitivity.py
python work/m2-5-core-migration/check-03b-sensitivity.py
python work/m2-5-core-migration/check-03c-sensitivity.py
node --test packages/anae-core/src/index.test.mts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/subgraph-version-guards.test.ts
python -m unittest discover -s tests/contracts -v
npm test
```

差分场景用 `python work/m2-5-core-migration/make-03c-scenarios.py` 生成。本机 `pwsh` 不在 PATH 上，三个探针都用当前 PowerShell 会话以 `&` 调用，内嵌程序与复验文档一致。

**修复前后结果**

| 同输入 | TypeScript | Python 修复前 | Python 修复后 |
| --- | --- | --- | --- |
| 首次写入 `9007199254740993`，上限 `1e20` | 提交修订 1，快照与事件均为 `9007199254740992` | 提交修订 1，存 `9007199254740993` | 提交修订 1，快照与事件均为 `9007199254740992` |
| 同值，上限 `9007199254740992` | 读后恰等于上限，提交修订 1 | `INVALID_GRAPH`，修订 0 | 提交修订 1 |
| 包络时间 `9007199254740992` 与 `9007199254740993` | 同刻，`INVALID_GRAPH`，修订 0 | 判为递增，提交修订 1 | `INVALID_GRAPH`，修订 0 |
| 包络时间 `10^309`（310 位） | 超出双精度，`INVALID_GRAPH`，修订 0 | 判为有限，提交修订 1 | `INVALID_GRAPH`，修订 0 |

失败的三条都保持图、修订和提交事件不变。

**实际读数**

| 项目 | 结果 |
| --- | --- |
| Python Core 套件 | 198 项通过（03b 时 178 项，本轮新增 20 项） |
| 固定差分 | 34/34 个场景、174 步，差异 0、消息差异 0（03b 时 29 个场景、160 步） |
| 随机差分 | 种子 20261207、20261208、424242，240 个场景、2160 步，差异 0 |
| 03a 回归灵敏度 | 修复后 0/4 场景与基线不符；换回旧签名 3/4 场景不符 |
| 03b 灵敏度 | 修复后 0/3 场景不符；换回旧读取规则 1 个场景不符；换回旧索引判定抛 `ValueError` |
| 03c 灵敏度 | 修复后 0/5 场景不符；换回旧读取规则 4/5 场景不符 |
| Core 专项 / Python 契约 / Node 全量 | 38/38、11/11、696/696 |
| 类型检查与构建 | 公共契约 `tsc` 0 错误、原型 `vue-tsc` 0 错误、`npm run build:editor` 通过 |
| 单音原型 API | 修订 1 得 220.0127 Hz／峰值 0.1200，修订 2 得 440.0280 Hz／峰值 0.0800 |
| 单音原型 Chrome 158 | 修订 3、4 播放同一批字节；两份 WAV 的 SHA-256 与 M2.5-00 相同 |

**未覆盖项**

- 溢出值按要求经现有有限性校验拒绝，永远不会写入图，因此不存在「提交为有限数或空值」的路径；这条由新增专项用例和差分场景双向确认。
- 随机差分生成器仍不产出数字键与大数值，这三类边界由固定差分、探针与 Python 专项覆盖。
- 03 记录的两项差异（失败响应不带操作级 JSON Pointer、`undo` 归属 Core）继续交 Developer A 复核。


## M2.5-04 SoundGraph 与子图迁移

### 执行交接

- **目标**。把 M2-R 验收过的 SoundGraph、子图和 v4 工程行为迁入 M2.5-03 的同一套 Python Core。基于 TypeScript 对照保护已通过的工程及声音行为。
- **允许修改**。Python 实现放在 `packages/anae-core/python/`，测试放在 `tests/python-core/`，差分驱动和证据放在 `work/m2-5-soundgraph-migration/`。复用现有夹具，保留 TypeScript 对照和 Web Audio Renderer。C++ 模块、绑定、正式 SDK 和 Studio 接线分属 05–08。
- **顺序**。先建立同文件、同操作的 TypeScript/Python 对照。再迁移子图验证与展平、v4 文件和素材，最后贯通图与定义的原子事务。保持公共 SoundGraph、工程格式和已批准的兼容规则。遇到需要改变的公共行为，带复现交 Developer A 评审。
- **子图验收**。按精确 `id@version` 解析，复验多输入输出、可选与必选映射、`targetRoutes`、共享控制、参数与包络映射、音频/控制/事件边界、嵌套来源和实例隔离。对照缺版本、递归、上限和空输入诊断。目录顺序改变时，深度与规模判定保持一致。
- **工程与素材验收**。用 M2-R 夹具复验 v4 读写、默认保留旧定义格式、显式迁移和版本化内部布局。工程只从本文件已核对的素材解析内容、宿主绑定与子图槽。包含别名重叠、顺序交换、多素材、嵌套槽、真正缺素材及冷、热会话对照。
- **事务和音频验收**。复验版本保护、显式升级实例、回滚、锁、重试与撤销后的单调修订。对照展开图、事件轨迹、素材身份、诊断和工程往返。将 Python 得到的代表图交给现有 Web Audio 对照渲染，报告 WAV 对照结果和未覆盖条件。
- **交付**。运行 03 全量回归及 M2-R 相关工程、子图、素材与事务用例。提交文件清单、复跑命令、实际读数和公共契约差异。更新本卡、任务索引、STATUS 与 PROGRESS，交 Tech Leader 独立复验。

### 交付记录 · Programmer，2026-12-08

**状态**：已交付，待 Tech Leader 独立复验；公共契约无改动，Developer A 无需复核新接口。

**文件清单**

- `packages/anae-core/python/anae_core/` 新增：`subgraph.py`（子图定义校验、精确 `id@version` 解析、多端口映射、公开参数与包络、嵌套展平、限制与诊断）、`subgraph_document.py`（文档诊断、依赖闭包、环检测、执行准备）、`project_v4.py`（v4 读写、旧定义格式保留与显式迁移、版本化内部布局、素材与子图槽解析）、`authoring.py`（编辑暂存、结构/展示判定、版本升级计划、包装选区）、`workspace.py`（图与定义的原子事务，图级命令复用 03 的 `Core`）、`execution_plan.py`、`input_capabilities.py`；`__init__.py` 增补导出。
- `tests/python-core/` 新增：`test_core_soundgraph.py`（16 项）、`test_core_subgraph.py`（21 项）、`test_core_project_workspace.py`（17 项），以及已验收模块目录快照 `module-catalog.json`（28 个 `id@version`）。
- `work/m2-5-soundgraph-migration/` 新增：`CONVENTIONS.md`、`README.md`、四个区域各自一对 `capture-*.mts` / `check-*.py`、`dump-module-definitions.mts`、`expand-fixture.mts`、`make-representative.mts`、`make-render-job.py`、`compare-renders.py`、`captures/`（TypeScript 基线输出，含输入）、`evidence/renders/`、`results-*.json`。

**复跑命令**

```powershell
node work/m2-5-soundgraph-migration/dump-module-definitions.mts
node work/m2-5-soundgraph-migration/capture-graph.mts
node work/m2-5-soundgraph-migration/capture-subgraph.mts
node work/m2-5-soundgraph-migration/capture-project.mts
node work/m2-5-soundgraph-migration/capture-workspace.mts
python work/m2-5-soundgraph-migration/check-graph.py
python work/m2-5-soundgraph-migration/check-subgraph.py
python work/m2-5-soundgraph-migration/check-project.py
python work/m2-5-soundgraph-migration/check-workspace.py
python -m unittest discover -s tests/python-core -v
python -m unittest discover -s tests/contracts -v
node --test packages/anae-core/src/index.test.mts tests/anae-editor/subgraph-workspace.test.ts tests/anae-editor/subgraph-version-guards.test.ts
npm test
```

渲染对照（需要 M2-R 离线装置：vite 与隔离 headless Chrome）：

```powershell
node work/m2-5-soundgraph-migration/expand-fixture.mts
node work/m2-5-soundgraph-migration/make-representative.mts
python work/m2-5-soundgraph-migration/make-render-job.py
node work/m2-r-07-09/tools/render.mjs work/m2-5-soundgraph-migration/render-job.json
python work/m2-5-soundgraph-migration/compare-renders.py
```

**实际读数**

| 区域 | 输入 | 比较字段 | 差异 |
| --- | --- | --- | --- |
| SoundGraph 校验与执行计划 | 24 个用例（6 个已验收夹具、18 个构造用例） | 校验顺序、错误码与消息、执行计划顺序、快照修订 | 0 |
| 子图校验与展平 | 46 个场景、230 次调用 | 7246 个字段（定义、调用定义、映射、展开图、来源、诊断） | 0 |
| v4 工程、文档与素材 | 171 个场景 | 14307 个字段（解析、序列化文本、provenance、诊断、素材与子图槽解析、闭包与环事实） | 0 |
| 图与定义原子事务 | 14 个场景／129 步 + 40 个纯函数用例 | 22934 个字段（修订、快照、回执、事件、定义、素材、元数据） | 0 |

| 回归 | 结果 |
| --- | --- |
| Python Core 单测 | 252/252 |
| Python 公共契约 | 11/11 |
| Core 专项（TypeScript） | 38/38 |
| `npm test` | 696/696 |
| 契约 `tsc`、原型 `vue-tsc`、`npm run build:editor` | 全部通过 |
| 03 固定差分 | 34/34 场景、174 步、差异 0 |
| 03 随机差分 | 3 个种子、240 场景、2160 步、差异 0 |
| 03a／03b／03c 灵敏度与三个探针 | 均仍能检出旧行为，结果与 TypeScript 一致 |
| 单音原型 API | 修订 1、2：220.0127 Hz／峰值 0.1200，440.0280 Hz／峰值 0.0800 |
| 单音原型 Chrome 158 | 修订 3、4；两份 WAV 的 SHA-256 与 M2.5-00 相同 |

**展开图交给现有 Web Audio Renderer 的对照**

两个代表工程先用 Python 展开，与 TypeScript 展开逐字段相同（`graphsEqual`、`sourcesEqual`），再各以三种方式渲染（已验收展开图、Python 展开图、渲染器自身的 trial 展开），48 kHz 单声道 0.5 秒：

| 工程 | 三种渲染的 SHA-256 | 帧数 | 峰值 |
| --- | --- | --- | --- |
| `m2r10-plan-mix`（7 节点、4 个来源） | `97aea30a…`（三者相同） | 24000 | 0.403076 |
| 构造的深度 2 嵌套代表图（5 节点、4 个来源） | `56316783…`（三者相同） | 24000 | 0.381195 |

`wav.mjs` 判定两份代表 WAV 为 `byte-identical (48044 bytes, 24000 frames)`，事件轨迹（`planTrace.order`）也一致。

**公共契约影响**

公共 SoundGraph、JSON Schema、v4 工程格式、definitionFormats 与 definitionLayouts、错误码和 TypeScript 基线均未改动。三种实现差异都属于「TS 会抛异常或契约未覆盖」的输入，已写入各模块 docstring 与 `work/m2-5-soundgraph-migration/README.md`：畸形自由输入在 Python 下返回契约错误而不抛异常；JS `deepFreeze` 使修改快照抛错，Python 返回深拷贝；素材解析只比较图值与元数据，不比较解码后的音频缓冲。本卡不涉及需要 Developer A 复核的公共行为变化。

**未覆盖项**

- 素材依赖的工程（`v4-pilot`）未做渲染对照：渲染装置不注册会话素材句柄，两种模式都返回 `UNSUPPORTED_CAPABILITY: Sample 1 is missing from this session`。素材身份与冷热会话一致性由工程差分覆盖，带素材渲染需要 05 的会话绑定。
- 异步渲染与试听入口（`renderSubgraphDocument`、`startSubgraphDocumentPreview`）属 05 及以后。
- `wav-decode.ts` 的 PCM16 解码以私有函数移植，只比较元数据。
- 随机差分生成器不产出子图与工程输入，这些区域由固定差分覆盖。

### M2.5-04a Workspace 并发提交与数值入口

- **复现**。运行 `python -B work/m2-5-soundgraph-migration/probe-workspace-concurrency.py` 和 `& .\work\m2-5-soundgraph-migration\probe-workspace-number-ingress.ps1`。同一修订的并行提交可能双成功并丢写。相同文档编辑 ID 并发提交可能两次均返回首次提交。直接创建 Workspace 会保留 03c 已归一的边界整数，参数恰等于上限时也会误拒绝。 [独立复验](../../m2-5-04-review.md)
- **返修**。在同一 Workspace 串行化修订及命令 ID 核对、暂存、发布、回执和撤销状态更新，读取组合快照须取自同一状态。预检只读，正式提交重新核对。从 Workspace 创建和写入入口复用 03c 的数值读取规则，覆盖初始图、注入模块、图命令、定义编辑和事件回执。
- **验收**。三个并发互斥场景恰好一次成功，失败返回 `REVISION_CONFLICT`。相同编辑 ID 同内容只提交一次，另一请求回放原回执，真改值仍拒绝。复验并发撤销边界，检查失败不产生提交事件且图、定义和修订一致。数值探针与 TypeScript、03c Core 一致。复跑 04 差分、Python、Node、契约与音频，留独立证据。
- **交接**。Programmer 完成 04a 自测与留证后直接接 05。04a 和 05 分别交 Tech Leader 独立复验，任何未解决的 04a 失败均暂停 05。公共 Schema 和错误码沿用当前契约。

#### 交付记录 · Programmer，2026-12-08

**状态**：04a 已通过 Tech Leader 独立复验。四组并发各复跑 25 次，零违规。Workspace 数值入口与 TypeScript、03c Core 一致。本轮无需 04b。 [独立复验](../../m2-5-05-review.md#04a-技术复验通过)

**改动文件**

- `packages/anae-core/python/anae_core/workspace.py`：
  - 新增 `_synchronized` 装饰器与 `RLock`，覆盖 `revision`、`read_graph`、`read_document`、`definitions`、`assets`、`metadata`、`modules`、`last_commit`、`last_document_commit`、`snapshot`、`apply_graph`、`preflight`、`commit`、`undo`。图命令、文档事务与撤销现在共用同一提交边界：修订核对、暂存、状态发布、回执、撤销历史与被作废 ID 集合一起移动；读取也持同一把锁，组合快照必然来自同一状态。
  - `create_subgraph_workspace` 对文档与注入模块调用 `normalize_numbers`；`preflight`、`commit` 对编辑对象、`apply_graph` 对命令调用同一函数。校验、签名、快照与回执因此和 03c Core 使用同一数值。预检仍只读，不写状态。
- `tests/python-core/test_core_workspace_concurrency.py`（新增 14 项）：并发图命令、图命令对文档事务、两个文档事务、同一编辑 ID 并发、组合快照一致性、预检只读、重放不推进修订、撤销作废两类 ID、撤销后新编辑、数值入口四个用例。

**复现与复跑命令**

```powershell
python -B work/m2-5-soundgraph-migration/probe-workspace-concurrency.py
& .\work\m2-5-soundgraph-migration\probe-workspace-number-ingress.ps1
python -m unittest discover -s tests/python-core -v
python work/m2-5-soundgraph-migration/check-graph.py
python work/m2-5-soundgraph-migration/check-subgraph.py
python work/m2-5-soundgraph-migration/check-project.py
python work/m2-5-soundgraph-migration/check-workspace.py
node work/m2-r-07-09/tools/render.mjs work/m2-5-soundgraph-migration/render-job.json
python work/m2-5-soundgraph-migration/compare-renders.py
```

**修复前后**

| 并发路径 | 修复前（25 次独立试跑） | 修复后 |
| --- | --- | --- |
| 图命令对图命令 | 25/25 双成功，图修订只到 1 | 0/25，恰好一次成功，另一次 `REVISION_CONFLICT` |
| 图命令对含图修改的文档事务 | 25/25 双成功，只留一个图值 | 0/25，同上 |
| 两笔不同的图与定义事务 | 24/25 双成功，丢一笔新增定义 | 0/25，同上 |
| 同一文档编辑 ID 并发 | 25/25 两次都自报首次提交 | 0/25，一次首次提交、一次 `replayed: true` |

| 数值入口 | 修复前 | 修复后 |
| --- | --- | --- |
| 输入 `9007199254740993`、上限 `1e20` | Workspace 存 `9007199254740993` | 存 `9007199254740992`，与 TypeScript、03c Core 一致 |
| 输入同上、上限 `9007199254740992` | `INVALID_GRAPH` | 通过，修订 0→1 |

**回归读数**

| 项目 | 结果 |
| --- | --- |
| Python Core 单测 | 266/266（新增 14 项） |
| Python 公共契约 | 11/11 |
| 04 四块差分 | 24 用例、46 场景/7246 字段、171 场景/14307 字段、169 观察/22934 字段，差异均 0 |
| 两组 WAV | `97aea30a…`、`56316783…`，三路渲染仍逐字节相同，事件轨迹一致 |
| Node 全量 / Core 专项 | 696/696、38/38 |
| 契约 `tsc`、原型 `vue-tsc` | 0 错误 |
| 03 固定与随机差分 | 34 场景/174 步、240 场景/2160 步，差异 0 |
| 03a/03b/03c 探针与灵敏度 | 全部保持通过 |
| 单音原型 API 与 Chrome 158 | 220.0127 Hz／440.0280 Hz，两份 WAV 哈希与 M2.5-00 相同 |

**未覆盖项**

- 并发保护是进程内锁：同一进程多线程已覆盖，跨进程共享同一工程需 06/08 的进程边界设计。
- 锁按 Workspace 实例生效，不同 Workspace 实例指向同一工程时各自独立（当前 API 不共享状态）。
- 组合快照的原子性由读取路径验证；并发场景下"读到中间态"的反例无法构造，因为不存在中间态发布。


## M2.5-05 C++ Native Engine 整合

### 执行交接

- **目标**。以已确认的 miniaudio Node Graph 为优先生产路线。接入 Python Core 准备的同一份 SoundGraph 执行计划，从 C++ 实际运行节点、调制、事件和采样。按需复用成熟 DSP，记录算法、固定版本及传递许可证。LabSound 保留为原型对照。
- **范围**。生产 C++ 实现放在 `packages/native-engine/`，复跑和读数放在 `work/m2-5-native-engine/`。复用 02 和 Chrome 提前验证的原型，保持公共工程、执行计划边界及 Web Audio 参考。正式 Python/C++ 绑定归 06，Studio 接线归 08。Linux 暂缓，Godot 归 M6-02。
- **顺序**。先跑真实计划的最小切片，涵盖采样或振荡器、增益、共享调制、精确事件和两实例。验证 Windows 原生离线、宿主缓冲与 Chrome AudioWorklet，再分组迁移 27 个模块 ID、28 个版本定义。
- **验收**。逐版本核对参数、端口、时间行为、声音和实例隔离。用相同输入与 Web Audio 对照，提前记录逐样本要求或声学容差，显式登记有实质差异的算法版本。覆盖并发控制、块边界换图、连续性、释放和复杂图最慢块耗时。实时线程只操作准备好的计划和缓冲，Python 与工程事务留在控制侧。正式 09 在 05、06 交付后继续。
- **交付**。提供可重建宿主、逐模块矩阵、声音与回调读数、构建和许可证清单、未覆盖项。代码和公开说明按阶段分支规则处理，内部卡和验收报告留在开发工作区。

### 交付记录 · Programmer，2026-12-08（第一轮）

**状态**：首轮 Windows 和 Chrome 切片已通过独立复验。四个模块待实现，换图连续性有实测反例，统一转 05a。 [独立复验](../../m2-5-05-review.md)

**文件清单**

- `packages/native-engine/`：`NATIVE_PLAN.md`（计划格式、C ABI、对照规则）、`include/anae_native.h`、`src/engine.cpp`（JSON 计划解析 → miniaudio 图编译 → 24 个模块版本节点 → 事件/采样/控制 → 换图/统计/淡入淡出）、`src/main.cpp`（离线运行器、WAV、sha256、单行 JSON、`--swap`）、`src/selfcheck.cpp`（10 组硬性自检）、`build.ps1`、`selfcheck.ps1`、`README.md`。
- `packages/anae-core/python/anae_core/native_plan.py`：从 v4 工程或文档导出 `anae-native-plan/1`（校验 → 展开子图 → 执行顺序 → 内嵌素材解码 → 计划），数值沿用 03c 规则。
- `work/m2-5-native-engine/`：`make-plans.py`、`compare-wav.py`、`README.md`、`reference-job.json`、`plans/`（4 个计划 + manifest）、`fixtures/`、`reference/`（Web Audio 参考 WAV）、`native/`（原生 WAV 与运行回执）、`evidence/`、`worklet/`（AudioWorklet 宿主、真实与占位结果）、`results-engine.json`、`results-compare*.json`、`build/`（4 个产物 + `build.json`）、`logs/`。
- `tests/python-core/test_core_native_plan.py`（新增 7 项）。

**复跑命令**

```powershell
powershell -File packages/native-engine/build.ps1
powershell -File packages/native-engine/selfcheck.ps1 -SkipBuild
python work/m2-5-native-engine/make-plans.py
node work/m2-r-07-09/tools/render.mjs work/m2-5-native-engine/reference-job.json
work/m2-5-native-engine/build/anae-native-run.exe work/m2-5-native-engine/plans/<name>.json work/m2-5-native-engine/native/<name>.wav
python work/m2-5-native-engine/compare-wav.py
node work/m2-5-native-engine/worklet/run-chrome.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
python -m unittest discover -s tests/python-core -v
```

**逐模块矩阵（28 个已验收版本）**

本轮原生实现 **23 个模块 / 24 个版本**：`anae.sine`、`anae.triangle`、`anae.square`、`anae.sawtooth`、`anae.fm`、`anae.white-noise`、`anae.pink-noise`、`anae.noise-burst`、`anae.sample-player@0.1.0`、`anae.sample-player@0.2.0`、`anae.gain`、`anae.pan`、`anae.mixer`、`anae.gate`、`anae.lfo`、`anae.event-source`、`anae.lowpass`、`anae.highpass`、`anae.bandpass`、`anae.notch`、`anae.parametric-eq`、`anae.distortion`、`anae.saturation`、`anae.delay`（均 `@0.1.0`，`sample-player` 两个版本）。

**明确未实现**（4 个版本，`create`/`swap` 返回 `UNSUPPORTED_CAPABILITY: <id>@0.1.0 is not implemented in the native engine yet`，绝不静音回落）：`anae.reverb`、`anae.modal-resonator`、`anae.compressor`、`anae.limiter`。这三个是卷积/模态/动态类算法，需要按 05 卡「按需复用成熟 DSP」单独选型与实测。

已实现版本的算法来源与容差级别（详见 `packages/native-engine/README.md` 第 5 节）：白噪/粉噪/噪声短脉冲与参考 JS 算法逐样本相同；正弦为相位累加解析式；三角/方波/锯齿用 polyBLEP 带限，与 Chrome 波表属容差级；滤波器为 RBJ biquad；失真/饱和为与参考相同的 4096 点查表（未做参考的 4× 过采样）；延迟按 `timeMs` 直接延迟；`parameter.set` 与参考一致地不应用于渲染。

**硬性自检读数**（`anae-selfcheck.exe`，10 组全部通过，`renderAllocations` 全为 0）

| 检查 | 读数 |
| --- | --- |
| 最小切片 sine→gain 0.5 s | 220.0000002 Hz（误差 1.9e-7 Hz）、峰值 0.5（误差 0）、对解析式最大误差 3.2e-8、188 块 |
| 共享调制（LFO 一源扇出两 gain） | 最大误差 1.8e-7；调制最大点 1.29999995、最小点 0（两路同相） |
| 时间线事件 | gate open 帧 5856、close 帧 8256；open 前一帧 0、open 帧 -0.42216、close 帧 0；同刻 open+close 后者胜 |
| 采样 | 0.2.0 两实例独立起播帧 960 / 2400，自然结束/循环/停止全对（误差 0）；0.1.0 双实例误差 1.5e-8 |
| 两实例 | 交错渲染与单独渲染差 0，两个不同计划输出差 0.999，互不影响 |
| 块边界换图 | 第 4 块（帧 512、375 Hz 整周期）同计划换图与连续渲染逐样本一致（差 0），边界跳变 0.024534 = 稳态最大步长；换参数第一块即生效（误差 3.5e-8） |
| 噪声 | 白/粉/短脉冲与参考算法 0 差异 |
| 未实现模块 | 4 个全部以精确错误串拒绝，运行器退出码 2 |

**性能**（62 个预置节点 / 61 条连接，1 s、375 块 × 128 帧，预算 2666.667 µs，重复 3 次）

| 轮次 | 块数 | 最慢块 µs | 平均块 µs | 超预算 |
| --- | --- | --- | --- | --- |
| 1 | 375 | 58.1 | 26.7 | 0 |
| 2 | 375 | 108.1 | 26.7 | 0 |
| 3 | 375 | 228.8 | 27.3 | 0 |

最慢块为预算的 8.6%；渲染路径堆分配 0（含 5 个滤波器、延迟与两级驱动）。

**与 Web Audio 的声音对照**（同一计划、48 kHz、128 帧块）

| 计划 | 差异样本 | 最大差 | 差值 RMS | 判定 |
| --- | --- | --- | --- | --- |
| minimal | 783 / 24000（3.26%） | 1 LSB | 0.18 LSB | 容差内 |
| shared-modulation | 4270 / 48000（8.90%） | 1 LSB | 0.30 LSB | 容差内 |
| events | 8578 / 48000（17.87%） | 1 LSB | 0.42 LSB | 容差内 |
| sample-two-instances | 3075 / 48000（6.41%） | 1 LSB | 0.25 LSB | 容差内 |

对照规则在 `compare-wav.py` 的容差矩阵中逐模块记录（原因串），统一硬约束为逐样本 ≤1 LSB、差值 RMS ≤1 LSB；`--self-check` 对同一 WAV 报逐字节相同（4/4）。sample 计划的全部差异是 `native = ref-1` 且只落在参考正半轴，已定位为参考侧 `decodeAudioData` 归一化差（约 +30 ppm），不是引擎播放路径。

**Windows 原生与 Chrome AudioWorklet**

- 原生离线：4 个计划全部渲染成功，各自 `overBudget=0`、`renderAllocations=0`，最慢块 14–23 µs。
- Chrome AudioWorklet：真实 `anae-native.wasm`（sha `70494d8a…` 与 `build.json` 一致）在 `AudioWorkletGlobalScope.process()` 内逐量子执行 4 个计划，`mode=real`、`passed=true`；作用域证据 `typeof window === "undefined"`、`globalConstructor === "AudioWorkletGlobalScope"`；实时 `AudioContext` 4/4 回调推进（0.5 s / 1.0 s），Analyser RMS 0.3175 / 0.2970 / 0.2479 / 0.0634。
- **跨宿主逐字节一致**：Worklet 渲染的 4 份 WAV 与 Windows 原生运行器输出 sha256 完全相同（`2a905d03…`、`64c12869…`、`0f07cb30…`、`86649ae4…`）。

**构建产物与固定依赖**

Zig 0.15.2；miniaudio 0.11.26（提交 `877ea4a7c2601c7b0f2a44e83dfac42e6470fea6`），公共域（Unlicense）或 MIT-0 二选一。引擎只链接 miniaudio 的 node graph、总线与 PCM 辅助函数；不链接 DaisySP、LabSound、libnyquist 或其他第三方 DSP 源码，振荡器/噪声/biquad/波形整形/延迟数学均按 `renderer-webaudio/src/index.ts` 的公式与 Web Audio 规范在 `engine.cpp` 内实现。

| 产物 | 大小 | sha256 |
| --- | --- | --- |
| `anae-native-run.exe` | 763,904 B | `84ed6d267e868d939ec62a9748dc7a2af4ed0876b947845426250f3b1637849e` |
| `anae-selfcheck.exe` | 1,263,104 B | `848c5693b2ed82a49fe89d8b5fbbbf54b01337811c305d43e4189b4f1b931302` |
| `anae-native.wasm` | 3,598,104 B | `70494d8a9a279c8f271b3194987bc05a4de5e1512427c75f98f273a71cee9046` |
| `anae-native-run.wasm` | 3,757,384 B | `d8e6f26aa4e109908565ec521a69f5d5cdefc6b8cb77a4d9bf482c18cbe51448` |

**回归读数**

| 项目 | 结果 |
| --- | --- |
| Python Core 单测 | 273/273（新增 7 项计划导出测试） |
| Python 公共契约 | 11/11 |
| Core 专项 | 38/38 |
| `npm test` | 696/696（连续三次干净复跑） |
| 04 四块差分 | 24 用例、46 场景/7246 字段、171 场景/14307 字段、169 观察/22934 字段，差异 0 |
| 03 固定与随机差分 | 34 场景/174 步、240 场景/2160 步，差异 0；03c 探针一致 |
| 契约 `tsc`、原型 `vue-tsc`、`npm run build:editor` | 0 错误 |
| 单音原型 API 与 Chrome 158 | 220.0127 Hz / 440.0280 Hz，两份 WAV 哈希与 M2.5-00 相同 |

**未覆盖项与风险**

- 4 个模块版本未实现（reverb、modal-resonator、compressor、limiter），需单独选型与对照；编号 05 的正式验收仍应覆盖全部 28 个版本。
- 振荡器类与驱动类为容差级而非逐样本级；延迟的 128 样本回环补偿按「原生直接延迟 timeMs」实现，尚无带反馈延迟的 Web Audio 对照计划验证。
- 本批 4 个计划未覆盖包络自动化、立体声、其余已实现模块的逐模块容差；`parameter.set` 时间线事件不应用；Worklet 内未验证 `swap`；Worklet 计时只有 `Date.now` 分辨率，权威耗时读数在原生侧。
- 无实时声卡输出与人工听感；Linux 原生与 Godot 不在本任务（Linux 暂缓，Godot 归 M6-02）。
- 工程事务、Python 与计划准备仍在控制侧，实时回调只读预置计划与缓冲，符合本卡边界；正式绑定归 06。
- 命名待统一：`NATIVE_PLAN.md` 提到矩阵在 `results.json`，实际落在 `results-compare.json` / `results-compare-worklet.json`，总验收时应统一。


### M2.5-05a 补齐模块与换图连续性

- **模块**。补 `reverb`、`modal-resonator`、`compressor`、`limiter` 四个已验收版本，补全 27 个模块 ID、28 个版本定义的实际声音证据。用固定输入、明确容差和 Web Audio 对照验证。矩阵区分能加载、能出音和声音已对照。优先复用现有算法和已核对许可证的依赖。已批准版本的实质行为差异交 Developer A 评审。
- **换图复现**。构建后运行 `python -B work/m2-5-native-engine/probe-swap-continuity.py`。在第 1280 帧换入同一份 330 Hz 计划和只改单个增益的兼容计划，修复前两者均从零相位重启。 [实测](../../m2-5-05-review.md#05a-阻塞项)
- **换图验收**。同计划换图应与不中断渲染一致。只改增益须保留兼容振荡器相位并从正确块生效。以非整周期多个边界验证，并覆盖兼容采样的播放位置、状态切换、连续换图、失败保留原计划和控制侧回收。检查 Windows 与 Chrome AudioWorklet，回调保持不分配、不持锁、不解析。
- **交付**。在 `packages/native-engine/` 和现有计划导出范围内返修，证据放在 `work/m2-5-native-engine/`。重建双宿主，复跑四组切片、回归和复杂图性能，补立体声、包络自动化、四个新补模块的组合负载。单独留存 05a 结果，自测通过后继续 06。

#### 交付记录 · Programmer，2026-12-08

**状态**：05a 自测全部通过，已交付，待 Tech Leader 独立复验。源码在 `packages/native-engine/`，证据在 `work/m2-5-native-engine/`，与 05 首轮结果分开保存（`results-05a/`、`results-engine-05a.json`）。

**改动文件**

- `packages/native-engine/src/engine.cpp`：补齐 `anae.reverb@0.1.0`（按参考生成单位能量 IR，零延迟分段 FFT 卷积）、`anae.modal-resonator@0.1.0`（四模态 IR + 增益 + 同一卷积器）、`anae.compressor@0.1.0`（Blink DynamicsCompressor 算法、6 ms look-ahead）、`anae.limiter@0.1.0`（compressor + 4096 点上限曲线）。新增 `ane_engine_swap` 的**状态接管**：按 `node.id + moduleId@version` 从旧计划拷贝振荡器/LFO/噪声 PRNG/滤波器历史/延迟线/采样播放位置/门与事件游标/卷积历史/compressor 状态与 8 ms 淡入进度，再发布新计划并回收旧计划。修复两处真实 bug：PRNG 有符号乘法未定义行为（改为显式无符号 2³² 取模），AudioParam 事件帧由 `floor` 改为 `ceil` 以对齐 Chrome。
- `packages/native-engine/src/selfcheck.cpp`：自检扩到 12 组（新增 4 模块、换图连续性、状态节点多次换图、失败换图保留）。
- `packages/native-engine/include/anae_native.h`、`NATIVE_PLAN.md`、`README.md`、`build.ps1`：ABI 说明与实际导出一致（`ane_engine_stats` 为 `void`）；新增 `anae-native.dll` 共享库目标并纳入指纹。
- `work/m2-5-native-engine/`：`make-plans-05a.py`、`run-native-05a.py`、`compare-hosts.py`、`run-05a.ps1`、`plans-05a/`、`reference-05a/`、`results-05a/`、`NATIVE_SOUND_DIFFERENCES.md`、`README.md` 第 10 节。

**复跑命令**

```powershell
powershell -File packages/native-engine/selfcheck.ps1 -SkipBuild
python -B work/m2-5-native-engine/probe-swap-continuity.py
python work/m2-5-native-engine/make-plans-05a.py
node work/m2-r-07-09/tools/render.mjs work/m2-5-native-engine/reference-job-05a.json
python work/m2-5-native-engine/run-native-05a.py
python work/m2-5-native-engine/compare-wav.py --set 05a
python work/m2-5-native-engine/compare-hosts.py
node work/m2-5-native-engine/worklet/run-chrome.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
```

**换图连续性（复验阻塞项）**

| 项目 | 修复前 | 修复后 |
| --- | --- | --- |
| 第 1280 帧换入同一 330 Hz 计划 | 新图首样本 0，边界步进 14208 LSB，最大差 17334 LSB | **逐字节相同**，边界样本 -14024 = 连续渲染，边界步进 184 = 184 |
| 只改增益 | 期望 -7012，实际 0，最大差 8668 LSB | 误差 1 LSB，新增益从块边界生效 |
| 有状态图 4 次换图 / 连续 3 次换图 | 无法一致 | 均逐字节相同 |
| 失败换图 | 未验证 | 返回 -2（`INVALID_SCHEMA`/`INVALID_GRAPH`），后续音频与不中断渲染逐字节相同 |
| 采样播放位置 | — | 换图后位置连续（自检 samples.transport 通过） |

`probe-swap-continuity.py` 退出码 0；自检 `swapContinuity` 同时覆盖非整周期 375 Hz 与 330 Hz 帧 1280 两种边界。

**模块矩阵（28 个版本）**

| 状态 | 数量 |
| --- | --- |
| 可加载（native create 成功） | 28/28 |
| 可出音（原生与参考均非静音） | 28/28 |
| 已对照（有原生↔参考读数） | 28/28 |
| 逐版本声音在预写容差内 | **21/28** |

容差内：sine、white-noise、pink-noise、noise-burst、sample-player 0.1.0/0.2.0、gain、pan、mixer、gate、lfo、event-source、五种滤波器、reverb、modal-resonator、compressor、limiter。其中 reverb、modal-resonator、white-noise、pink-noise、noise-burst 与参考**逐字节相同**，compressor/limiter 与其余为 ≤1 LSB。

容差外 7 个版本（triangle、square、sawtooth、fm、delay、distortion、saturation）为已登记的实现边界（Chrome 波表振荡器、4× 过采样、DelayNode 补偿），逐项原因、证据与建议见 [原生与 Web Audio 的声音差异](../../../../work/m2-5-native-engine/NATIVE_SOUND_DIFFERENCES.md)，交 Developer A 评审，不静默替换。容差矩阵在首次对照前冻结（manifest 记录指纹），未在对照后放宽。

**宿主对照读数（30 个计划，48 kHz）**

| 对照 | 结果 |
| --- | --- |
| 原生 vs Web Audio 参考 | 22/30 在容差内、4 份逐字节相同、8 项为已登记差异 |
| Chrome AudioWorklet vs 参考 | 22/30 在容差内，与原生结论一致 |
| 跨宿主（worklet vs 原生） | 29/30 逐字节相同（compressor 一份差 1 样本 1 LSB） |
| 05 四组切片回归 | 原生 4/4、Worklet 4/4，跨宿主 4/4 逐字节相同，sha 与 05 证据一致 |

新增覆盖：立体声计划（pan 左右分置，左右声道各 ≤1 LSB）、包络自动化（sine 频率与增益双包络，最大 5 LSB，引擎已修正一采样 step 错位）、复杂组合计划（reverb + modal + compressor + limiter，12 节点，≤1 LSB）。

**性能（12 节点复杂计划，1 s、375 块 × 128 帧，预算 2666.7 µs）**

| 轮次 | 最慢块 µs | 超预算 | 渲染分配 |
| --- | --- | --- | --- |
| 1 | 1608.9 | 0 | 0 |
| 2 | 1688.2 | 0 | 0 |
| 3 | 1679.5 | 0 | 0 |

最慢块为预算 63.3%，开销主要在 reverb 818.8 µs 与 modal 756.8 µs；30 个计划全部 `overBudget=0`、`renderAllocations=0`。自检另有 62 节点图 3 轮最慢 182.9 µs、0 超预算。

**构建产物（`build/build.json`，2026-12-08T17:09:20+08:00）**

| 产物 | 大小 | sha256 |
| --- | --- | --- |
| `anae-native-run.exe` | 800,768 | `738ab864a151a20e94e5ac010c04f8a5b15e757dd47cc1580e219d9dd4718c39` |
| `anae-selfcheck.exe` | 1,337,344 | `77299bcdf050fbf3b380080f268c5dc22dede5a8d9f655e13649d2c5a24050c4` |
| `anae-native.wasm` | 3,988,653 | `c64f0ac66b3303b0288cb8dfaf6a04f855ddc9b1611a9ce820f7dbf7db9f2f94` |
| `anae-native-run.wasm` | 4,146,443 | `593f07de25c2b80ed99a286a8fe57023d8893c34f875c72404a60cc589ec41e5` |
| `anae-native.dll` | 788,480 | `e8a59175465ffe542f495d41875f78a432f9c771df9ab76446cfe46102f50dcf` |

**未覆盖项**

- 7 个版本的实质差异与包络残差保留为已登记差异，逐样本一致需另立引擎返修。
- Worklet 计时分辨率仍为 `Date.now`，权威最慢块来自原生运行器；无人工听感与物理声卡。
- `parameter.set` 时间线事件仍不参与渲染（与参考一致）；换图要求块边界与单控制线程。

### M2.5-05b 换图时长与声音对照

- 换图时长的两个原生 ABI 反例均返回成功。512→1024 帧在第 512 帧后仍静音，1024→512 帧在第 512 帧后仍出声，`plan_info` 在接管后仍报告旧时长。按同一实例的当前播放位置，在接管边界切换时长、淡出和越界静音行为，明确 ABI 的可见时点。复验延长、缩短、跨结尾的短块、连续和失败换图、同计划换图以及仅改增益。Windows 与真实 AudioWorklet 均应有证据，渲染路径继续无堆分配。
- 在冻结参考和容差下定位包络自动化残差，分别比较参数事件样本位置、参数曲线及最终 PCM，并量化 Windows 与 AudioWorklet 的残差。逐一处理七个超容差模块版本。已承诺的语义，例如起始相位和延迟，需按原规格验证。无法兼容的算法差异提交 Developer A 审阅，提案应覆盖版本选择、能力标记和既有工程行为。
- 核对 Blink DynamicsCompressor 移植文件和版本，补齐 README 所指的版权与许可声明，并覆盖 DLL 和 WASM 分发材料。
- 重跑全 30 份双宿主声音对照、原 05 四组切片、连续性及实时预算检查。将独立反例、实测与契约提案分别记录。05b 自测结束后接 06a，公开行为的验收仍需评审。 [独立复验](../../m2-5-05a-06-review.md)

### M2.5-05c 换图分块一致性与声音收尾

- **允许修改**。`packages/native-engine/` 与对应原生复跑夹具。复用现有 ABI、SoundGraph 格式和模块版本。公共行为如需调整，提交 Developer A 评审说明与兼容范围。
- **换图**。复现同一工程在第 576 帧由 512 延长到 1024 帧的两个分块序列，要求旧 PCM 和新 PCM 分别逐样本一致。按现有 ABI 的停止规则让跨旧结尾块和完全在尾后的块拥有一致的节点状态。复验事件、采样和振荡状态，连续与失败换图、原两种时长变化、短块、双实例、零堆分配。分别在 Windows 和 AudioWorklet 路径留证。
- **声音**。实现已复现参考行为的 distortion/saturation 4× 过采样，核对延迟、干湿并联以及换图和预算。重跑冻结 30 计划矩阵与原 05 四组切片。给 fm、square、包络残差和 delay 兼容规则一份基于最新读数的 Developer A 评审材料。超出原容差的情况继续带实际读数并标记未通过。
- 05c 自测后接 06b，两卡分别留证。正式验收独立核查。 [独立复验](../../m2-5-05b-06a-review.md#05c-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：换图分块和过采样修复通过 Tech Leader 独立复验。补测发现小数延迟被取整，交 05d。既有三个超差项保留未通过标记。 [独立复验](../../m2-5-05c-06b-review.md)

**改动文件**

- `packages/native-engine/src/engine.cpp`：`ane_engine_render` 改为只把节点图推进到已发布计划的结尾（跨结尾块渲染到 `frames` 后补零，不再整块推进），使跨尾块与「正好在结尾开始」的块留下相同节点状态；`processDrive` 接入 4× 过采样链；`copyState` 接管过采样器历史。
- `packages/native-engine/src/blink_oversampling.h`（新增）：Blink `WaveShaper` 4× 链的行为移植——两级 2× 升采样（128 抽头 Blackman 窗 sinc）、4096 点曲线、两级 2× 降采样（半带 reduced kernel + 中心抽头延迟线），链路延迟 192 帧。
- `packages/native-engine/src/selfcheck.cpp`：新增 `checkSwapBlockSchedules`（`ScheduleHarness`，4 类状态 + 暂停时钟相位锚点）并注册；自检 15 组。
- `packages/native-engine/include/anae_native.h`、`ABI.md`、`README.md`、`THIRD_PARTY_NOTICES.md`：写明分块停止规则、过采样来源与指纹（`wave_shaper_handler.cc` 22,477 B `01be2e2d…`、`up_sampler.cc` 6,274 B `01ee92ff…`、`down_sampler.cc` 6,801 B `8d70f5a6…`、`direct_convolver.cc` 3,328 B `69c4f6e2…`，提交 `39095d03…`）、模块矩阵与已知差异。
- `work/m2-5-native-engine/`：`results-engine-05c.json`、`results-05c/`（`oversampling/`、`worklet/`、`regression-05/`、各对照 JSON）、`worklet-schedules/`（Chrome 分块宿主与 `results-current.json`）、`DEVELOPER_A_05b_PROPOSAL.md` 的 05c 更新节。

**复跑命令**

```powershell
powershell -File packages/native-engine/build.ps1
powershell -File packages/native-engine/selfcheck.ps1 -SkipBuild -ResultsFile results-engine-05c.json
python -B work/m2-5-native-binding/probe-tl-05b-06a.py
python work/m2-5-native-engine/run-native-05a.py
python work/m2-5-native-engine/compare-wav.py --set 05a
node work/m2-5-native-engine/worklet/run-chrome.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
python work/m2-5-native-engine/compare-hosts.py --set 05a
node work/m2-5-native-engine/worklet-schedules/run-schedules.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
python work/m2-5-native-engine/results-05c/oversampling/probe-drive.py
python work/m2-5-native-engine/results-05c/oversampling/model_stream.py
```

**换图分块（复验阻塞项）**

Tech Leader 探针 `probe-tl-05b-06a.py` 的 `swapBlockSchedule`：修复前换图后首块 64 个样本全不同、`maxAbsDifference=0.8840312361717224`；修复后 `differentSamplesAfterSwap=0`、`maxAbsDifference=0.0`，两组都报告 1024 帧。自检 `swapBlockSchedules` 覆盖振荡器相位、事件游标与门状态、采样播放位置、biquad 与延迟线四类状态，前/后 PCM 差均为 0；另有「暂停时钟」锚点：换图后样本等于连续 1024 帧渲染在帧 512 起的包络加权值（差 2.3e-8，浮点舍入级）。

Chrome AudioWorklet（`worklet-schedules/`，最终 wasm `7ce8b02f…`）：**286 项断言 0 失败**；tone/gate/sample/filtered-delay 四组 A/B 分块在换图前（帧 0–575）与换图后（帧 576–1151）**最大差均为 0**，`plan_info` 前后 512→1024，四族 Worklet PCM 与原生 DLL 同场景逐字节相同；作用域证据与实时回调 12/12 通过。

**distortion / saturation 4× 过采样**

| 计划 | 修复前 | 修复后 | 冻结上限 |
| --- | --- | --- | --- |
| distortion | max 3981 / RMS 2706.4 | **max 1 / RMS 0.194** | 2 / 1.0 |
| saturation | max 7017 / RMS 4887.5 | **max 1 / RMS 0.088** | 2 / 1.0 |

- 群延迟：脉冲实测两个模块均 **192 帧**；流式模型与 05b 分块模型差 ≤3e-7；模型对冻结参考 max 1 LSB、RMS 0.054/0.048，证明链路结构（滤波+延迟）与参考一致。
- 干湿结构：参考侧是单个 `WaveShaperNode(oversample="4x")`、**全湿**（`renderer-webaudio/src/index.ts` 1291–1301），工程里的干湿由图中 `pre`/`level` 增益决定；原生保持同一结构。
- 换图状态：同计划换图逐字节相同；仅改 `level` 增益误差 **0 LSB**，说明过采样历史被正确接管。
- 复杂图：`complex-new-modules` 375 块最慢 **2050.6 µs**（预算 2666.7），超预算 0、渲染分配 0；自检 62 节点图三轮最慢 227.1 µs、0 超预算。

**冻结矩阵与回归**

| 项 | 读数 |
| --- | --- |
| 30 份原生 ↔ 冻结参考 | **27/30**（05b 为 25/30），4 份逐字节相同 |
| 30 份 Worklet ↔ 冻结参考 | **27/30**，与原生逐计划一致 |
| 跨宿主 | 29/30 逐字节相同（compressor 一份 1 样本 1 LSB） |
| 模块矩阵（28 版本） | **26/28** 在容差内，仅 fm、square 超差 |
| 05 四组切片 | 原生 4/4、Worklet 4/4、跨宿主 4/4，哈希 `2a905d03…`/`64c12869…`/`0f07cb30…`/`86649ae4…` 不变 |
| 自检 / 探针 | 15 组 0 失败；`probe-swap-continuity`、`probe-tl-boundaries`、`probe-tl-05b-06a` 均退出 0 |

**未覆盖项**

- `fm`（4 LSB）、`square`（3 LSB）、`envelope-automation`（5 LSB）保留原始读数与未通过标记；兼容口径见 `DEVELOPER_A_05b_PROPOSAL.md` 的 05c 小节（fm 需另一轮「正弦波表」切片，会改动 05 四组切片基线）。
- 无人工听感与物理声卡；Worklet 为 `ANE_ENGINE_NO_TIMING` 构建，块耗时权威读数在原生侧。

### M2.5-05d 小数延迟与声音兼容

- **范围**。原生 delay 的时长解析、延迟线及状态迁移、双宿主证据和现有差异说明。保持工程格式和冻结矩阵。
- **复现**。48 kHz 下全湿无反馈，比较 10 和 10.0078125 ms。后者对应 480.375 帧。整数对照与 Web Audio 只差 1 LSB，小数对照最大差 186 LSB。两种参数在 Windows 原生输出完全相同，Chrome 输出有 23486 个样本变化。使用 `probe-tl-05c-06b.py` 的 prepare/measure 命令。
- **验收**。对齐小数延迟，补正整数、小数、有无反馈、干湿并联、短块和换图历史。用 Windows 原生、真实 AudioWorklet 与固定 Web Audio 对照重跑，给出湿声与反馈时序、逐样本数据、堆分配和块预算。保留原 30 份矩阵和四组切片。已超差的 fm、square 和包络随最新数据交 Developer A 决议。任何会改变共享声音语义或基线的方案先评审。
- 实测自测结束后接 06c，两张卡分别留证。 [独立复验](../../m2-5-05c-06b-review.md#05d-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：05d 的静态整数与小数延迟通过独立复验。补测发现延长现有 delay 节点时会丢失较早的输入，交 05e。既有声音超差口径待 Developer A。 [独立复验](../../m2-5-05d-06c-review.md)

**改动文件**

- `packages/native-engine/src/engine.cpp`：`DelayNode` 的延迟抽头改为 `double` 帧数（`delayFrames`/`wetDelayFrames`/`loopDelayFrames`），`processDelay` 按 Blink `DelayLine::Process` 的方式在相邻抽头间做线性插值；节点创建时不再 `llround` 取整，反馈补偿（湿声 `T−128`、环 `T`）同样保留小数；环形缓冲长度按上取整分配。
- `packages/native-engine/src/selfcheck.cpp`：新增 `checkFractionalDelay`（门脉冲探针，7 个用例）并注册，自检 16 组。
- `work/m2-5-native-engine/`：`results-05d/`（`make-05d.py`、`README.md`、`results.json`、`native/`、`worklet/`、`native-plans/`、`regression-05/`、`results-*-05d.json`）、`plans-05d/`（5 份双宿主计划 + manifest）、`reference-05d/`（Web Audio 参考）、`results-engine-05d.json`；`worklet-schedules/` 用新 wasm 冻结快照并重跑。

**复跑命令**

```powershell
powershell -File packages/native-engine/build.ps1
powershell -File packages/native-engine/selfcheck.ps1 -SkipBuild -ResultsFile results-engine-05d.json
python -B work/m2-5-native-binding/probe-tl-05c-06b.py --prepare-delay
node work/m2-r-07-09/tools/render.mjs work/m2-5-native-engine/tl-delay-05c/job.json
python -B work/m2-5-native-binding/probe-tl-05c-06b.py --measure-delay
python work/m2-5-native-engine/results-05d/make-05d.py all
python work/m2-5-native-engine/run-native-05a.py
python work/m2-5-native-engine/compare-wav.py --set 05a
node work/m2-5-native-engine/worklet-schedules/tools/freeze-snapshot.mjs
node work/m2-5-native-engine/worklet-schedules/run-schedules.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
python work/m2-5-native-engine/results-05c/oversampling/probe-drive.py
```

**复现与修复（Tech Leader 探针原样运行）**

48 kHz、全湿、无反馈，10 ms（480 帧）与 10.0078125 ms（480.375 帧）：

| 读数 | 修复前 | 修复后 |
| --- | --- | --- |
| 整数用例 原生 ↔ Web | max 1 / RMS 0.1417 | max 1 / RMS 0.1417 |
| 小数用例 原生 ↔ Web | **max 186 / RMS 129.37**，23486 样本 | **max 1 / RMS 0.1739**，726 样本 |
| 原生对参数变化的响应 | **0 样本**（两份完全相同） | 23486 样本，与 Web 一致 |

根因：创建节点时 `llround` 取整 + 整数读指针。修复：小数帧 + 线性插值。

**新增双宿主用例（`plans-05d/`，独立于冻结 30 份）**

| 计划 | 原生 ↔ Web max / RMS | Worklet ↔ Web max / RMS | 原生 ↔ Worklet |
| --- | --- | --- | --- |
| 10 ms 全湿无反馈 | 1 / 0.1417 | 1 / 0.1417 | 逐字节相同 |
| 10.0078125 ms 全湿无反馈 | 1 / 0.1739 | 1 / 0.1739 | 逐字节相同 |
| 10.0078125 ms 干湿 0.5 | 1 / 0.1213 | 1 / 0.1213 | 逐字节相同 |
| 40 ms 反馈 0.3 | 1 / 0.1146 | 1 / 0.1146 | 逐字节相同 |
| 40.0078125 ms 反馈 0.3 | 1 / 0.1084 | 1 / 0.1084 | 逐字节相同 |
| 40.0078125 ms 反馈 0.3、计划块 64 | 1 / 0.1084 | 不适用（宿主量子 128） | — |

- 参数响应一致：10 vs 10.0078125 ms 两边均 max 186；40 vs 40.0078125 ms（反馈 0.3）两边均 max 122。
- 短块：64 帧计划块与 128 帧块的同一参数渲染逐样本相同（max 0）；AudioWorklet 渲染量子固定 128，无法驱动 64 帧计划块，短块语义由原生运行器与自检的「128 帧计划按 64/32 切分调用」覆盖。

**自检（`results-engine-05d.json` → `fractionalDelay`）**

整数抽头在门后 480 帧、幅度 0.85595；小数拆为 0.53497/0.32098（0.625/0.375，和相同）；两参数最大差 0.32098（修复前 0）；干湿并联 0.42798/0.42798；首次湿声 = 门 + 1792、回声间隔 1920（整数与小数一致）；短块切分与换图历史逐字节一致。16 组自检 0 失败、渲染分配 0。

**回归**

| 项 | 读数 |
| --- | --- |
| 冻结 30 份（原生 / Worklet） | 27/30 / 27/30，超差为 fm 4、square 3、envelope 5 LSB |
| 跨宿主 | 29/30 逐字节相同 |
| 05 四组切片 | 原生 4/4、Worklet 4/4、跨宿主 4/4，哈希不变 |
| 05c 分块（Worklet）/ 过采样 | 新 wasm 上重跑通过；延迟 192 帧、同计划换图逐字节、仅改增益 0 LSB |
| 块耗时 | `complex-new-modules` 最慢 1879.6 µs（预算 2666.7），超预算 0、分配 0；05d 六计划最慢 15.8 µs |

**未覆盖项**

- 无人工听感与物理声卡；Worklet 侧不计块耗时。
- `fm`/`square`/包络残差保留未通过标记，兼容口径见 `DEVELOPER_A_05b_PROPOSAL.md` 的 05d 小节。

### M2.5-05e 兼容换图的延迟历史

- **范围**。原生 delay 延迟线容量、历史迁移与宿主证据。工程格式、共享 ABI 及冻结对照沿用现有版本。
- **复现**。用 `probe-tl-05d-06c.py` 比较第 2048 帧 10.0078125→40.0078125 ms 的无反馈、全湿换图。换图后首 128 帧全部静音，目标延迟连续对照峰值 0.349921。相同延迟和缩短方向各 0/128 样本不同。
- **验收**。兼容节点在换图边界继承新抽头需要的已播放历史。覆盖同值、延长、缩短、环形边界、小数抽头、反馈与实例隔离。无反馈使用相同输入的连续对照，反馈用分段模型验证旧状态与新抽头。Windows 与真实 AudioWorklet 留证，记录每实例内存、换图成本、最慢块和渲染零堆分配。重跑 05d 六组、冻结 30 份与原四组。与 Developer A 确认相关兼容口径。
- 05e 独立复验和相关契约评审完成后开始 07。 [独立复验](../../m2-5-05d-06c-review.md#05e-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：自测、双宿主独立证据与回归全部通过，已交付，待 Tech Leader 独立复验。工程格式、C ABI、绑定与冻结容差未改；契约事实与待议口径见 [Developer A 评审材料](../../../../work/m2-5-native-engine/results-05e/DEVELOPER_A_REVIEW.md)。

**改动文件**

- `packages/native-engine/src/engine.cpp`：新增 `kDelayMaxTimeMs = 1000.0`（公开 `anae.delay@0.1.0` 的 timeMs 上限）。延迟环在 `create` 按模块最大时长分配 `ceil(1000 ms * sampleRate / 1000) + 2` 帧/声道（48 kHz 为 48 002 个 float32，192 008 B/声道，384 016 B 立体声），不再按当前抽头分配；`copyCompatibleNodeState` 的 delay 分支在容量相同时整环拷贝（旧实现按新旧线长取最小），容量不同时保留逐样本回退。新增上限校验：`timeMs > 1000` 返回 `INVALID_GRAPH: The delay time must not exceed 1000 ms.`。渲染循环未改。
- `packages/native-engine/src/selfcheck.cpp`：新增 `checkDelayHistory` 自检组（11 个用例，含同值、延长、缩短、双小数、环形边界、反馈分段模型、实例隔离与模块上限拒绝），自检 17 组。
- `packages/native-engine/ABI.md`：在「State carried across a compatible swap」写明固定容量、每实例内存、延长读历史与超上限拒绝；`README.md` 第 6 节状态接管表与新增第 13 节记录 05e。
- `work/m2-5-native-engine/results-05e/`：`make-05e.py`、`results.json`、`README.md`、`DEVELOPER_A_REVIEW.md`、`plans/`、`runner/`、`logs/`、`worklet/`（Chrome AudioWorklet 宿主、10 份计划、wasm 快照、双宿主 PCM、`results.json`、`README.md`）、`regression/`（六步复跑、`summary.json`、`README.md`、日志与证据副本、05 四组切片重渲染）。

**复跑命令**

```powershell
powershell -File packages/native-engine/build.ps1
powershell -File packages/native-engine/selfcheck.ps1 -SkipBuild -ResultsFile results-engine-05e.json
python -B work/m2-5-native-binding/probe-tl-05d-06c.py
python -B work/m2-5-native-engine/results-05e/make-05e.py all
node work/m2-5-native-engine/results-05e/worklet/run.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
```

回归六步的逐条命令、日志路径与非零退出码说明见 `work/m2-5-native-engine/results-05e/regression/README.md` 第 1 节；冻结参考与容差矩阵未改，`plans-05a/manifest.json` 保持 `f490a0a4…`。

**修复前后（Tech Leader 探针原样运行）**

48 kHz、全湿、无反馈，同一 delay 节点在第 2048 帧换图：

| 换图 | 修复前（05d 复验记录） | 修复后 |
| --- | --- | --- |
| 10.0078125 → 10.0078125 ms | 0/128 不同，峰值 0.349901 | 0/128 不同，峰值 0.349901 |
| 40.0078125 → 10.0078125 ms | 0/128 不同，峰值 0.349901 | 0/128 不同，峰值 0.349901 |
| 10.0078125 → 40.0078125 ms | **128/128 不同，输出峰值 0** | **0/128 不同，峰值 0.34992140**（连续对照 0.34992140） |

三行都保持 `maxAbsDifference = 0`、`renderAllocations = 0`。根因是旧环按当前抽头分配（10.0078125 ms 计划为 483 帧），延长后新抽头需要的历史已被覆盖；修复后旧计划始终持有模块最大时长所需的全部历史。

**双宿主与分段参考**

| 场景 | 原生对连续/分段参考 | AudioWorklet |
| --- | --- | --- |
| 同值 10.0078125 → 10.0078125 ms | 0/21 888，峰值 0.34990114 | 0/21 952 bit-exact，峰值 0.34990114 |
| 延长 10.0078125 → 40.0078125 ms | 0/21 888，峰值 **0.34992141** | 0/21 952 bit-exact，峰值 **0.34992141**，换图后 128/128 非零 |
| 缩短 40.0078125 → 10.0078125 ms | 0/21 888，峰值 0.34990114 | 0/21 952 bit-exact |
| 小数 13.328125 → 21.7578125 ms | 0/21 888（639.75 → 1044.375 帧） | — |
| 环形边界 10.0078125 → 999.984375 ms，第 49 152 帧换图 | 0/768（环已绕回），峰值 0.34993860 | 0/128 bit-exact，峰值 0.34993860 |
| 反馈延长 10.0078125 → 40.0078125 ms，fb 0.3，wet 0.5 | 分段模型 **0/256**；连续对照差 0.052477 | 与 Windows DLL 全程 **0/24 000** bit-exact |
| 反馈缩短 40.0078125 → 10.0078125 ms | 分段模型 0/256；连续对照差 0.045261 | — |
| 反馈小数 13.328125（fb 0.6）→ 21.7578125（fb 0.2，wet 0.5） | 分段模型 0/256；连续对照差 0.103839 | — |
| 环形边界反馈 | 分段模型 0/256；连续对照差 0.049658 | — |
| 两实例隔离 | 换图实例与未换图实例各 0/128，swaps 1 / 0 | — |
| 模块上限 | timeMs 1000 接受；1000.5 返回 `INVALID_GRAPH` | — |

- 反馈的参考是分段模型：旧参数到换图帧、新参数之后，共用同一环；引擎逐样本 bit-exact。连续对照的差异是旧反馈历史按旧时序形成，属于预期，不作为失败。
- AudioWorklet 用真实 `anae-native.wasm`（`63ed67e1…`）在 `AudioWorkletGlobalScope` 内跑 5 个场景（SUT + control），**171/171 必需断言 + 47/47 参考断言（共 218 项，0 失败）**；SUT 与 Windows DLL 全程 bit-exact，作用域证据、MessagePort 换图握手、`plan_info` 可见点、`renderAllocations = 0`、Chrome 退出/端口释放均已留证。

**自检、内存、换图耗时、最慢块**

- 自检 17 组 0 失败；`delayHistory` 11 个用例全部通过，`ringCapacityFrames = 48002`、`ringBytesMonoInstance = 192008`、`ringBytesStereoInstance = 384016`，所有用例 `maxAbsDifference = 0`、`renderAllocations = 0`。
- 每实例内存（新进程 PrivateUsage，24 个存活实例取中位，5 次）：`sine→gain→delay` 741 546.7 B，`sine→gain→gain`（3 节点无环）529 578.7 B，**边际环成本 211 968 B 实测**（float32 载荷 192 008 B，其余为 Windows 堆取整）；相对旧 483 帧环每单声道实例 +190 076 B，立体声公式 384 016 B。
- 换图耗时（原生控制侧，预序列化计划，40 次中位）：delay 计划 **19.65 µs**（最小 19.1 / 最大 74.6），3 节点无环基线 11.3 µs；Python `json.dumps` 另计 8.8 µs。自检内换图（含计划解析/编译）60–90 µs，全部在控制侧。
- 矩阵内最慢渲染块 19.6 µs（`feedback-shorten`），预算 2666.7 µs；所有场景与两实例 `overBudget = 0`、`renderAllocations = 0`。

**回归（同一构建，冻结参考与容差未改）**

| 项 | 读数 |
| --- | --- |
| 05d 六份延迟用例，原生/Worklet/Web | 5/5 Worklet 覆盖计划：原生↔Web、Worklet↔Web 各 max **1 LSB**，原生↔Worklet **0 样本不同**；64 帧短块（原生专属）max 1 LSB；10 vs 10.0078125 ms 两端 max **186**，40 vs 40.0078125 ms（fb 0.3）两端 max **122**；64 vs 128 帧块 0 差异 |
| 05c 分块（真实 AudioWorklet） | **286/286 断言**（245 页面 + 41 跨宿主）0 失败；四族换图前后 max 差 0、换图后首 64 样本 0；`plan_info` 512→1024；跨宿主 PCM 与 DLL 逐字节相同；实时 12/12、376 次回调、分配 0 |
| 05c 过采样 | distortion/saturation 群延迟 **192/192 帧**；同计划换图 0；仅改增益 0 LSB；模型残差 max 1 LSB、RMS 0.0876；复杂图 375 块最慢 **2112.3 µs**（预算 2666.7），超预算 0、分配 0；冻结矩阵 distortion max **1 / RMS 0.1944**、saturation max **1 / RMS 0.0880** |
| 冻结 30 份 + 原 05 四组，原生 | **27/30 在容差内、4 份逐字节相同**；超差仍为 envelope max **5 / RMS 1.8334**、fm max **4 / RMS 1.5810**、square max **3 / RMS 0.1**；模块矩阵 **26/28**；原四组 **4/4**，哈希 `2a905d03…` / `64c12869…` / `0f07cb30…` / `86649ae4…` 复现；复杂组合最慢 **1819.1 µs**，超预算 0 |
| 冻结 30 份 + 跨宿主，Worklet | Worklet **27/30**（同三项、同读数）；跨宿主 **29/30 逐字节相同**，仅 compressor 差 1 样本 / 1 LSB（帧 4113） |
| 绑定与项目回归 | 绑定证据 **10/10**；Python Core **301/301**（含 28 项绑定测试），0 跳过/失败；两份工程 WAV 仍分别逐字节相同 |

**未覆盖项与边界**

- 每实例内存是本机 Windows 堆口径；环的精确载荷是公式值。AudioWorklet 侧只离线（`OfflineAudioContext`），无物理声卡/实时调度/块耗时权威读数；块耗时与换图成本以原生为准。
- AudioWorklet 未重测「修复前首块全静音」，因为工作区没有 pre-05e wasm 快照；该行引用 05d 原生复验记录。`plan_info` 的 frames 可见点在换图两侧相同时不产生差值，由 05b 自检的异时长用例覆盖。
- 反馈换图的语义按「继承旧环，参数在换图边界生效」实现并留证，交 Developer A 确认；fm/square/包络残差按实测单独登记，未放宽冻结容差。
- 冻结矩阵的 `run-chrome.mjs` 页面 sanity 门与 `compare-wav.py --set 05a` 在已知超差计划上会返回 1，这是既有预期；权威判定为 27/30。

**下一步**：Tech Leader 独立复验 05e；相关契约评审通过后开始 07 Python SDK。

## M2.5-06 Python/C++ Binding

### 执行交接

- **目标**。用薄 Python 绑定加载同一套 C++ Native Engine，接收 Python Core 准备的计划，实际返回原生 PCM。复用已经可运行的 ctypes 原型习惯或项目选定的绑定机制。Python 留在创作与控制侧，运行包本身可独立于 Python。
- **范围**。在 `packages/native-engine/` 增加可复建的 Windows 共享库目标，绑定接入 `packages/anae-core/python/`，测试放 `tests/python-core/`，复跑放 `work/m2-5-native-binding/`。正式创作 SDK 归 07，Studio 接线归 08。
- **验收**。按导出符号核实调用约定、参数类型、返回值、错误映射、用户缓冲区、所有权和线程边界。使用两个实例验证生命周期，覆盖合法与无效计划、块长和短块、换图失败保留、重复关闭、关闭后调用、实例隔离和释放。Python 回调不得进入实时渲染。明确一个实例的渲染线程及销毁前的停播条件。
- **对照**。同一计划经 Python 绑定和 C++ runner 渲染，以同规格比较 PCM。包含一个无素材工程和一个含嵌入采样工程，同时保留 05a 的声音与 Windows/Chrome 对照。提交 ABI 说明、构建命令、复跑证据和待评审契约。Linux 暂缓，Godot 归 M6-02。

### 交付记录 · Programmer，2026-12-08

**状态**：06 自测全部通过，已交付，待 Tech Leader 独立复验。正式创作 SDK 归 07，Studio 接线归 08，完整宿主验收归 09。

**文件清单**

- `packages/native-engine/include/anae_native.h`、`ABI.md`：C ABI 契约（符号、签名、错误映射、缓冲区所有权、线程边界、换图状态接管范围）。`ane_engine_stats` 为 `void`，此前错误的整数返回说明已修正。
- `packages/native-engine/build.ps1`：新增 `anae-native.dll` 共享库目标，五个产物与 sha256 记入 `build/build.json`。
- `packages/anae-core/python/anae_core/native_binding.py`：`NativeLibrary`（ctypes 签名绑定、库定位与 `ANAE_NATIVE_LIBRARY` 覆盖）、`NativeEngine`（create/render/swap/stats/close、上下文管理、幂等关闭、关闭后拒绝）、`AneNativeError`（把引擎的错误前缀映射为契约错误码）、`render_plan`（整计划渲染并编码为与 runner 相同的 PCM16 WAV）。
- `tests/python-core/test_core_native_binding.py`（12 项，库缺失时跳过）。
- `work/m2-5-native-binding/`：`compare-binding.py`（证据套件）、`results.json`、`README.md`（构建、复跑、ABI 说明与边界）。

- 事件帧：计划参数点 960/2400/5760/14400/21600 帧；原生模型对 PCM 误差 0，gain 首个变化帧 960；参考首个变化帧同为 960，5 个可分辨参数点拟合偏移全为 0。无事件帧错位。
- 参数曲线：gain 反推误差 ≤1.98 LSB（量化级），frequency 反推 219.97/383.62/440.00 Hz 对期望 220/383.62/440；原生曲线与 Web Audio 规则一致。
- 最终 PCM：5 LSB / RMS 1.8334 LSB，与信号导数相关 −0.8834（相位型），同相位波表项仅 0.0051 LSB；归因为 Chrome float32 AudioParamTimeline 求值差，不是事件帧、曲线或波表错位。保留为已登记差异。

**七个超容差版本：对齐结果**

根因全部定位（周期波表、4× 过采样链、FM 负频钳位、delay 反馈补偿）。冻结参考与冻结容差零改动，逐项处理如下：

| 版本 | 修复前 max / RMS LSB | 修复后 max / RMS LSB | 冻结上限 | 结论 |
| --- | --- | --- | --- | --- |
| `anae.fm` | 13106 / 6400.85 | **4 / 1.5810** | 2 / 1.0 | 负频对称钳位 bug 已修；达模型下限，仍差 2 LSB |
| `anae.delay` | 5940 / 3030.75 | **1 / 0.1146** | 2 / 1.0 | 反馈补偿对齐（湿声 T−128、环 T），进容差 |
| `anae.triangle` | 5 / 0.7151 | **1 / 0.0686** | 2 / 1.0 | 改用 Blink 周期波表，进容差 |
| `anae.sawtooth` | 3933 / 3596.15 | **1 / 0.0504** | 2 / 1.0 | 周期波表 + 半周期相位约定，进容差 |
| `anae.square` | 846 / 589.64 | **3 / 0.1000** | 2 / 1.0 | 周期波表 + 截断级数峰值归一；差 1 LSB，如实保留 |
| `anae.distortion` | 3981 / 2706.43 | 未实现（行为不变） | 2 / 1.0 | 4× 半带过采样链可对齐，本轮未实现 |
| `anae.saturation` | 7017 / 4887.53 | 未实现（行为不变） | 2 / 1.0 | 同上 |

- 30 份矩阵从 **22/30 提升到 25/30**（4 份逐字节相同）；模块矩阵从 21/28 提升到 **24/28** 在容差内，仍超差 4 项（fm、square、distortion、saturation），继续标记未通过，容差未放宽。
- 新构建上 Worklet 侧同为 25/30，跨宿主 29/30 逐字节相同；05 四组切片哈希不变。
- 新增 `anae-selfcheck` 第 13 组 `alignedModules`：FM 对称钳位解析模型（9600 样本中 3 样本差 5.3e-16，负频占比 41.92%）、delay 独立环模型 0 差（脉冲实测湿声 +1792/反馈 +1920）、三个振荡器与波表模型 0 差、相对 Fourier 级数残差 ≤1.9e-7。
- Blink 周期波表移植来源记入 `THIRD_PARTY_NOTICES.md`：`periodic_wave_handler.cc`（17,076 B，SHA-256 `940a3fad…`）、`oscillator_handler.cc`（29,147 B，`a34fc084…`），固定提交 `39095d03d67beb956ec7983cb4a51833536dc894`，BSD 3-Clause 全文保留。
- 说明：FM 修复后仍超差 2 LSB 属参考波表正弦算子与解析正弦的残差（同一现象在 sine 计划为 1 LSB、包络计划为 5 LSB）；square 差 1 LSB 已定位到参考表折点细节，唯一可压到 2 LSB 的常数偏移无源码依据，未采用以免过拟合。

**许可证**

`THIRD_PARTY_NOTICES.md`（9,608 B，sha256 `68ced430…`）记录 miniaudio 0.11.26（Unlicense/MIT-0）、Chromium Blink `dynamics_compressor.cc`（BSD 3-Clause，固定提交 `39095d03…`、文件 SHA-256 `be48c17c…`）与周期波表移植来源（`periodic_wave_handler.cc`、`oscillator_handler.cc` 指纹）。完整版权与免责声明随 `src/engine.cpp` 头注释、DLL、WASM 分发，`build.ps1` 复制到 `build/` 且 `build.json.thirdPartyNotices` 记录 `present=true`、字节数与 sha256。

**构建产物（`build/build.json`，2026-12-08T23:47:07+08:00）**

| 产物 | 大小 | sha256 |
| --- | --- | --- |
| `anae-native-run.exe` | 809,472 | `4722033adc355709aac1013e2c72a99db52bb2f0c91af3f6b20a2f97bd5e185f` |
| `anae-selfcheck.exe` | 1,410,048 | `450f6e719cf1b9a5e311883db481280608fc00e95cf064e69eb964687cd73941` |
| `anae-native.wasm` | 4,062,462 | `4b147f3e5a81197e6204ba89916e288bfc10f6d3e92e2ac6e85286380e5638b3` |
| `anae-native-run.wasm` | 4,230,060 | `316f4f593b7ceb7f8e473863faa59a7d1147c4122a13a2dbc23de42b27893fdb` |
| `anae-native.dll` | 795,648 | `d3944a62c40943c53aff27f25764de3ebbc546224ccab7c829b6b321ed460b6a` |

Chrome 换图证据已在对齐后的最终 wasm `4b147f3e…` 上重跑通过（快照与 `build/` 哈希一致），30 份双宿主矩阵、换图探针与自检也都在该构建上复跑通过。

**未覆盖项**

- 周期波表与 4× 过采样链若未能收敛到冻结容差，保留为待评审差异，不放宽容差。
- 无人工听感与物理声卡回环；Worklet 计时为 `Date.now` 分辨率，权威最慢块来自原生运行器。
- 播放位置已越过旧结尾后再换入更长计划时不推进图内部时钟（ABI 已写明边界）。
- Linux、Godot 不在本轮。

### M2.5-06a 渲染参数与缓冲区边界

- 复现并修复三个 Python 入口反例。`render(17.5)` 被截断为 17 帧且推进播放。`array('d')` 被当作 float32 缓冲并被改写。128 帧配置下请求 129 帧返回无定位的 `INTERNAL`。在分配与传指针前核对帧数和 float32 缓冲区类型、长度、可写性，稳定返回可定位诊断。失败须保持缓冲区、计数与后续 PCM。
- 接入 05b 确认的时长可见时点，用绑定校验延长、缩短和失败换图，让公开时长元数据与 ABI 及声音行为一致。
- 保留有效预分配缓冲复用、较长缓冲尾部不变、单声道与立体声、短块、生命周期和实例隔离。重跑无素材与嵌入采样的 binding/runner WAV、原绑定套件及 Python 回归，分别记录 ABI 提案和诊断。 [独立复验](../../m2-5-05a-06-review.md)

### 交付记录 · Programmer，2026-12-08

**状态**：Tech Leader 用本轮重建 DLL 确认三个原参数反例修复，绑定证据 10/10。公共错误结果反例转 06b。以下保留 Programmer 交付记录。 [独立复验](../../m2-5-05b-06a-review.md#06b-返修依据)

**改动文件**

- `packages/anae-core/python/anae_core/native_binding.py`：
  - 新增 `INVALID_ARGUMENT`（绑定层参数错误码，独立于 Core 契约码）与统一的参数校验：`frames` 必须是整数（整值浮点接受，17.5、布尔与非数值拒绝）、不得超计划 `blockFrames` 且诊断含操作名/请求值/上限；外部缓冲必须是可写 `array('f')`，`array('d')`、短缓冲、非 `array` 类型在分配和传指针前拒绝。
  - 拒绝路径不触碰缓冲、不推进渲染计数、不改变引擎状态；合法预分配缓冲保留复用，块外尾部不变。
  - `swap` 成功后重读 `ane_engine_plan_info`，`total_frames`/`block_frames`/`channels`/`sample_rate`/`duration_seconds` 与原生查询同一可见时点；失败换图两边都不变。新增 `plan_info()` 直接暴露原生查询。
- `tests/python-core/test_core_native_binding.py`：12 → 23 项，新增三个反例、失败后下一块一致、缓冲尾部不变、立体声短块与时长元数据四项。
- `work/m2-5-native-binding/compare-binding.py`：7 → 10 个证据用例（参数边界、缓冲复用、时长元数据）。
- `work/m2-5-native-binding/README.md`：新增 06a 小节。

**复跑命令**

```powershell
powershell -File packages/native-engine/build.ps1
python -B work/m2-5-native-binding/probe-tl-native-boundaries.py
python work/m2-5-native-binding/compare-binding.py
python -m unittest discover -s tests/python-core -v
```

**修复前后（复验探针原样运行）**

| 输入 | 修复前 | 修复后 |
| --- | --- | --- |
| `render(17.5)` | 接受为 17 帧，推进一块 | `INVALID_ARGUMENT`，operation `render`，消息含 `17.5`，计数 0 |
| `render(17, array('d'))` | 接受并改写缓冲 | `INVALID_ARGUMENT`，消息含 `float32`，缓冲逐字节不变，计数 0 |
| 128 帧配置 `render(129)` | `INTERNAL: native call failed without a message.` | `INVALID_ARGUMENT: render requested 129 frames but the plan block limit is 128.` |
| `render(17, array('f'))` | 正常 | 正常 |

**实际读数**

| 项目 | 结果 |
| --- | --- |
| 绑定证据套件 | 10/10（新增参数边界、缓冲复用、时长元数据） |
| 绑定单测 | 23/23，跳过 0，真实 DLL |
| 无素材 / 含嵌入采样工程 | 绑定与 runner WAV 仍分别逐字节相同 |
| 时长元数据 | 96→384：Python 与原生查询均 384，新结尾后静音；384→96：均 96；失败换图保持 96 |
| 缓冲复用 | 17/64 帧块后尾部不变；立体声 17 帧块 34 样本；渲染分配 0 |
| Python Core / 公共契约 / Node | 296/296、11/11、696/696 |
| 类型检查与编辑器构建 | 契约 `tsc`、原型 `vue-tsc`、`npm run build:editor` 通过 |

**接口说明**

- 参数错误码 `INVALID_ARGUMENT` 只由绑定层产生，不进入 Core 契约码集合；引擎返回的前缀码仍映射为契约码。
- `swap` 后元数据立即更新，与 ABI 的「swap 成功返回即可见」一致；渲染从下一块起按新时长。
- 合法预分配 `array('f')` 复用不触发 Python 分配，渲染路径仍零堆分配。

**未覆盖项**

- 参数校验只覆盖 Python 入口；C ABI 的越界帧数仍由原生返回码拒绝。
- 绑定不负责多线程；一个引擎的渲染线程与销毁顺序沿用 06 的约定。
- Linux、Godot 不在本卡。

### M2.5-06b 绑定错误与公共契约

- **允许修改**。`native_binding.py`、绑定测试与本地复跑材料，按结果修订 ABI 的绑定说明。接续 05c 的 ABI。
- 复现 128 帧上限下请求 129 帧时 `AneNativeError.as_result()` 导出共享契约未定义的 `INVALID_ARGUMENT`。明确绑定本地异常与公共结果的转换，使用现有 Core 构建器检验公开结果。保留操作、请求值及允许范围。原生返回的合法错误码和错误细节继续按契约传递。
- 对错误帧数和错误缓冲复验输入不变、计数不推进和下一有效块不受影响。用真实 DLL 重跑 06a 的 10 组绑定证据、Python Core、公共契约和两份 PCM 对照。若确需新增共享错误码，先交 Developer A 评审。 [独立复验](../../m2-5-05b-06a-review.md#06b-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：错误码映射及绑定回归通过 Tech Leader 独立复验。公共错误对象的严格 Schema 校验仍失败，交 06c。 [独立复验](../../m2-5-05c-06b-review.md#06c-返修依据)

**改动文件**

- `packages/anae-core/python/anae_core/native_binding.py`：
  - 新增 `CONTRACT_CODES` 与 `PUBLIC_CODE_FOR_LOCAL`：绑定本地 `INVALID_ARGUMENT` 在公共 `Result` 中映射为 `INVALID_SCHEMA`，其余原生契约码原样传递，未知码降级为 `INTERNAL`。
  - `AneNativeError.public_code` 暴露映射结果；`as_result()` 产出经 `anae_core.errors.failure` 可接受的 `Result`，消息保留操作名/请求值/上限，并附 `local_code` 以便区分传输层错误与图错误。
- `packages/native-engine/ABI.md`：新增「Python binding error mapping」小节（两个错误码空间、映射表、失败不改缓冲/计数/状态的约定）。
- `work/m2-5-native-binding/README.md`：06b 小节（前后读数、复跑命令）。
- `work/m2-5-native-binding/compare-binding.py`：`argument-boundaries` 增加两个契约有效性断言（超块长、错误缓冲类型）。
- `tests/python-core/test_core_native_binding.py`：23 → 27 项，新增契约映射、`local_code`、原生码透传、消息保留三项。

**修复前后（Tech Leader 探针原样运行）**

| 字段 | 修复前 | 修复后 |
| --- | --- | --- |
| `bindingCode` | `INVALID_ARGUMENT` | `INVALID_ARGUMENT`（本地码保留） |
| `asResult.error.code` | `INVALID_ARGUMENT` | `INVALID_SCHEMA` |
| `acceptedByCore` | `false` | `true` |
| `coreFailure` | `Unknown contract error code 'INVALID_ARGUMENT'.` | `null` |
| `renderedBlocks` | 0 | 0 |

**实际读数**

| 项目 | 结果 |
| --- | --- |
| `probe-tl-05b-06a.py` | 两段均通过，退出 0 |
| 绑定证据套件 | 10/10（含两个契约有效性断言与 `local_code`） |
| 绑定单测 | 27/27，真实 DLL，跳过 0 |
| 错误输入后状态 | 缓冲逐字节不变、`renderedBlocks=0`、下一有效块与对照逐样本一致 |
| 两份工程 WAV | 无素材与含嵌入采样工程，Python 与 C++ runner 仍分别逐字节相同 |
| Python Core / 公共契约 | 300/300、11/11 |
| Node / 类型检查 / 编辑器构建 | 696/696、`tsc` 0、`vue-tsc` 0、`build:editor` 通过 |

**未覆盖项**

- 映射只覆盖绑定层参数校验；C ABI 越界帧数仍由原生返回码拒绝。
- 若后续新增共享错误码（例如正式的 `INVALID_ARGUMENT`），需先经 Developer A 评审，再把 `PUBLIC_CODE_FOR_LOCAL` 收敛为该码。

### M2.5-06c 公共错误对象的 Schema 兼容

- **范围**。Python 薄绑定、绑定专项测试、ABI 说明和本地复跑记录。采用现有 `#/$defs/Error` 和 Core 构建器。
- 复现 `render(129)` 的公共错误对象因 `local_code` 被 Schema 拒绝。公共 `Result` 只携带现有字段。本地原始码由异常及绑定诊断提供，保留可定位的诊断和现有映射。
- 对真实 `as_result()` 对象跑严格 Schema，覆盖帧数、缓冲区、原生错误、未知码回退及可选字段。失败不更改缓冲、计数或下一块音频。新 DLL 上重跑 10 组绑定对照、两份 WAV、项目回归。 [独立复验](../../m2-5-05c-06b-review.md#06c-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：06c 通过独立复验。五种真实公共错误对象均符合严格 Schema，真实 DLL 专项 28/28，无 06d。 [独立复验](../../m2-5-05d-06c-review.md#06c-公共错误对象)

**改动文件**

- `packages/anae-core/python/anae_core/native_binding.py`：`as_result()` 改为调用 `anae_core.errors.failure` 生成公共错误对象（只含 `code`/`message`/可选 `path`）；移除公共对象里的 `local_code`；新增 `AneNativeError.diagnostic()` 提供 `{"code", "localCode", "operation", "message"}` 供绑定日志使用。`PUBLIC_CODE_FOR_LOCAL` 与异常本地码 `INVALID_ARGUMENT` 保留。
- `packages/native-engine/ABI.md`：绑定错误映射小节按 06c 修订（公共对象只带契约字段，本地码只进异常与诊断）。
- `work/m2-5-native-binding/README.md`：06c 小节（前后读数、复跑命令）。
- `work/m2-5-native-binding/compare-binding.py`：用 `jsonschema.Draft202012Validator` 校验真实 `as_result()` 输出（超块长、错误缓冲两种拒绝）。
- `tests/python-core/test_core_native_binding.py`：27 → 28 项，覆盖非法帧数、非法缓冲、原生合法码透传、未知码回退，均跑严格 Schema；断言公共对象不含额外字段。

**复跑命令**

```powershell
python -B work/m2-5-native-binding/probe-tl-05c-06b.py
python work/m2-5-native-binding/compare-binding.py
python -m unittest discover -s tests/python-core -v
```

**修复前后（Tech Leader 探针无参运行）**

| 字段 | 修复前 | 修复后 |
| --- | --- | --- |
| `error` | 含 `local_code: "INVALID_ARGUMENT"` | 只含 `code`、`message` |
| `validWithPublicSchema` | `false` | **`true`** |
| `schemaErrors` | `Additional properties are not allowed ('local_code' was unexpected)` | `[]` |
| `renderedBlocks` | 0 | 0 |

**实际读数**
### M2.5-06b 绑定错误与公共契约

- **允许修改**。`native_binding.py`、绑定测试与本地复跑材料，按结果修订 ABI 的绑定说明。接续 05c 的 ABI。
- 复现 128 帧上限下请求 129 帧时 `AneNativeError.as_result()` 导出共享契约未定义的 `INVALID_ARGUMENT`。明确绑定本地异常与公共结果的转换，使用现有 Core 构建器检验公开结果。保留操作、请求值及允许范围。原生返回的合法错误码和错误细节继续按契约传递。
- 对错误帧数和错误缓冲复验输入不变、计数不推进和下一有效块不受影响。用真实 DLL 重跑 06a 的 10 组绑定证据、Python Core、公共契约和两份 PCM 对照。若确需新增共享错误码，先交 Developer A 评审。 [独立复验](../../m2-5-05b-06a-review.md#06b-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：错误码映射及绑定回归通过 Tech Leader 独立复验。公共错误对象的严格 Schema 校验仍失败，交 06c。 [独立复验](../../m2-5-05c-06b-review.md#06c-返修依据)

**改动文件**

- `packages/anae-core/python/anae_core/native_binding.py`：
  - 新增 `CONTRACT_CODES` 与 `PUBLIC_CODE_FOR_LOCAL`：绑定本地 `INVALID_ARGUMENT` 在公共 `Result` 中映射为 `INVALID_SCHEMA`，其余原生契约码原样传递，未知码降级为 `INTERNAL`。
  - `AneNativeError.public_code` 暴露映射结果；`as_result()` 产出经 `anae_core.errors.failure` 可接受的 `Result`，消息保留操作名/请求值/上限，并附 `local_code` 以便区分传输层错误与图错误。
- `packages/native-engine/ABI.md`：新增「Python binding error mapping」小节（两个错误码空间、映射表、失败不改缓冲/计数/状态的约定）。
- `work/m2-5-native-binding/README.md`：06b 小节（前后读数、复跑命令）。
- `work/m2-5-native-binding/compare-binding.py`：`argument-boundaries` 增加两个契约有效性断言（超块长、错误缓冲类型）。
- `tests/python-core/test_core_native_binding.py`：23 → 27 项，新增契约映射、`local_code`、原生码透传、消息保留三项。

**修复前后（Tech Leader 探针原样运行）**

| 字段 | 修复前 | 修复后 |
| --- | --- | --- |
| `bindingCode` | `INVALID_ARGUMENT` | `INVALID_ARGUMENT`（本地码保留） |
| `asResult.error.code` | `INVALID_ARGUMENT` | `INVALID_SCHEMA` |
| `acceptedByCore` | `false` | `true` |
| `coreFailure` | `Unknown contract error code 'INVALID_ARGUMENT'.` | `null` |
| `renderedBlocks` | 0 | 0 |

**实际读数**

| 项目 | 结果 |
| --- | --- |
| `probe-tl-05b-06a.py` | 两段均通过，退出 0 |
| 绑定证据套件 | 10/10（含两个契约有效性断言与 `local_code`） |
| 绑定单测 | 27/27，真实 DLL，跳过 0 |
| 错误输入后状态 | 缓冲逐字节不变、`renderedBlocks=0`、下一有效块与对照逐样本一致 |
| 两份工程 WAV | 无素材与含嵌入采样工程，Python 与 C++ runner 仍分别逐字节相同 |
| Python Core / 公共契约 | 300/300、11/11 |
| Node / 类型检查 / 编辑器构建 | 696/696、`tsc` 0、`vue-tsc` 0、`build:editor` 通过 |

**未覆盖项**

- 映射只覆盖绑定层参数校验；C ABI 越界帧数仍由原生返回码拒绝。
- 若后续新增共享错误码（例如正式的 `INVALID_ARGUMENT`），需先经 Developer A 评审，再把 `PUBLIC_CODE_FOR_LOCAL` 收敛为该码。

### M2.5-06c 公共错误对象的 Schema 兼容

- **范围**。Python 薄绑定、绑定专项测试、ABI 说明和本地复跑记录。采用现有 `#/$defs/Error` 和 Core 构建器。
- 复现 `render(129)` 的公共错误对象因 `local_code` 被 Schema 拒绝。公共 `Result` 只携带现有字段。本地原始码由异常及绑定诊断提供，保留可定位的诊断和现有映射。
- 对真实 `as_result()` 对象跑严格 Schema，覆盖帧数、缓冲区、原生错误、未知码回退及可选字段。失败不更改缓冲、计数或下一块音频。新 DLL 上重跑 10 组绑定对照、两份 WAV、项目回归。 [独立复验](../../m2-5-05c-06b-review.md#06c-返修依据)

#### 交付记录 · Programmer，2026-12-09

**状态**：06c 通过独立复验。五种真实公共错误对象均符合严格 Schema，真实 DLL 专项 28/28，无 06d。 [独立复验](../../m2-5-05d-06c-review.md#06c-公共错误对象)

**改动文件**

- `packages/anae-core/python/anae_core/native_binding.py`：`as_result()` 改为调用 `anae_core.errors.failure` 生成公共错误对象（只含 `code`/`message`/可选 `path`）；移除公共对象里的 `local_code`；新增 `AneNativeError.diagnostic()` 提供 `{"code", "localCode", "operation", "message"}` 供绑定日志使用。`PUBLIC_CODE_FOR_LOCAL` 与异常本地码 `INVALID_ARGUMENT` 保留。
- `packages/native-engine/ABI.md`：绑定错误映射小节按 06c 修订（公共对象只带契约字段，本地码只进异常与诊断）。
- `work/m2-5-native-binding/README.md`：06c 小节（前后读数、复跑命令）。
- `work/m2-5-native-binding/compare-binding.py`：用 `jsonschema.Draft202012Validator` 校验真实 `as_result()` 输出（超块长、错误缓冲两种拒绝）。
- `tests/python-core/test_core_native_binding.py`：27 → 28 项，覆盖非法帧数、非法缓冲、原生合法码透传、未知码回退，均跑严格 Schema；断言公共对象不含额外字段。

**复跑命令**

```powershell
python -B work/m2-5-native-binding/probe-tl-05c-06b.py
python work/m2-5-native-binding/compare-binding.py
python -m unittest discover -s tests/python-core -v
```

**修复前后（Tech Leader 探针无参运行）**

| 字段 | 修复前 | 修复后 |
| --- | --- | --- |
| `error` | 含 `local_code: "INVALID_ARGUMENT"` | 只含 `code`、`message` |
| `validWithPublicSchema` | `false` | **`true`** |
| `schemaErrors` | `Additional properties are not allowed ('local_code' was unexpected)` | `[]` |
| `renderedBlocks` | 0 | 0 |

**实际读数**

| 项目 | 结果 |
| --- | --- |
| 绑定证据套件 | 10/10（两条拒绝记录 `schemaValid: true`、`localCode: INVALID_ARGUMENT`） |
| 绑定单测 | 28/28（真实 DLL，跳过 0） |
| 失败后状态 | 缓冲逐字节不变、`renderedBlocks=0`、下一有效块与对照逐样本一致 |
| 两份工程 WAV | 无素材与含嵌入采样工程，Python 与 C++ runner 仍分别逐字节相同 |
| Python Core / 公共契约 | 301/301、11/11 |
| Node / 类型检查 / 编辑器构建 | 696/696、`tsc` 0、`vue-tsc` 0、`build:editor` 通过 |

**未覆盖项**

- 只覆盖绑定层参数错误；C ABI 越界帧数仍由原生返回码拒绝。
- 若后续要新增共享错误码（例如正式的 `INVALID_ARGUMENT`），仍需 Developer A 评审，再把映射收敛过去。

## M2.5-07 ANAE Python SDK

- **目标与范围**。正式 Python 创作入口复用 `packages/anae-core/python` 中的 Core、Workspace、工程读写、执行准备和原生绑定。SDK 提供工程查询和编辑、素材、子图、事件、事务与撤销、试听、渲染、导出、分析及执行事件。使用同一个工程和修订流接手 08，FastAPI 和 Studio 接线归 08。
- **验收**。从公开入口创建、编辑、保存、重开和生成真实 WAV，至少覆盖普通图及包含子图、公开参数、事件与嵌入采样的工程。覆盖同修订、锁、失败不提交、重试、撤销、实例隔离、查询只读和错误对象 Schema。以同一工程通过现有 Core 及 SDK 导出 WAV，检查音频、事件和修订记录。
- **交付**。明确公开 API、扩展方式、包导入和 Native DLL 装载。给出干净进程下可执行示例、离线测试、兼容影响、Developer A 评审材料和 08 的接线说明。可运行的公开接口完成独立验收后再交 08。

### 执行交接

- **目标**：在 `anae_core` 之上提供正式 Python 创作入口，复用现有 Core、Workspace、v4 工程读写、执行准备与 C++ 绑定，不另建状态或规则。SDK 必须让 Studio（08）经同一份工程状态和修订流操作。
- **允许修改**：Python 实现放 `packages/anae-core/python/anae_sdk/`；测试放 `tests/python-sdk/`；公开示例放 `examples/python-sdk/`；证据放 `work/m2-5-python-sdk/`。可对 `packages/anae-core/python/README.md` 增加 SDK 指引。JSON Schema、TypeScript 类型、SoundGraph、v4 工程格式、C ABI、错误码与 `anae_core` 语义不改；新增公共 Python API 交 Developer A 评审。FastAPI 和 Studio 接线归 08，Linux/Godot 不在本卡。
- **依赖**：03、04 的 Core/Workspace/工程能力，05e 的兼容换图原生构建，06c 的公共错误对象。05e 独立复验与相关契约评审是开始 07 的前置。
- **验收办法**：两个干净进程分别创建、编辑、保存、重开普通工程与含子图/公开参数/事件/嵌入采样的工程；真实 DLL 导出 WAV 与现有 Core 路径逐字节对照，并核对事件与修订记录；覆盖锁、修订冲突、重试、失败回滚、撤销、查询只读、实例隔离和严格公共错误 Schema；提供可运行示例、导入/DLL 装载说明、扩展入口、Developer A 材料与 08 接线说明。

#### 交付记录 · Programmer，2026-12-09

**状态**：实现、测试与双干净进程验收自测通过，已交付，待 Tech Leader 独立验收。新增公共 Python API `anae_sdk` 交 Developer A 评审；共享契约（Schema/TS/工程格式/C ABI/错误码）未改。

**文件清单**

- 新增 `packages/anae-core/python/anae_sdk/`：`sdk.py`（`Sdk`/`create_sdk`：模块目录、懒加载并复用 `NativeLibrary`、会话注册、`register_modules` 扩展）、`session.py`（`ProjectSession`：唯一工程状态、修订、查询、`apply/apply_operations`、`preflight/commit/commit_operations`、`undo`、`save`、`prepare_plan/render/preview/export/export_plan/analyze/analyze_pcm`、`events/event_stream`、`import_sample`、`samples/sample_audio`、`graph_query/diagnostics/expand`）、`events.py`（单调 `sequence` 的可恢复事件流）、`project_io.py`（默认文档、严格 v4 读取、原子保存）、`render.py`（分块渲染、进度/取消、WAV 与分配读数）、`analysis.py`（PCM/WAV 读数）、`errors.py`（公共错误边界）、`README.md`。
- 新增 `tests/python-sdk/`（8 个文件、64 项测试）：公开导入/DLL 装载、普通与子图工程创建/编辑/保存/重开/渲染、SDK 与现有 Core 路径 WAV 逐字节对照、参考容差、预听/渲染/导出/分析、事件与游标、锁/冲突/重试/回滚/撤销、查询只读、实例隔离、扩展入口、分享会话；每个错误断言都过严格公共 Schema 校验。
- 新增 `examples/python-sdk/`：可运行的普通图、子图/公开参数/事件/嵌入采样、渲染分析、事件流示例与导入/DLL 说明（4 个脚本，干净进程均退出 0）。
- 新增 `work/m2-5-python-sdk/`：`run-acceptance.py`（四阶段干净进程 + 语义检查，33 项断言）、`results.json`、`README.md`、`DEVELOPER_A_REVIEW.md`、`CARD08_WIRING.md`、`e2e/`（两份工程、WAV 与阶段报告）。
- 修改 `packages/anae-core/python/README.md` 增加 SDK 指引。

**复跑命令（迁移根目录）**

```powershell
powershell -File packages/native-engine/build.ps1
python -B -m unittest discover -s tests/python-sdk -v
python -B work/m2-5-python-sdk/run-acceptance.py
python -B -m unittest discover -s tests/python-core -v
python -B -m unittest discover -s tests/contracts -v
```

**实际读数**

| 项目 | 结果 |
| --- | --- |
| 普通工程（干净进程创建 → 另一干净进程重开） | 修订 2；12 000 帧 48 kHz 单声道；WAV `41a85ff2…` 重开后逐字节相同；分析峰值 0.5、RMS 0.3460、220.0 Hz |
| 子图 + 公开参数 + 事件 + 嵌入采样工程 | v4-pilot 打开修订 8，加 gate 与两个时间线事件、公开参数 `pulse-a.pitchHz` 550→660 后修订 10；24 000 帧 48 kHz 立体声；WAV `d93f31ad…` 重开后逐字节相同 |
| 同一工程现有 Core 路径对照 | 项目文本 → `native_plan.build_native_plan` → `render_plan` 的 WAV 与 SDK 导出**逐字节相同**（`d93f31ad…`） |
| 已验收 Web Audio 参考（v4-pilot） | 517/48 000 样本不同，最大 **1 LSB**、RMS **0.103783 LSB**，在冻结容差内（与既有原生读数一致） |
| 时间线事件真实生效 | 门打开前 RMS 0.0、0.06–0.29 s **0.10025**、关闭后 0.0 |
| 事件与修订 | 每次成功提交恰好一条单调 `sequence` 记录，重放不新增；`graph.committed`（修订 1/2 与 9/10）、`project.committed`、`render.*`、`export.completed`、`project.saved/opened` 均留证 |
| 语义检查 | 锁 `LOCKED_SCOPE`、同修订恰好一次成功另一次 `REVISION_CONFLICT`、同 ID 同内容重试返回原回执且不推进修订/不新增事件、真改值 `INVALID_GRAPH`、失败整批回滚、撤销恢复内容与音频并作废 ID、二次撤销 `NOT_FOUND`、查询只读、实例隔离、缺失 DLL 仍可编辑且渲染返回可定位 `INTERNAL`、公共错误对象均通过严格 Schema |
| 测试与示例 | `tests/python-sdk` **64/64**、`tests/python-core` **301/301**、`tests/contracts` **11/11**、验收驱动 **33/33** 断言；`examples/python-sdk` 4 个脚本干净进程均退出 0 |
| 渲染读数 | 所有渲染 `renderAllocations = 0`；`overBudget = 0`；最慢块见 `results.json` |
| 前端/契约回归 | Python Core 301/301、公共契约 11/11 保持通过（Node 696/696 与编辑器构建未改 TS，由 08/10 复跑） |

**兼容影响**

- 新增公共 Python API：`Sdk`/`ProjectSession`/`create_sdk` 与结果/事件形状。共享 JSON Schema、TypeScript 类型、SoundGraph、v4 工程格式、C ABI、九个契约错误码和 `anae_core` 行为均未改动；`anae_core/python` 只增加一段 SDK 指引。
- 事件信封是 SDK 本地结构（`sequence/type/revision/payload`）：`graph.committed` 的 payload 是 Core 事件原文，`project.committed` 携带 Workspace 回执；不新增公共 Schema/TS 类型。该选择与 03 遗留的两项差异（失败结果无操作级 JSON Pointer、`undo` 归 Core）一并列入 Developer A 材料。
- SDK 在公共边界把 Core/Workspace 的可读诊断路径（如 `format`、`operations[0]`、`layout.osc`）规范为 JSON Pointer（`/format`、`/operations/0`、`/layout/osc`），无法表示时省略，使所有 SDK 失败对象满足 `#/$defs/Error` 的 `^(/|$)` 约束；Core 自身诊断与错误码/消息不变。
- 渲染结果同时携带 `revision`（本次渲染所用快照）与 `revisionAfter`（渲染结束时的当前修订，长时间渲染中可能有编辑提交）；传 `expectedRevision` 可拒绝过期渲染。
- 工程 `definitionRevision` 是会话内修订、不写入 v4，重开后从 0 开始；`graphRevision` 持久化。08 若展示定义修订需注意此点。

**未覆盖项**

**未覆盖项**

- 08 的 FastAPI/Studio 接线、真实浏览器交互与 09 的实时/跨平台宿主不在本卡；本卡只交付接线说明。
- 非 PCM16 WAV 嵌入素材经原生计划渲染返回 `UNSUPPORTED_CAPABILITY`（`native_plan` 无解码钩子）；预览只返回 WAV 字节，不打开音频设备。
- 工作区锁为进程内锁；同一工程跨进程/多 worker 的文件锁不在本卡范围，08 需按单进程单工程部署。
- 分析读数仅客观指标（峰值/RMS/过零频率/window/sha256），不移植 TypeScript 自然时长分析；事件信封与分析的契约化留待 Developer A 决定。

**交接**

- Tech Leader 独立验收公开接口：复核干净进程两工程、Core 路径 WAV 对照、事件/修订、锁/冲突/重试/回滚/撤销/只读/隔离/错误 Schema，并确认 05e 前置已通过。
- Developer A 评审 `work/m2-5-python-sdk/DEVELOPER_A_REVIEW.md` 的 D1–D12：已通过（`docs/development/m2-5-07-contract-review.md`）。08 按 `CARD08_WIRING.md` 接线，接线前补齐 F3/F7 口径（查询非 `Result`、渲染值需投影、事件游标不持久、生产模块目录来源、preflight/plan 端点自测）。

### M2.5-07a 同会话并发的修订与事件

- **范围**。Python SDK、其专项测试和 08 接线说明。优先复用现有 Workspace 原子快照、修订与回执。共享 Schema、工程格式、C ABI 和创作事务行为继续沿用。
- **复现**。运行 `work/m2-5-python-sdk/probe-tl-07-concurrency.py`，覆盖并发渲染标错修订、保存回执与文件修订错配、事件列表与游标之间漏事件、同一 command ID 并发重放发布两条事件。
- **验收**。使 `expected_revision` 的检查、计划输入与报告修订取自同一快照。保存回执与事件标记实际落盘修订。`events` 的列表与可续读游标来自同一读取。提交与事件在同一提交边界去重并保持顺序，覆盖图编辑、文档事务、撤销和失败。持久化、DSP、长渲染和用户回调使用快照，保留同会话读写与取消能力。
- **回归**。为原探针补可重复的并发回归，使用新构建真实 DLL 重跑全部 SDK 测试、两工程干净进程验收与项目回归。DLL 装载测试核对实际装载文件和本轮构建指纹，声音参考仍冻结。07a 技术复验与需要的 API 审查完成后接 08。 [复验记录](../../m2-5-05e-07-review.md#07a-返修依据)

### 执行交接

- **目标**：让同一个 `ProjectSession` 上的并发调用共享一个权威状态/回执边界：渲染的 `expected_revision` 检查、计划输入与报告修订取自同一快照；保存回执与事件标记实际落盘修订；`events` 的列表与游标一次读取；提交与事件在提交边界去重并保持顺序，覆盖图编辑、文档事务、撤销和失败。DSP、磁盘 I/O 与用户回调不得持有工程锁，长渲染期间仍可编辑；`expected_revision` 继续只约束 `graphRevision`。
- **允许修改**：`packages/anae-core/python/anae_sdk/`、`tests/python-sdk/`、`work/m2-5-python-sdk/`、`work/m2-5-python-sdk/CARD08_WIRING.md`。不改共享 Schema、工程格式、C ABI、错误码与 Core 创作事务语义。新增/修改公共 API 交 Developer A 评审。
- **依赖**：07 已验收的 SDK；05e 已验收原生构建。08 在 07a 技术复验与相关契约确认后开始。
- **验收办法**：原 TL 并发探针的四个反例不再出现；新增可重复并发回归；新 DLL 上 SDK 专项、四进程验收、Python Core、公共契约、Node、类型与构建回归通过；DLL 指纹测试核对实际装载文件与本轮 `build.json`。

#### 交付记录 · Programmer，2026-12-09

**状态**：四个并发反例、P0（`import_sample` 缺 `Path` 导入）与两个 P1（提交事件被后续提交覆盖、文档提交/撤销越过未发布水位导致的丢失与乱序）均已修复；**Tech Leader 技术复验通过，Developer A 相关契约确认通过**；公开 API 形状与共享契约未变，08 已解锁。

> 复验：`docs/development/m2-5-07a-review.md`（84/84、并发模块 13×5、验收 37/37、对抗探针全过）；契约：`docs/development/m2-5-07a-contract-review.md`（确认通过；R1 的“预留前”窄窗为 SDK 本地、非持久事件日志的非阻断残项，08 以单 worker + 同会话串行化规避）。最终源码哈希：`session.py d49cd0be…`、`events.py e31a94ad…`、`test_sdk_concurrency.py 3811d29a…`、`run-acceptance.py e5cfdf48…`；`results.json` 含易变 pid/耗时（37/37），冻结前备份在 `work/m2-5-python-sdk/logs/tl-07a-review-pre-rerun/`。

**改动文件**（相对 07 交付）

- `packages/anae-core/python/anae_sdk/session.py`：新增 `_capture_state()`（单次 `workspace.snapshot()` 返回文档+复合修订）；`_render`/`save`/`prepare_plan` 改用该快照，渲染的 expected-revision 检查、计划输入和报告修订同源，`revisionAfter` 仍是当前修订；`save` 回执与 `project.saved` 用实际写入的修订；`events()` 的列表和游标来自一次 `since` 读取（空页保持请求游标）；`apply`/`commit`/`undo`/样例导入在同一发布边界内去重并排序 `graph.committed`/`project.committed`/`graph.undone` 事件（`_publish_lock` + 提交对象去重）；快照后即释放工程锁，DSP/磁盘/进度回调不再持锁。
- `packages/anae-core/python/anae_sdk/events.py`、`README.md`：补充页面游标与 07a 快照/保存/事件语义；`CARD08_WIRING.md` 增加 08 专用口径。
- `tests/python-sdk/support.py`：新增 `build_artifact()`/`library_fingerprint()`，DLL 测试改为核对实际装载路径、文件字节与当前 `build/build.json` 指纹（移除固定哈希 `7e7f90d7…`）；`test_sdk_import.py` 相应改写；新增 `test_sdk_concurrency.py`（9 项并发回归）。
- `work/m2-5-python-sdk/`：新增 `probe-07a-regression.py` 与 `logs/probe-07a-before.json`、`logs/probe-07a-regression.json`、`logs/probe-07a-after-original.log`；`run-acceptance.py` 增加 07a 探针、原生指纹与 `importSample` 断言（37 项）；`DEVELOPER_A_07A.md`、`README.md` 记录读数。

**复跑命令（迁移根目录）**

```powershell
python -B -m unittest discover -s tests/python-sdk -v
python -B work/m2-5-python-sdk/probe-07a-regression.py
python -B work/m2-5-python-sdk/run-acceptance.py
python -B -m unittest discover -s tests/python-core -v
python -B -m unittest discover -s tests/contracts -v
npm.cmd test
npm.cmd run build:editor
```

**实际读数**

| 反例 | 修复前（TL 探针原样） | 修复后 |
| --- | --- | --- |
| 渲染与编辑重叠 | 报告修订 1、计划修订 2、WAV 与修订 2 相同 | 报告/计划/快照均为修订 1，WAV 等于修订 1 连续渲染；`revisionAfter` 2，编辑在渲染暂停期间提交 |
| 保存与编辑重叠 | 文件修订 1，回执/事件修订 2 | 文件、回执、`project.saved` 均为修订 1；会话推进到 2 |
| 事件列表与游标 | 空页返回游标 3，续读漏事件 3 | 空页保持游标 2，下一页为 `[3]` |
| 同 command ID 并发重放 | 两个成功、一个修订推进、两条 `graph.committed` | 两个成功、一个修订推进、一条事件 |

| 回归 | 读数 |
| --- | --- |
| SDK 专项 | **84/84**（新增 13 项并发/顺序/重放回归；原 71 项保持；评审发现的 `import_sample` 缺 `Path` 导入 P0 已修复并由套件与验收 `importSample` 断言覆盖） |
| 并发探针 | `probe-07a-regression.py` 四项全过，DLL 实际路径/`sha256` 与 `build.json` 一致 |
| 四进程验收 | **37/37** 断言（含 `07a/concurrency-regression`、`native/library-fingerprint-matches-build` 与 `semantics/importSample`）；普通 WAV `41a85ff2…`、组合/Core `d93f31ad…` 不变 |
| Python Core / 公共契约 | 301/301、11/11 |
| Node / 类型与构建 | 696/696、`vue-tsc` 0 错误、`build:editor` 通过 |
| 冻结声音参考 | v4-pilot 对 Web Audio 参考 517/48 000、max 1 LSB、RMS 0.103783（容差内）；WAV 指纹不变 |

**未覆盖项**：原 TL 探针的渲染用例只在旧 `read_document` 边界加屏障，07a 后渲染改为单次 `workspace.snapshot()`，该边界不再存在；原探针渲染用例在修复后不再可运行（日志已留），四个反例由新回归探针与 13 项测试覆盖。跨进程共享同一工程仍不在本卡（08 单进程部署）。

### M2.5-07b 图提交与事件发布

- **范围**。Python SDK 同会话提交边界、事件专项和本地复跑。复用作权威的 Workspace，保持公共 API、修订、回执和事件对象。
- **复现**。在 Workspace 返回成功之后、SDK 预留事件之前并发撤销或提交文档。两次调用都成功，日志缺少图修订 2 的 `graph.committed`。跑 `work/m2-5-fastapi/probe-tl-07a-08.py`。
- **验收**。在直接调用 SDK 的同一会话中保持图命令、文档提交、撤销和事件发布的顺序及恰好一次。覆盖重复、失败、修订冲突、事件续读、既有 07a 全部并发反例。长 DSP、文件 I/O 与用户回调保留快照模式。07b 自测通过后接 08a。 [独立复验](../../m2-5-07a-08-review.md#07b-返修依据)

### 执行交接

- **目标**：让同一 `ProjectSession` 的图命令提交、回执和 `graph.committed` 事件发布落在同一提交边界：Core 已提交的修订在撤销/文档提交之前按修订序发布；直接调用 Python SDK 也保证成功提交恰好一条、重放和失败不多发；事件续读连续。长渲染、文件 I/O 和用户回调继续使用快照。
- **允许修改**：`packages/anae-core/python/anae_sdk/`、`tests/python-sdk/`、`work/m2-5-fastapi/`（证据/探针日志）、本卡和 `docs/PROGRESS.md`、`docs/STATUS.md`。不改共享 Schema、工程格式、C ABI、错误码与 Core 已评审的创作事务语义；公共 API 形状不变（若意外需要变更交 Developer A）。
- **依赖**：07a 已复验的 SDK 与 07a 并发回归；`probe-tl-07a-08.py` 的 SDK 部分可复现。08a 在本卡自测通过后开始。
- **验收办法**：探针 SDK 部分修复后事件为图命令修订的 `graph.committed` + 撤销/文档提交事件，顺序与恰好一次；新增可重复并发回归（图命令+撤销、图命令+文档提交、重放、失败/冲突、事件续读）；重跑 07a 并发回归、完整 SDK 专项、四进程验收及项目测试；前后事件序列、命令和文件清单留证。

#### 交付记录 · Programmer，2026-12-09

**状态**：**Tech Leader 技术复验通过，Developer A 相关契约评审通过**（[07b+08a 复验](../m2-5-07b-08a-review.md) · [07b 契约](../m2-5-07b-contract-review.md)；R-1 三线程残余已修复并补回归，R-2 极端覆盖等待为已记录非阻断残余）。探针 SDK 部分修复前丢失图修订事件、修复后按修订序各一条；公共 API 形状、共享 Schema/事件信封/错误码与修订语义未变，属 07a 契约评审 R1「预留前」窗口的缺陷修复。未提交、未推送。

**改动文件**

- `packages/anae-core/python/anae_sdk/session.py`：图命令在调用 Workspace 前按
  `expectedRevision + 1` 预留提交事件；Workspace 成功后就地补齐并按修订序刷新；撤销/文档
  提交进入同一提交边界前，先等待并发布已预留修订的权威 Core 回执（`last_commit()` 的
  commandId/revision 匹配）再推进自身事件与水位；失败释放预留且不发布，重放命中已发布
  修订不再发布；删除 07a 重复的 `_flush_graph_commits_locked` 死定义与 O(n) 事件扫描。
- `packages/anae-core/python/anae_sdk/events.py`、`README.md`、`work/m2-5-python-sdk/CARD08_WIRING.md`：记录 07b 提交边界与 R1 关闭。
- `tests/python-sdk/test_sdk_commit_boundary.py`（新增 5 项回归）。
- `work/m2-5-fastapi/README-07b.md`、`logs/probe-07b-{before,after}.json`。

**复跑命令**：见 [07b 证据](../../../../work/m2-5-fastapi/README-07b.md)；关键命令为
`python -B -m unittest discover -s tests/python-sdk`、
`python -B -m unittest discover -s tests/python-sdk -p 'test_sdk_concurrency.py'`、
`python -B work/m2-5-python-sdk/run-acceptance.py`、四个 Python 测试目录、`npm.cmd test`、
`npm.cmd run build:editor`。

**实际读数**

| 重叠（探针） | 修复前 | 修复后 |
| --- | --- | --- |
| 图命令 + 撤销 | 只有 `graph.undone`（3），缺 `graph.committed`（2） | `graph.committed`（2）→ `graph.undone`（3） |
| 图命令 + 文档提交 | 只有 `project.committed`（2），缺 `graph.committed`（2） | `graph.committed`（2）→ `project.committed`（2） |

| 回归 | 读数 |
| --- | --- |
| SDK 专项 | **89/89**（原 84 + 5 项提交边界回归，含三线程“失败预留保留胜者事件”回归） |
| 07a 并发回归 | 13/13，连跑 3 次全过 |
| 四进程验收 | **37/37**；WAV `41a85ff2…`/`d93f31ad…` 不变 |
| Python Core / 公共契约 / API | 301/301、11/11、44/44 |
| Node / 类型与构建 | 712/712、`vue-tsc` 0 错误、`build:editor` 通过 |
| SDK 示例 | 4 个脚本均退出 0 |

**未覆盖项**：长 DSP/文件 I/O/用户回调不在提交边界内，继续使用快照（按 07a 评审）；
跨进程/多 worker 事件发布不在本卡。

### M2.5-07c 并发提交的权威回执

- **范围**。Python SDK 同会话的图命令、文档提交、撤销及事件发布边界，和对应测试、本地复跑。复用 Workspace，继续按现有公共对象与修订语义。
- **复现**。`work/m2-5-fastapi/probe-tl-07b-overwritten-receipt.py` 固定失败预留、两个成功提交及撤销的调度。真实 SDK 目前只发布撤销修订 4，漏掉成功提交修订 2、3。
- **验收**。每个成功命令的权威回执和事件在同一边界保留，按修订顺序发布。失败与重放不重复发布，等待或后续调用不应越过未发布的成功修订。覆盖原 07a、07b 反例和本卡交错，保持渲染、磁盘 I/O、用户回调整体使用快照。自测完成后接 08b。 [独立复验](../../m2-5-07b-08a-followup-review.md#07c-返修依据)

### 执行交接

- **目标**：每次成功的图命令都在其提交边界内保留当次 Workspace 权威回执（按修订），SDK 事件发布按修订序使用该回执；后续撤销/文档提交/新命令不能越过尚未发布的成功修订。失败和重放不多发；直接 Python SDK 与 HTTP（经 SDK）规则一致；公共事件信封与修订语义不变。
- **允许修改**：`packages/anae-core/python/anae_core/workspace.py`（仅新增按修订读取权威回执的内部方法与会话内回执表）、`packages/anae-core/python/anae_sdk/`、`tests/python-sdk/`、`work/m2-5-fastapi/`（证据/日志）、本卡和 `docs/PROGRESS.md`、`docs/STATUS.md`。共享 Schema、SoundGraph/v4 格式、C ABI、错误码与公共 Python SDK 方法形状不变；若意外需要公共 API 变更交 Developer A。
- **依赖**：07b 已复验的提交边界；`probe-tl-07b-overwritten-receipt.py` 可复现。08b 在本卡自测通过后开始。
- **验收办法**：探针修复后事件为 `graph.committed(2) → graph.committed(3) → graph.undone(4)`，两个成功提交都有回执；新增并发回归覆盖该交错与 07a/07b 全部反例；重跑 SDK 专项、四进程验收、Core、公共契约、API 和 Node 回归；前后事件序列、命令与文件清单留证。

#### 交付记录 · Programmer，2026-12-09

**状态**：**Tech Leader 技术复验通过，相关契约确认通过**（[07c+08b 复验](../m2-5-07c-08b-review.md) · [契约确认](../m2-5-07c-08b-contract-review.md)；独立对抗探针 27/27、20/20 轮交错零丢失/重复/乱序）。探针修复前只发布 `graph.undone(4)`，修复后为 `graph.committed(2) → graph.committed(3) → graph.undone(4)`，两次成功提交各保留权威回执；公共事件信封与修订语义未变。未提交、未推送。

**改动文件**

- `packages/anae-core/python/anae_core/workspace.py`：会话内按图修订保存 Core 权威回执（`_graph_commits`），新增内部方法 `graph_commit(revision)`；不再只依赖会被覆盖的 `last_commit()`。
- `packages/anae-core/python/anae_sdk/session.py`：事件发布优先按修订读取 Workspace 回执；撤销/文档提交先按修订序发布所有已接受未发布回执，再推进自身事件和水位；失败释放保留胜者回执、重放不重复；长渲染/磁盘 I/O/用户回调仍用快照。
- `tests/python-sdk/test_sdk_commit_boundary.py`：新增 07c 交错回归（原 07b 5 项保持）。
- `work/m2-5-fastapi/README-07c.md`、`logs/probe-07c-{before,after}.json`。

**实际读数**：SDK **90/90**、提交边界 6/6、07a 并发 13/13×2、07b 探针仍为 `graph.committed(2)→graph.undone(3)` 与 `graph.committed(2)→project.committed(2)`；四进程验收 **37/37**（WAV `41a85ff2…`/`d93f31ad…` 不变）、Python Core 301/301、公共契约 11/11、API 51/51、Node 712/712、`build:editor` 通过。

**未覆盖项**：回执表为会话内内存，跨进程/多 worker 不在本卡。


## M2.5-08 FastAPI 与前端接口迁移

- **目标与范围**。用现有 Vue Studio 普通画布操作服务端同一个 `Sdk`/`ProjectSession`，提供必要的 FastAPI 路由和轻量 TypeScript client。保留现有画布样式，用可点击界面演示功能，产品 UI 改版归 M5。
- **验收**。同一会话通过 Python SDK 与浏览器观察一致的图、修订和事件。实际点击新建、编辑、保存、重开、试听、停止、导出。至少覆盖普通图和含子图、公开参数、事件及嵌入采样的工程。实际验证冲突需刷新、失败保留工程、重试去重、事件游标与 WAV 对照。运行正常 API、真实 Chrome 与构建回归。
- **接线**。使用真实生产模块目录，原生库健康检查提供可定位诊断。WAV 走音频响应，查询和事件使用可序列化的元数据。按已评审规则处理游标、修订、错误、用户点击播放及低音量。相关 HTTP 公共契约单独评审。 [08 接线说明](../../../../work/m2-5-python-sdk/CARD08_WIRING.md)

### 执行交接

- **目标**：让现有 Vue Studio 的普通画布经轻量 TypeScript client 操作 FastAPI；API 调用正式 Python SDK，每个敞开工程使用同一个 `ProjectSession`。节点定义从生产模块目录装载（不是测试夹具），启动时核对 Native DLL；WAV 走音频响应，修订/事件/错误走可序列化 JSON。保留现有画布样式与可点击简版界面（产品改版归 M5）。
- **允许修改**：`services/anae-api/`（Python FastAPI 服务）、`packages/anae-api-client/src/`（轻量 TS client）、`apps/anae-editor/migration.html` 与 `apps/anae-editor/src/migration/`（复用现有样式/回退演示页）、`vite.anae-editor.config.ts`、`packages/anae-core/python/anae_sdk/module_catalog.py` 与 `module-catalog.json`、`scripts/export-module-catalog.mts`、`tests/anae-api/`、`tests/anae-editor/migration-client.test.ts`、`work/m2-5-fastapi/`、`docs/contracts/anae-http-api.md`。共享 Schema、SoundGraph/v4 工程格式、Core 规则与 C ABI 不改；新增 HTTP 公共契约按 `docs/contracts/anae-http-api.md` 单独评审。
- **依赖**：07a 技术复验与契约确认通过。原生库使用 05e 已验收构建；冻结声音参考不动。
- **验收办法**：真实 Chrome 在普通画布完成新建、编辑、保存、重开、试听、停止、导出；覆盖普通图与含子图/公开参数/事件/嵌入采样的工程；浏览器与 Python SDK 看到同一图/修订/事件，页面导出 WAV 与同一修订的 SDK 渲染一致；冲突后刷新、失败保留工程、重试去重、并发编辑渲染修订与事件续读；API 回归、启动命令与构建回归。

#### 交付记录 · Programmer，2026-12-09

**状态**：**Tech Leader 技术复验通过**（[08 复验](../m2-5-08-review.md)，独立 HTTP 探针 79/79、真实 Chrome 24/24×3、API 44/44×2，无阻断项）；07a 技术复验与 Developer A 相关契约确认通过（[07a 复验](../m2-5-07a-review.md) / [07a 契约](../m2-5-07a-contract-review.md)），08 HTTP 公共契约评审通过（[HTTP 契约评审](../m2-5-08-http-contract-review.md)）。未改共享 Schema、TypeScript 类型、SoundGraph/v4 工程格式、C ABI 或 Core 规则；未提交、未推送。

**改动文件**

- `services/anae-api/`（新增）：`app.py` FastAPI 服务（单进程单 `Sdk`、每个敞开工程一个 `ProjectSession`、生产模块目录、启动/`healthz` 原生 DLL 指纹、WAV 响应、JSON 投影、修订头、九个契约错误码的状态映射、每会话变更串行化、命令/编辑重放缓存、loopback CORS、路径边界）；`README.md`、`requirements.txt`。
- `packages/anae-api-client/src/index.ts`（新增）：无依赖、类型化轻量 TS client（health/modules/projects/graph/events/commands/edits/undo/save/render WAV 与 metadata/preview/analyze/close、`AneApiError`、修订头解析）。
- `apps/anae-editor/migration.html`、`apps/anae-editor/src/migration/{main.ts,MigrationApp.vue}`（新增）：复用 Studio 画布样式与可点击简版 UI，经 TS client 接 FastAPI；`vite.anae-editor.config.ts` 增加 `migration` 入口。
- `packages/anae-core/python/anae_sdk/module_catalog.py`、`anae_sdk/module-catalog.json`（新增公共 Python 入口）：生产模块目录（28 个 id@version）；`scripts/export-module-catalog.mts` 从 TS 注册表导出并可 `--check`。
- `tests/anae-api/`（新增 44 项）、`tests/anae-editor/migration-client.test.ts`（16 项）。
- `docs/contracts/anae-http-api.md`（新增候选 HTTP 契约）、`work/m2-5-fastapi/`（复现脚本、浏览器证据、Developer A 材料）。

**复跑命令（迁移根目录）**

```powershell
# FastAPI 服务（可选 UI 静态挂载）
$env:PYTHONPATH=".migration-local/python;packages/anae-core/python"
$env:ANAE_SESSIONS_DIR="work/m2-5-fastapi/sessions"
$env:ANAE_API_UI_DIR="apps/anae-editor/dist"
python -B -m uvicorn app:create_app --factory --app-dir services/anae-api --host 127.0.0.1 --port 5199
# 浏览器证据（自起服务 + 真实 headless Chrome）
node work/m2-5-fastapi/run-browser-evidence.mjs
# API / 客户端 / 目录 / 项目回归
python -B -m unittest discover -s tests/anae-api -v
node --test tests/anae-editor/migration-client.test.ts
node scripts/export-module-catalog.mts --check
npm.cmd test
npm.cmd run build:editor
```

**实际读数**

| 验收项 | 读数 |
| --- | --- |
| 真实 Chrome 全流程 | **24/24** 检查通过（3 次连跑 3.1/3.1/3.2 s）；普通图新建→编辑→保存→重开、试听→停止、导出；组合工程（修订 10、7 节点/6 连线、子图 `energy-pulse` 公开参数 `pitchHz/intensity`、时间线事件、嵌入 `quiet-tone.wav`）打开、试听、停止、导出 |
| 浏览器与 SDK 同状态 | 重开工程修订 2、节点数 2、事件 `project.opened`/序号 1 与 `anae_sdk.open_project` 完全一致；组合工程修订 10 一致 |
| 页面 WAV 与同修订 SDK 渲染 | 普通工程导出 sha `cbd6667e…` = `render-sdk.py <saved project> 0.25 1` = HTTP render/metadata；组合工程 `d93f31ad…` = SDK/HTTP 同修订渲染（逐字节一致） |
| 冲突刷新 | 外部推进到修订 11 后页面编辑 → 409 `REVISION_CONFLICT`，页面显示刷新提示、恰 1 次 POST（不自动重试）、刷新到修订 11 |
| 失败保留工程 / 重试去重 | 失败命令后修订/图/事件/画布不变；同 `commandId`+payload（无显式 expectedRevision）重试 `replayed:true`、只推进一次修订且一条 `graph.committed`；改 payload 422 |
| 并发编辑渲染 / 事件续读 | 2 s 渲染报告快照修订 11、`revisionAfter` 12、`X-ANAE-Graph-Revision: 11`，编辑在中途提交成功；事件续读 `[14,15]` 连续，空尾保持游标 |
| API / client / 项目回归 | API **44/44**、TS client **16/16**、Node **712/712**、SDK **84/84**、Python Core **301/301**、公共契约 **11/11**、验收 **37/37**、目录导出 28/matches、`build:editor` 通过 |
| DLL / 目录 | 实际装载 `work/m2-5-native-engine/build/anae-native.dll` sha256 `7e7f90d7…` = `build.json` 指纹；生产目录 28 个版本 sha `509036a2…` |

**评审**

- `docs/development/m2-5-08-http-contract-review.md`：首轮列出 F1–F6 阻断；修复后短复核**通过**（44/44 API、F1–F6 探针关闭，残余 R1–R5 文档/输入边界等非阻断项已修正）。
- `docs/development/m2-5-08-review.md`：Tech Leader 独立复验**通过**；独立 HTTP 探针 79/79、真实 Chrome 24/24×3，API 44/44×2，48 项共享契约哈希与 07/07a 基线一致，无阻断项（F1–F8 为非阻断文档/边界项）。
- 浏览器证据与截图：`work/m2-5-fastapi/README.md`、`results.json`（24 检查）、`screenshots/{plain-canvas,combined-canvas,conflict-refresh}.png`、`logs/`。

**未覆盖项 / 边界**：Linux 原生与 Godot 归 M5/M6；SSE/长渲染流式/鉴权/多 worker/跨进程文件锁为后续跟进；页面试听由用户点击触发且音量 0.2，服务不开音频设备；产品 UI 改版归 M5。

### M2.5-08a 工程会话唯一性与普通 Studio 入口

- **范围**。FastAPI、轻量 API client、现有 Studio 普通入口、浏览器与 API 回归。保留现有工程格式，旧 Web Audio 入口供迁移对照。
- **复现**。同一文件以 `one.soundgraph.json` 与 `./one.soundgraph.json` 同时打开，产生两个会话。新会话保存修订 3 后，旧会话保存修订 2 也返回成功，文件回退。正常首页仍加载原 Studio bundle，08 的 Chrome 成果只覆盖迁移页。
- **验收**。用规范路径、工程所有权和一致的注册与保存规则保证一个文件仅有一个权威打开会话，或明确拒绝第二次打开。复验两个客户端、并发打开、旧会话保存、另存同目标冲突、关闭后重开和不同文件隔离。修改 HTTP 重复打开口径时更新契约并交 Developer A。
- 从普通 Studio 首页跑真实 Chrome，用 Python SDK 同一会话完成创建、编辑、保存、重开、试听、停止及导出。覆盖普通与含子图/时间线/嵌入采样工程、冲突、事件恢复和 WAV 对照。使用现有简版 UI，产品翻新归 M5。完成 07b 与 08a 的技术复验和相关契约评审后接 09。 [独立复验](../../m2-5-07a-08-review.md#08a-返修依据)

#### 执行交接

- **目标**：同一服务进程内，同一工程文件只允许一个权威打开会话；路径别名、并发打开、旧会话保存和另存目标冲突都不能产生两个权威或回退文件；保存/另存检查目标归属，关闭后释放。普通 Studio 首页 `/` 直接使用 FastAPI 和 Python SDK；旧 Web Audio 入口保留为明确命名的迁移对照；沿用现有简版 UI。
- **允许修改**：`services/anae-api/`、`packages/anae-api-client/src/`、`apps/anae-editor/{index,migration,web-audio}.html` 与 `src/migration/`、`vite.anae-editor.config.ts`、`tests/anae-api/`、`work/m2-5-fastapi/`、`docs/contracts/anae-http-api.md`；必要的 HTTP 行为变更更新契约并交 Developer A。共享 Schema、SoundGraph/v4 格式、Core 规则与 C ABI 不改。
- **依赖**：07b 自测通过；08 已复验的 FastAPI/Studio 接线。Linux/Godot 不在本卡。
- **验收办法**：探针 HTTP 部分修复后同一文件返回同一会话、第二客户端看到并保存修订 3、文件不回退；路径别名/并发打开/两个客户端/旧会话保存/另存冲突/关闭后重开/不同工程隔离可重复；`/` 用真实 Chrome 完成新建、编辑、保存、重开、试听、停止、导出，覆盖普通与组合工程，页面 WAV 与同修订 SDK 渲染一致、事件一致；API/契约/构建/Chrome 回归通过。

#### 交付记录 · Programmer，2026-12-09

**状态**：**Tech Leader 技术复验通过，HTTP 公共契约评审通过**（[07b+08a 复验](../m2-5-07b-08a-review.md) · [08a HTTP 契约](../m2-5-08a-http-contract-review.md)）。路径身份/所有权与普通首页入口已修复；探针 HTTP 部分的两个会话、文件回退问题消失，正常首页与迁移页均加载 Python 应用；旧 Web Audio 入口命名保留。未改共享 Schema/SoundGraph/v4/C ABI/Core 规则；未提交、未推送。

**改动文件**

- `services/anae-api/app.py`：规范路径身份（`realpath` + `normcase`）、每路径锁、`path_owners`；`open` 按规范文件幂等复用（`reused:true`）且并发别名只产生一个会话；`save`/另存检查目标归属，其他会话占用返回 423 `LOCKED_SCOPE`；成功保存登记目标、另存转移所有权并释放旧路径；`close` 释放所有权；`/migration.html` 作为首页 Python 应用的 08 证据别名。
- `apps/anae-editor/index.html`：正常首页改载 `/src/migration/migration.ts`（FastAPI/Python）；旧 Studio 入口迁到 `apps/anae-editor/web-audio.html`（标题/横幅注明“旧 Web Audio 编辑器 · 迁移对照入口，非生产”）；`migration.html` 保留为同一应用别名；`vite.anae-editor.config.ts` 输入两条入口。
- `packages/anae-api-client/src/index.ts`：`OpenedProject.reused?: boolean`。
- `tests/anae-api/test_project_identity.py`（新增 7 项）：别名复用、并发打开唯一性、两客户端保存、保存目标被占、关闭后重开、不同文件隔离、另存转移所有权。
- `docs/contracts/anae-http-api.md`、`services/anae-api/README.md`、`work/m2-5-fastapi/{README-08a.md,results-08a.json,screenshots-08a/,logs/probe-08a-*.json}`。

**复跑命令**：见 [08a 证据](../../../../work/m2-5-fastapi/README-08a.md)；关键命令为 `python -B -m unittest discover -s tests/anae-api`、`npm.cmd run build:editor`、`node work/m2-5-fastapi/run-browser-evidence.mjs`（迁移页）与 `$env:ANAE_BROWSER_PAGE='/'` + `$env:ANAE_BROWSER_SUFFIX='-08a'`（普通首页）。

**实际读数**

| 探针 HTTP 部分 | 修复前 | 修复后 |
| --- | --- | --- |
| 两次打开的会话 | `session-1`, `session-2` | `session-1`, `session-1`（`reused:true`） |
| 第二客户端修订 | 2 | 3 |
| 第二次保存后文件修订/增益 | 2 / 0.50（回退） | 3 / 0.91 |
| `/` 正常首页 Python bundle | false | true |
| `/` 与 `/migration.html` 内容 | 不一致 | 一致 |

| 回归 | 读数 |
| --- | --- |
| API（含 7 项路径身份回归） | **51/51** |
| 真实 Chrome 普通首页 `/` | **24/24**（普通与组合工程；页面导出 sha `cbd6667e…`/`d93f31ad…` = 同修订 SDK 渲染；试听/停止/重开/事件/冲突/重试/并发渲染均通过） |
| 真实 Chrome 迁移页 `/migration.html` | 24/24 |
| TS client / Node / 构建 | 16/16、712/712、`build:editor` 通过 |
| SDK / Core / 契约 / 07a 验收 | 89/89、301/301、11/11、37/37 |
| 旧入口 | `/web-audio.html` 200，加载旧 Web Audio bundle 并带明确对照标注 |

**未覆盖项**：所有权为进程内、单 worker；其他进程直接改文件仍需重新打开；旧 Web Audio 入口只作对照，产品 UI 翻新归 M5；Linux/Godot 不在本卡。

### M2.5-08b 停止待返回的试听

- **范围**。Studio 现有普通首页、试听客户端接线、真实浏览器回归。复用既有 API 和简版 UI。
- **复现**。运行 `install-tl-08a-preview-probe.mjs` 后从 `/` 执行生成的 Chrome 驱动。按停止后才释放 WAV 响应，页面仍调用一次 `play()` 并播完 0.5 秒。
- **验收**。停止、切换工程和离开页面使当前试听失效。旧响应不能播放、留下音源或改写状态。随后主动点击可重新试听。覆盖停止前在途、播放中停止、连续点击、请求失败和切换工程。保留用户手势、低音量、WAV/修订与普通首页的现有回归。更新本地说明。验收完成后接 09。 [独立复验](../../m2-5-07b-08a-followup-review.md#08b-返修依据)

### 执行交接

- **目标**：普通 Studio 首页（`/`）的试听请求在停止、切换工程和离开页面后失效；迟到的 WAV 响应不能挂音源、调用 `play()` 或改写停止状态；停止后再次点击可正常试听。保留用户手势、默认低音量（0.2）、音频资源释放和既有导出。
- **允许修改**：`apps/anae-editor/src/migration/`、`work/m2-5-fastapi/`（证据/探针）、本卡和 `docs/PROGRESS.md`、`docs/STATUS.md`。不新增 HTTP 接口或改变既有响应/事件/修订语义；复用现有 API 和控件；产品 UI 翻新归 M5。
- **依赖**：07c 自测通过；08a 已复验的普通首页与试听接线。
- **验收办法**：Tech Leader 的预览延迟探针从 24/25 变为 25/25；新增反例覆盖停止后重试、切换工程和请求失败，停止后 `play()` 为 0、播放器无音源、状态保持；原 24 项、同修订 WAV 对照、API/Node/类型/构建回归通过。

#### 交付记录 · Programmer，2026-12-09

**状态**：**Tech Leader 技术复验通过**（[07c+08b 复验](../m2-5-07c-08b-review.md) · [契约确认](../m2-5-07c-08b-contract-review.md)；独立浏览器探针 29/29、官方探针 25/25）。停止在途、播放中停止、停止后重试、切换工程和请求失败均验证；迟到响应不再播放/挂音源/改写状态。未新增 HTTP 契约或改变公共对象；未提交、未推送。

**改动文件**

- `apps/anae-editor/src/migration/MigrationApp.vue`：新增 `previewGeneration`；`stopPreview()` 递增并清空播放器/URL/状态；`renderAndPlayPreview()` 在请求、URL、`play()` 前后校验代号，迟到响应直接返回；停止/切换工程/页面卸载使旧请求失效；停止后不再被通用 `busy` 阻塞。
- `work/m2-5-fastapi/install-08b-preview-checks.mjs`（扩展反例生成器）与 `README-08b.md`。
- `work/m2-5-fastapi/results-08b-{before,after,cancel,home24,migration24}.json`、截图与日志。

**实际读数**：Tech Leader 探针 **24/25 → 25/25**（停止后 `play()` 1→0、释放后无音源、状态保持“已停止预览”）；扩展反例 **27/27**（停止后重试、切换工程丢弃旧响应、请求失败不播放）；普通首页 24/24、迁移页 24/24；页面 WAV `cbd6667e…`/`d93f31ad…` 与同修订 SDK/HTTP 一致；API 51/51、TS client 16/16、Node 712/712、类型与构建通过。

**未覆盖项**：未做人工听感判断；离开页面由组件卸载路径保证；产品 UI 翻新归 M5，Linux/Godot 不在本卡。


## M2.5-09 Runtime 提前验证

### 执行交接

- **目标**：在 27 个模块批量迁移前，用 02 的 miniaudio 框架和共享最小计划验证 Chrome AudioWorklet。正式阶段在 05、06 后用同一版本化运行资产验收 Windows 原生与 Chrome AudioWorklet。
- **允许修改**：`work/m2-5-runtime/feasibility/`、本卡和 `docs/PROGRESS.md`。复用 [M2.5-02 源码和复跑命令](../../../../work/m2-5-dsp-selection/README.md) 及已固定的候选。试验用适配放在可行性工作目录。
- **最小试件**：同一份已准备的执行计划输入宿主缓冲，沿用时序事件、两路共享调制和独立实例。先保存同一参考 PCM 和已知事件帧，再分别接宿主。试验记录计划版本、依赖、工具链和验证命令。
- **宿主证据**：Chrome 在实际 AudioWorklet 内执行 WebAssembly 并逐样本比较输出。正式阶段记录 Windows 原生和 Chrome 的写入、取样、播放和释放。Linux 原生因没有环境暂停，Godot 的开发与验收归 M6-02。 [Godot 任务卡](m6-ecosystem-runtime.md#m6-02--godot-运行时样例)
- **实时证据**：记录采样率、块长、图复杂度、运行环境、最慢块和超预算次数。覆盖状态兼容节点的连续性、换图首块事件、独立实例与回收时机。音频回调从准备完的图和缓冲取数据，控制线程承担构建和回收。核对实际链接范围及许可证。
- **交付**：独立复跑材料、逐宿主结果、关键用例的 PCM 或可复算读数。批量迁移前的 Chrome 可行性已复验通过，正式产线性能与完整声音行为随 05、09、10 验收。 [独立复验](../../m2-5-03-review.md#chrome-audioworklet)

### 交付记录 · Programmer，2026-12-08

下方 Linux 与 Godot 项目为调整范围前的历史记录。

**文件清单（相对 `work/m2-5-runtime/feasibility/`）**

- 总表与复跑说明：`README.md`、`results.json`、`.gitignore`。
- Chrome：`chrome/src/probe_quantum.cpp`、`processor.js`、`page.html`、`run-chrome.mjs`、`build-wasm.ps1`、`make-reference-pcm.mjs`、`verify-references-node.mjs`、`dist/probe-quantum.wasm`、`reference/*.f32`、`results/`、`logs/`。
- Godot：`godot/ext/godot_ext.cpp`、`build-ext.ps1`、`run-godot.ps1`、`project/`（`main.gd`、`main.tscn`、`project.godot`、`anae_rt_probe.gdextension`、`bin/an_rt_probe.dll`、`artifacts/`）、`results/`、`logs/`。
- Linux：`linux/analyze_elf.py`、`linux/rerun-on-linux.sh`、`linux/results/`、`linux/logs/`。
- 第三方源码、Godot 可执行文件与构建缓存放在 `.migration-local/runtime-feasibility/`，不在交付目录。可重建的 wasm 与 dll 由本目录 `.gitignore` 排除，指纹记在 `results.json`。

**复跑命令（仓库根目录）**

```powershell
powershell -File work/m2-5-runtime/feasibility/chrome/build-wasm.ps1
node work/m2-5-runtime/feasibility/chrome/run-chrome.mjs "C:\Program Files\Google\Chrome\Application\chrome.exe"
powershell -File work/m2-5-runtime/feasibility/godot/build-ext.ps1
powershell -File work/m2-5-runtime/feasibility/godot/run-godot.ps1
```

Godot 与第三方依赖的恢复步骤见 README 第 7 节，需要在交互式桌面运行。Linux 侧的命令在 README 第 4.3 节，只能在 x86_64 Linux 主机执行。

**实际读数**

| 宿主 | 结果 |
| --- | --- |
| Linux 原生 | **未执行**。本机无 WSL 发行版、无 Docker/Podman、无远程 Linux 主机，项目负责人已确认跳过。存量资产 `c388310c…`（4,986,344 B，ELF64 `ET_EXEC` x86_64、静态 musl、4 个 PT_LOAD）只做静态分析；本机重新交叉编译成功（`294232cc…`，与 02 字节不同，因构建路径元数据写入产物）但未运行；`linux/rerun-on-linux.sh` 给出 Linux 主机上的逐条复跑命令与 02 契约核对项 |
| Chrome AudioWorklet | **通过**。`wasm32-wasi` + `-DMA_NO_THREADING`，wasm `491ab8da…`（1,587,230 B）。worklet 作用域实测 `typeof window === "undefined"`、`typeof document === "undefined"`、`globalConstructor === "AudioWorkletGlobalScope"`，首个量子 128 帧、48 kHz。离线 18 块与参考 PCM 比对 4608 样本，0 不符、最大误差 0；端口 PCM 与渲染缓冲也逐样本相同；worklet 内自检 28 变长块加 18 定长块共 4688 帧、9376 次比对 0 误差。第 1280 帧换图后首块误差 0，eventMask `0x3f` 表示 6 个事件帧全部命中。实时 `AudioContext` 跑 960 块、122,880 帧、2.56 秒，`currentTime` 推进比 1.0019，主线程 Analyser RMS 0.0686 非静音，端口 4096 样本 0 误差 |
| Godot 4.7.2 | **通过**。GDExtension DLL `fb04472f…`（638,976 B，`x86_64-windows-gnu`，Zig 0.15.2）把 miniaudio 0.11.26 与 DaisySP DelayLine 直接编进去，`classExists` 为真。两个实例各跑三张图（事件、独立、替换接线），每张 4608 样本，0 不符、0 误差，两实例 PCM sha256 相同。原生 PCM 经 `AudioStreamWAV` 交给 `AudioStreamPlayer`，WASAPI 默认设备 48 kHz，Master 总线 `AudioEffectCapture` 抓到 7680 帧、RMS 0.0110、非静音。`liveBefore` 2 经两次 `free()` 后为 0，释放 193 微秒，`free_instance` 写出两条释放记录 |
| 共用计划 | 来自 02 探针：48 kHz、128 帧、块预算 2666.667 微秒、事件帧 `[13,128,129,145,209,257]`、2 路共享调制、每图 7 节点 9 连接 8 事件 |

**兼容影响**

- 公共契约、工程格式和 TypeScript/Python Core 均未改。探针是 02 文件的副本，只把 `main()` 换成 AudioWorklet ABI，参考公式与执行计划不变。
- 第三方依赖、Godot 可执行文件、wasm 与 dll 都不进仓库；重建方式与固定 sha256 写在 README 第 7、12 节。
- 02 的 Windows 原生、Node WASI、Chrome WASI 与 Linux 交叉编译只作对照基线，不计入本轮任何宿主成绩。

**未覆盖项与缺口**

- Linux 原生执行没有读数。有环境后再排实机验证。
- Chrome 的逐块计时只能用 `Date.now`（worklet 内 `performance` 为 `undefined`），量化 1 毫秒；实时 960 块在量化下均测 0 毫秒、超预算 0 次，这只能排除大于 1 毫秒的超支，不能证明亚毫秒余量。
- headless Chrome 的音频输出是无头路径，没有人工听感，也没有物理声卡回环；位精确证据来自离线渲染与端口回传样本。
- Godot 的音频设备 I/O 由 `AudioServer` 与 WASAPI 承担，原生侧是一次调用渲染 18 块再交给 Godot 播放，不是逐量子回调；导出模板、Linux 与 Web 宿主未验证；扩展用官方 C 头文件手写注册，方法无返回值，PCM 与释放记录经文件交互。
- 三个宿主验证的都是 02 最小探针计划，27 个模块 ID 与 28 个版本定义的完整声音行为归 05 与 10。

### 执行交接 · 正式 Runtime 验收（2026-12-10）

- **目标**：05/06 的生产原生引擎与共享执行计划完成后，用**当前生产构建**对两个正式宿主做 Runtime 验收：Windows 原生宿主（真实 WASAPI 设备回调驱动生产 `anae-native.dll`）与真实 Chrome AudioWorklet（`AudioWorkletGlobalScope` 内执行生产 `anae-native.wasm`，CDP 可信点击的用户手势启动、0.2 增益低音量播放）。覆盖 28 个模块版本可加载、代表性图（振荡器/噪声/滤波/增益/LFO 控制/事件/采样/子图）、参数换图、独立实例、事件帧、渲染分配为 0、块大小/采样率/最慢块/超预算/释放耗时，以及 PCM 与 Python SDK/同一构建参考的逐样本对照。Linux 原生暂缓、Godot 归 M6，不在本卡。
- **允许修改**：`work/m2-5-runtime/feasibility/`（本轮新增 `09-formal/`）、本卡、`docs/PROGRESS.md`、`docs/STATUS.md`。只运行 `packages/native-engine/build.ps1` 生成构建产物（写入 `work/m2-5-native-engine/build/`），不改公共 Schema/TS/SoundGraph/v4/C ABI/Core/SDK/Studio 代码。发现真实引擎缺陷时保留最小复现并停止报告，不擅自改生产代码。
- **依赖**：05e/06c 原生引擎与绑定已验收；02 提前验证（Chrome AudioWorklet）已独立复验；本机 Windows 11 10.0.22631、Chrome 158.0.8127.108、Zig 0.15.2/miniaudio 0.11.26、本机存在真实 WASAPI 输出端点。
- **验收办法**：`build.ps1` 重建并核对实际装载 DLL 的 sha256 与 `build.json`；`anae-selfcheck` 17 组硬自检（28 版本 loadable、分配为 0）；原生宿主逐场景采集 PCM，记录设备/块时间/超预算/分配/释放并与 runner、SDK 参考逐字节对照；真实 Chrome 用 CDP 可信点击启动 `AudioContext`、0.2 增益、生产 wasm 在 worklet 内逐 128 帧渲染，端口 PCM 与参考逐样本对照，覆盖换图首块、事件帧、两实例、销毁；跨宿主 PCM 对照；全部读数落 `work/m2-5-runtime/feasibility/09-formal/`。

#### 交付记录 · Programmer，2026-12-10（正式 Runtime 验收）

**状态**：**Tech Leader 独立复验通过**（[09 复验](../../m2-5-09-review.md)：独立重建产物指纹逐字节一致，Windows 原生 11/11 场景 + 30/30 模块计划 PCM 与交付参考逐字节相同，真实 Chrome 24/24 断言、41/41 离线一致、有头 Chrome 实际放音通过，跨宿主 11/11 场景逐字节相同；F1–F5 为非阻断文档/量化/测试宿主边界项，其中 F1 三处文档数字已在复核中按证据修正）。用当前生产构建（2026-12-10 重建）在两个正式宿主实测：Windows 原生宿主由真实 WASAPI 设备回调驱动生产 `anae-native.dll`，真实 Chrome 158 在 `AudioWorkletGlobalScope` 内执行生产 `anae-native.wasm`（CDP 可信点击的用户手势、0.2 增益）。未改公共 Schema/TS/SoundGraph/v4/C ABI/Core/SDK/Studio 代码；只重建 `work/m2-5-native-engine/build/` 产物、新增 `work/m2-5-runtime/feasibility/09-formal/` 证据、更新本卡/PROGRESS/STATUS。未提交、未推送。

**构建与指纹（实际重建）**

`powershell -File packages/native-engine/build.ps1` 重建成功；`build.json` 逐产物重算 sha256 一致，Python SDK `native_library()` 实际 LoadLibrary 的文件同一：

| 产物 | 字节 | sha256 |
| --- | ---: | --- |
| `anae-native-run.exe` | 815,616 | `7c7171e5bdbc754ae55b7feba6d865b05ace33fcc0a49a1fda9b121912025b73` |
| `anae-selfcheck.exe` | 1,474,048 | `a6efc94005f8f850dddd6cdfa5bad8b8db9fc53269f2a2c3c16e108c8954ea8a` |
| `anae-native.wasm` | 4,111,727 | `63ed67e14a58748a210cdf50f1707264f4e71d4d140be99ce38fe2b2a5cb76dc` |
| `anae-native-run.wasm` | 4,279,325 | `956853bd3ee5f7ad31f60d3675ccb67992b10e8737885208845382f67c31da6d` |
| `anae-native.dll` | 801,792 | `7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06` |

- **DLL 指纹与当前构建一致**：`build.json`、磁盘文件、Python 绑定实际装载 sha256 三者相同；WASM 与 Chrome 页面内 `crypto.subtle` 计算值相同（`results/build-verification.json.summary.passed=true`）。
- **硬自检**：`anae-selfcheck.exe` 输出 17 组 `failed=false`、`failures=0`；28 个版本 `loadable=true`；所有 `renderAllocations=0`；`performance` 3 轮 375 块最慢 103.6/131.6/610.8 µs（预算 2666.7），超预算 0。证据：
  `engine-selfcheck/selfcheck/results-selfcheck.json`、`results/build-verification.json`。

**Windows 原生宿主（真实 WASAPI 回调）**

`native-host/anae-native-host.exe` 是测试宿主（miniaudio 0.11.26 带设备 I/O 编入宿主；生产引擎仍 `-DMA_NO_DEVICE_IO`），`LoadLibrary` 生产 DLL，在设备的 128 帧回调里调用 `ane_engine_render`，同时采集 float32 并写 16-bit PCM。设备：`Headphones (High Definition Audio Device)`，WASAPI，48 kHz，periodSize 128 帧；11/11 场景真实设备回调、无 host-buffer 降级：

| 场景 | 块数 | 播放墙钟 | 实时比 | 最慢块 µs | 超预算 | 分配 | PCM16 与 runner 参考 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| plain（sine→gain） | 94 | 251.9 ms | 0.992 | 24.8 | 0 | 0 | 逐字节相同 |
| plain-gain-swap（块 50 换图） | 94 | 246.7 ms | 1.013 | 27.6 | 0 | 0 | 逐字节相同 |
| combined-subgraph（子图/事件/采样） | 188 | 503.5 ms | 0.993 | 35.7 | 0 | 0 | 逐字节相同 |
| lfo | 188 | 497.6 ms | 1.005 | 26.1 | 0 | 0 | 逐字节相同 |
| noise | 188 | 501.0 ms | 0.998 | 19.2 | 0 | 0 | 逐字节相同 |
| filter | 188 | 494.2 ms | 1.012 | 26.7 | 0 | 0 | 逐字节相同 |
| events | 375 | 1000.9 ms | 0.999 | 27.0 | 0 | 0 | 逐字节相同 |
| sample | 375 | 999.8 ms | 1.000 | 25.1 | 0 | 0 | 逐字节相同 |
| stereo-pan | 188 | 502.5 ms | 0.995 | 31.2 | 0 | 0 | 逐字节相同 |
| two-instances | 375 | 990.9 ms | 1.009 | 31.6 | 0 | 0 | 逐字节相同 |
| gate-events | 188 | 497.5 ms | 1.005 | 29.9 | 0 | 0 | 逐字节相同 |

- 每场景 `ane_engine_destroy` 实测约 4.2–32.9 µs；设备名/后端/采样率/period/回调数/写入帧数/墙钟/实时比逐场景在 `results/native/<scenario>.json`。
- **换图**：块 50（帧 6400）`ane_engine_swap` 返回 0，`plan_info` 换图前/返回后均 `[48000,128,1,12000]`；换图后首块与 runner `--swap` 参考**逐字节相同（0 LSB）**；整段 PCM 亦逐字节相同，`swapsPublished=1`。
- **事件帧**：`gate-events` 计划时间线触发帧 2880 / 6721 / 10560 / 15360（`ceil(t*48000)`；`0.14*48000` 的 double 为 6720.000000000001 → 6721，符合 Chrome 规则），宿主 PCM 的 18 个包络跳变与参考完全一致，4 个时间线事件 0 帧偏差；`events` 计划 32 个跳变与参考一致。
- **两实例**：`two-instances` 两个独立 engine 的 PCM 逐字节相同，B 单独采集 48000 帧、分配 0。
- **PCM 与 SDK 对照**：`plain` / `combined-subgraph` 的宿主 PCM16 与同修订 Python SDK 渲染 WAV **逐字节相同**（`41a85ff2…` / `d93f31ad…`）；float32 采集对 16-bit 参考的最大差 ≤ 0.996 LSB（量化上限）。
- **28 模块 smoke（host-buffer 模式，明确标注无设备）**：30 份 05a 计划（28 版本 + 组合负载）全部 create/render/destroy 成功、非静音、`renderAllocations=0`，PCM16 与同一构建 runner 参考**逐字节相同**（每份 0 LSB）。最慢块：`complex-new-modules` 1798.9 µs、`modal-resonator` 836.1、`reverb` 800.4，均 < 2666.7 µs。

**真实 Chrome AudioWorklet**

真实 Chrome 158.0.8127.108，headless=new 主路径 + 有头实放尝试；**未使用** `--autoplay-policy=no-user-gesture-required`，由 CDP `Input.dispatchMouseEvent` 对页面可见 Start 按钮发可信点击（页面记录 `isTrusted=true`、`userActivation.isActive/hasBeenActive=true`），在该 click 处理器内创建 `AudioContext({sampleRate:48000, latencyHint:'interactive'})` 并 resume；音频路径 `workletNode -> GainNode(gain=0.2) -> AnalyserNode -> destination`。生产 `anae-native.wasm` 在 `AudioWorkletGlobalScope` 内实例化执行（页面 `crypto.subtle` 与 runner 两侧 sha256 均为 `63ed67e1…`；作用域 `typeof window === "undefined"`、`globalConstructor === "AudioWorkletGlobalScope"`、采样率 48 kHz、首个量子 128 帧）。

| 项 | 读数 |
| --- | --- |
| 离线逐样本对照 | **41/41**（11 个 device 场景 + 30 个模块计划）通过；逐用例看 39 个用例的整段比较逐字节相同、`two-instances` 由独立断言确认 A/B 与参考逐字节相同（results summary 把该用例计入时为 40/41 逐字节相同）；`compressor` 1 个样本 1 LSB（已登记宿主差异）；最大差 1 LSB |
| 换图首块 | 块 50（帧 6400）`ane_engine_swap` 返回 0，`plan_info` 前/后 `[48000,128,1,12000]`、`swapsPublished=1`、块边界精确；换图后首块 128 样本与 runner `--swap` 参考逐字节相同，整段 12,000 帧逐字节相同；长窗增益比 0.56985 vs 期望 0.57143（0.28% < 5%） |
| 事件帧 | `events`、`gate-events` 包络跳变与参考完全一致；gate 开帧 2880/10560，关帧阈值检测为 6720/15359（对应 ceil 规则 6721/15360，检测窗口把最后一个可闻帧算作关点）；端口 PCM 与参考完全一致 |
| 两实例 | 两个独立 AudioWorkletNode/engine 端口 PCM 逐字节相同且等于参考；`renderAllocations=0` |
| 销毁/释放 | 每用例 destroy 后 `live=0`；实时结束 `disconnect`/`close` 后再建新 AudioContext+engine 渲染 plain 成功、`live=0`、`stateAfterClose=closed` |
| 实时（headless） | 750 块 / 96,000 帧；`audioSecondsPulled` 2.1707 s、墙钟 2.161 s、实时比 1.0045；端口 48,000 样本与参考逐字节相同、两遍位相同；Analyser maxRms 0.0498 非静音；worklet 内 `Date.now` 1 ms 量化（max 1,000 µs 为上限、overBudget 0；8 块分组 maxGroupUs 21,000 < 21,333.3、0 组超支） |
| **有头 Chrome 实际播放** | 同一页面/手势/0.2 增益，`state=running`、`outputLatency=0.04`、`audioSecondsPulled` 2.16 s、实时比 1.0028；端口 48,000 样本与参考逐字节相同；Analyser maxRms 0.0498 非静音；destroy/close 后 `live=0` |
| 跨宿主 PCM | Windows 原生 float32 采集 vs Chrome 端口 float32：11/11 场景**逐字节相同**；30 份模块计划 30/30 在容差内（27 份逐字节相同，compressor/limiter/complex 最大 0.004 LSB） |
| 截图/控制台 | `screenshots/{chrome-start,chrome-offline-results,chrome-realtime-results,chrome-headed-realtime}.png`；页面 console 与 Chrome stdout/stderr 在 `logs/`；结果 `results/chrome-formal.json`（`pass=true`，断言 24/24） |

**与 02 提前验证的差异**

| 维度 | 02 提前验证（2026-12-07） | 本次正式验收（2026-12-10） |
| --- | --- | --- |
| wasm | 02 探针副本 `491ab8da…`（1,587,230 B） | 生产引擎 `anae-native.wasm` `63ed67e1…`（4,111,727 B） |
| 计划 | 02 最小探针计划（7 节点/9 连接） | 生产 `native_plan` 管线计划：真实工程（含子图/公开参数/事件/嵌入采样）+ 30 份 05a 逐版本计划 |
| Windows 宿主 | 02 基线（不计成绩） | 真实 WASAPI 设备回调驱动生产 DLL，11 场景 PCM 与 runner/SDK 逐字节相同 |
| Chrome 启动 | `--autoplay-policy=no-user-gesture-required` + headless | **无 autoplay 绕过**；CDP `Input.dispatchMouseEvent` 可信点击，页面内 `isTrusted=true`、`userActivation.isActive=true`；`AudioContext` 构造即 running；0.2 增益 |
| 覆盖 | 最小事件/调制/换图/双实例 | 41 离线用例逐样本对照 + 实时播放 + 换图首块 + 事件帧 + 两实例 + destroy/重建 + 跨宿主对照 |
| 证据目录 | `work/m2-5-runtime/feasibility/chrome|godot|linux/` | `work/m2-5-runtime/feasibility/09-formal/`（旧目录作为历史保留，未复用旧读数） |

**未覆盖项与环境限制**

- Linux 原生未执行（无 Linux 环境，项目负责人此前确认暂停）；Godot 归 M6-02，均不在本卡。
- Chrome 主证据为 headless=new：真实 Chrome 的时间线、用户手势、PCM 逐样本证据成立，但无物理声卡输出；有头放音读数为尽力而为项（见 Chrome 段）。
- worklet 内逐块耗时受 `Date.now` 1 ms 量化（`performance` 在 AudioWorkletGlobalScope 不存在），亚毫秒余量以 Windows 原生 runner/宿主计时为准；Chrome 段如实标注。
- 本卡没有人工听感判断；设备路径以 WASAPI 回调、实时推进、与同一构建参考 PCM 一致为证据。
- 换图在设备回调的块边界执行（引擎单线程约定），swap 的解析在音频线程上发生，报告记录该块耗时；跨线程无锁换图不是本卡产品化范围。

**复跑命令（迁移根目录）**

```powershell
# 构建 + 指纹 + 硬自检
powershell -File packages/native-engine/build.ps1
work/m2-5-native-engine/build/anae-selfcheck.exe work/m2-5-runtime/feasibility/09-formal/engine-selfcheck
$env:PYTHONPATH=".migration-local/python;packages/anae-core/python"
python -B work/m2-5-runtime/feasibility/09-formal/verify-build.py

# 计划 + 参考 PCM
python -B work/m2-5-runtime/feasibility/09-formal/make-plans.py
python -B work/m2-5-runtime/feasibility/09-formal/run-references.py

# Windows 原生宿主（设备 + 28 模块 smoke + PCM 对照）
powershell -File work/m2-5-runtime/feasibility/09-formal/native-host/build-host.ps1
python -B work/m2-5-runtime/feasibility/09-formal/run-native-host.py

# 真实 Chrome AudioWorklet（真实 Chrome 158，可信点击，无 autoplay 绕过）
node work/m2-5-runtime/feasibility/09-formal/chrome/run-chrome.mjs

# 跨宿主 PCM 对照
python -B work/m2-5-runtime/feasibility/09-formal/cross-check.py
```

**证据（`work/m2-5-runtime/feasibility/09-formal/`）**

`README.md`（本文档配套）、`scripts`：`make-plans.py`、`run-references.py`、`verify-build.py`、`run-native-host.py`、`native-host/`、`chrome/`、`cross-check.py`；读数：`results/{build-verification,native-formal,chrome-formal,cross-host,environment}.json`、`results/native*/`、`reference/`、`plans/`、`logs/`、`screenshots/`、`engine-selfcheck/`。02 提前验证历史证据仍在上一级目录，未改动、未复用其读数。

## M2.5-10 总验收与 M3 准入

以没有模型服务或凭据的环境启动。用户从现有 Studio 或 Python SDK 新建、修改、保存、打开、试听、渲染同一份工程，并从另一入口看到同一内容和修订。通过 27 个模块 ID 与兼容版本、子图、控制、事件、事务、实例隔离和 M2-R A–L 全量回归。最小 Runtime 取 09 的 Windows 原生和 Chrome AudioWorklet 结果。正式宿主产品归 M6。

在正常入口完成迁移后，验收旧实现退役并提交完整报告，报告保留基线、命令、实际读数、兼容范围和退役记录。只有 M2.5-10 总验收通过且完整报告已提交，才启动 M3 的真实模型对照与声音设计工作。M4 延续多模态，M5 交付共用 Vue 界面和 Python 业务的 Web 与 Electron。

### 执行交接 · M2.5-10 总验收（2026-12-10）

- **目标**：在没有模型服务或凭据的环境下完成迁移后全量技术验收，证明普通 Studio 首页 `/`（FastAPI/Python，不是旧 Web Audio）与 Python SDK 使用同一个工程、同一修订与同一事件权威。覆盖：双入口同一工程（新建/修改/保存/打开/试听/渲染，比较 graph/graphRevision/定义修订/事件序列/WAV sha256）；28 个版本定义/27 个模块 ID（24 个原 Studio 内建 ID、`sample-player` 0.1.0/0.2.0、triangle/square/sawtooth）经服务 `/modules` 与生产目录对账、全部定义可加载并有代表性渲染；结构能力（子图、公开参数、时间线事件、嵌入采样、控制连线、实例隔离、事务、撤销、锁、修订冲突、重试去重、事件续读）；Runtime 引用 09 的 Windows 原生与 Chrome AudioWorklet 正式结果并做必要 smoke；M2-R A–L 全量回归、28 模块目录对账、冻结参考 WAV、Python Core/公共契约/API/Node/类型/构建；旧 Web Audio 实现退役与正常入口检查。
- **允许修改**：本卡、`docs/development/m2-5-10-acceptance-report.md`、`work/m2-5-acceptance/`、`docs/STATUS.md`、`docs/PROGRESS.md`。不改公共契约、SDK、Studio 生产代码；发现阻断缺陷时停止并报告问题清单，不自行放宽验收。
- **依赖**：07c/08b 已复验通过；09 正式 Runtime 验收通过；当前公共 main 已含 Python SDK、Native Engine、FastAPI 与早期 Studio；前端将以普通 Studio 首页继续开发，旧 Web Audio 入口不再作为产品入口。本机无模型服务/凭据不影响本卡。
- **验收办法**：真实 Chrome 从普通首页 `/` 跑新建/编辑/保存/重开/试听/停止/导出，页面 WAV 与同修订 SDK/HTTP 渲染 sha256 一致、事件与修订一致；SDK 与 HTTP 双入口对同一保存工程比较 graph/修订/事件/渲染；`/modules`、生产目录、SDK 注册表、05a 逐版本计划与冻结容差矩阵对账；跑 Python Core/SDK/契约/API、TS client、Node、类型与构建回归并记录实际读数；旧入口退役以构建输入、`dist` 与 `/` 实际响应核对；证据落 `work/m2-5-acceptance/` 并写验收报告。

#### 交付记录 · Programmer，2026-12-10（M2.5-10 总验收）

**状态**：自测通过，待 Tech Leader 独立复核。无模型服务或凭据环境下完成全量技术验收；所有读数本轮实际运行。未改公共契约、SDK、Studio 生产代码；未提交、未推送。

**改动文件**

- `work/m2-5-acceptance/`（新增）：`run-browser-evidence-10.mjs`（08 浏览器驱动的本卡副本，只改会话目录/输出路径，24 项检查与 WAV 对照逻辑不变）、`render-sdk.py`、`fixtures/`、`run-*.py`（frozen/catalog/dual/regressions/aggregate）、`results-10.json`、`screenshots-10/`、`sessions/`、`native-05a/`、`evidence/`、`logs/`。
- `docs/development/m2-5-10-acceptance-report.md`（新增验收报告）。

**复跑命令（迁移根目录，`PYTHONPATH=.migration-local/python;packages/anae-core/python`）**

```powershell
$env:PYTHONPATH=".migration-local/python;packages/anae-core/python"
powershell -File packages/native-engine/build.ps1
work/m2-5-native-engine/build/anae-selfcheck.exe work/m2-5-runtime/feasibility/09-formal/engine-selfcheck

$env:ANAE_BROWSER_PAGE='/'; $env:ANAE_BROWSER_SUFFIX='-10'
node work/m2-5-acceptance/run-browser-evidence-10.mjs
python -B work/m2-5-acceptance/collect-dual-entry.py
python -B work/m2-5-acceptance/collect-catalog.py
python -B work/m2-5-acceptance/collect-frozen-05a.py
python -B work/m2-5-acceptance/collect-regressions.py
python -B work/m2-5-acceptance/aggregate.py
```

**实际读数**

| 验收项 | 读数 |
| --- | --- |
| 普通 Studio 首页 `/`（真实 Chrome 158） | **24/24** 检查，3.2 s；新建→编辑→保存→重开、试听→停止、导出；普通导出 sha `cbd6667e…`、组合导出 sha `d93f31ad…`，分别等于同修订 SDK 与 HTTP 渲染（逐字节）；浏览器与 SDK 修订/节点/游标/事件一致；冲突 409、失败保留、重试去重、并发渲染、事件续读全部通过 |
| 双入口同一工程（SDK + HTTP + 浏览器） | **36/36** 检查；普通工程修订 2/2/2、组合 10/10/10（定义修订均 0）；graph 规范化 JSON SDK=HTTP；WAV 三方同为 `cbd6667e…`/`d93f31ad…`；同一文件重复打开复用同一会话；SDK 编辑 2→3 保存后 HTTP 新开读到 3 |
| 28 定义/27 ID 目录 | 生产目录 28/28、27 个 ID；24 个原 Studio 内建 ID + `sample-player@0.1.0/@0.2.0` + triangle/square/sawtooth 全部在；`/modules`、SDK 注册表与目录文件逐项相同；30 份 05a 计划 30/30 可加载可出声（28/28 版本） |
| 结构能力 | 子图 1 定义/2 实例、公开参数 `pitchHz/intensity`、时间线事件 2 条、嵌入 `quiet-tone.wav`、控制连线（LFO 计划容差内）、两实例同工程两次渲染 sha 相同；事务合法推进、非法 422、409 冲突、重试 `replayed:true`、撤销、423 锁定、事件游标连续均有实测 |
| 冻结参考 WAV | 当前 runner 重渲 30 份 05a 计划：**27/30 容差内、4 份逐字节相同**（reverb/modal-resonator/pink-noise/noise-burst）；超容差仍为已登记的 `square`（3 LSB）/`fm`（4 LSB）/`envelope-automation`（5 LSB），未放宽 |
| 公共回归 | Python Core **301/301**、Python SDK **90/90**、公共契约 **11/11**、API **51/51**、TS client **16/16**、Node **712/712**、契约类型检查 0 错误、`build:editor` 通过、目录导出 `{"definitions":28,"matches":true}`；9 条命令全部退出 0 |
| Runtime | 引用 09 正式验收（Tech Leader 已复验通过：Windows 原生 11/11 + 30/30、Chrome 24/24 + 41/41、跨宿主 11/11 逐字节相同）；本卡重跑 `minimal` smoke：188 块/24,000 帧、最慢 12.5 µs、超预算 0、分配 0、peak 0.45、WAV sha `2a905d03…`；DLL `7e7f90d7…`/WASM `63ed67e1…` 与 09 一致 |
| 旧 Web Audio 退役 | Vite 构建输入仅 `index.html`；`dist` 只有 migration bundle、无旧入口；`/` 返回 FastAPI/Python 应用；`web-audio.html` 仅源码归档并标注非生产；`/web-audio.html` 不构建、不作为入口 |
| M2-R A–L | 12 项均有本轮重跑证据映射（详见报告 §7.1），无跳过项被冒充为通过 |

**未覆盖项 / 产品 UI 待办 / 残余风险**

- 早期 Studio 的**产品 UI** 仍待前端开发：完整 28 节点目录画布、拖拽/框选、参数表单、子图内部编辑、撤销重做 UI、视觉与交互定稿；本卡验收的是服务/SDK/API 后端能力与现有可点击简版页面，不把后端能力冒充成已完成前端。
- 28 模块声音行为以冻结容差矩阵为准，`square`/`fm`/`envelope-automation` 三个已登记差异保留。
- 单进程单 worker：HTTP 会话/所有权锁为进程内；跨进程/多 worker、SSE/长渲染流式、鉴权不在本卡。
- 浏览器试听由用户点击触发、音量 0.2；headless Chrome 无物理声卡，实际声音证据由 09 的 Windows 原生与 Chrome 有头播放承担。

**证据**

`work/m2-5-acceptance/`：`results-10.json`、`screenshots-10/`、`evidence/{dual-entry,catalog,frozen-05a,regressions,m2-5-10-results}.json`、`native-05a/`、`logs/m2-5-10/`；报告 `docs/development/m2-5-10-acceptance-report.md`。

[架构 ADR](../../../adr/0009-python-authoring-native-runtime.md) · [迁移影响](../../architecture-migration-impact.md) · [模块矩阵](../../m2-5-module-audit.md) · [选型实测](../../m2-5-dsp-route-evaluation.md) · [M2-R 验收](../../m2-r-06-final-acceptance.md)

