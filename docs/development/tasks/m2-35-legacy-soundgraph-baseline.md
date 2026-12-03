# M2-35 · 旧版 SoundGraph 兼容性基线

- **负责人** Developer A。
- **依赖** M2-25b、M2-25c 和 M2-26 通过 Tech Leader 复验。开工前确认任务范围及当前工作区中已验收的基线。
- **状态** Tech Leader 独立技术复验通过，待项目负责人验收。

在构建版编辑器重做两个旧工程的另存、重开和导出。带素材工程保留了三份素材。坏文件被拒绝后，原工程可改参和撤销，导出 WAV 与失败前逐字节一致。 [复验记录](../../PROGRESS.md#2026-12-03--旧工程与接线表独立复验)

## 执行交接

### 目标

在改动声音图执行方式前，固定现有工程的读取、重存和音频行为。用今后的代码能重复读取的工程样例回答两件事：旧工程能否继续使用，打开出错时原工程是否还在。

### 允许修改范围与可复用接口

- `tests/anae-editor/project-file.test.ts`、`tests/fixtures/`、`packages/soundgraph/src/index.test.mts`、`packages/anae-core/src/index.test.mts`。先查已有样例和断言，再补缺少的覆盖。
- 本任务卡、`docs/development/soundgraph-file.md` 的兼容性说明及 `docs/PROGRESS.md`。真实浏览器临时文件、WAV 与日志放在本地工作目录，按现有规则排除提交。测试样例使用工程数据和可再分发的小素材。
- 工程打开和保存以 `apps/anae-editor/src/project-file.ts` 的 `parseProject`／`serializeProject` 为准。图校验使用 `validateSoundGraph`。图 0.1.0 进入 Core 后的转换和命令兼容沿用 `createAnaeCore` 的现有行为，以实际导出和测试核对。契约版本及例子见 `docs/contracts/README.md`。生产代码和公开接口保留，发现需要改生产代码的问题时写复现、影响和涉及接口，交 Tech Leader 排入返修。

### 实施顺序

1. 查已有测试和磁盘样例，记录哪些组合真实存在。至少覆盖旧图 0.1.0、现用图 0.2.0、编辑器封装 1 和带素材封装 2。版本分别记录，区分文件包装和图本身的版本。
2. 给现有测试缺口加固定输入与断言。比较打开、编辑、重存后仍有效的图语义、节点和端口、参数、锁、素材身份及布局。覆盖未知图或文件版本、缺少模块、坏连接、坏素材。可移植素材与旧版缺失素材的原有行为分别核对，发现不确定行为时记录实际读法和复现步骤。
3. 在默认编辑器运行两个旧工程样例。包含一个无素材、一个带素材。打开并导出，另存后在新会话打开并再次导出。验证可用 WAV 的采样率、声道、帧数和波形，给出同一浏览器下的前后比较。用一个坏文件测试打开失败后原工程是否仍可编辑。记录操作步骤和实际证据。
4. 更新本卡和进度。后续执行计划阶段沿用这批经过复验的样例。SoundGraph 0.3、新文件封装、迁移器、编译器、可复用子图及新运行时各自另行评审。

### 测试与验收

- `npm.cmd test`
- `python -m unittest discover -s tests/contracts -p 'test_*.py'`
- `python -m unittest discover -s benchmarks/clap -p 'test_*.py'`
- `.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json`
- `npm.cmd run build` 和 `npm.cmd run build:clap`。编辑器入口用 `npm.cmd run dev:editor`。
- 交付兼容性覆盖表、测试运行结果、至少两组前后 WAV 证据、失败提示及原工程保留结果。已知缺口给出独立复现和影响。测试和样例的回退可以单独撤掉本任务差异。

## 2026-12-03 · 实施与验证记录

### 覆盖与变更

没有改生产代码。现有 `parseProject`／`serializeProject`、`validateSoundGraph` 和 `createAnaeCore` 已覆盖本批旧格式；新增测试把实际存在的组合固定下来：

| 图版本 | 文件版本 | 覆盖 |
| --- | --- | --- |
| 0.1.0 | 1 | 读写、缺省布局、重存后语义、Core 旧命令迁移 |
| 0.2.0 | 1 | 节点锁、层、布局、名称、素材绑定、重存 |
| 0.2.0 | 2 | 嵌入素材、绑定、哈希引用、重存 |
| 未知 0.3.0 | 1 | 拒绝 |
| 坏连接 | 1 | 报出节点和端口并拒绝 |

`tests/anae-editor/project-file.test.ts` 新增 2 项：0.1.0／0.2.0 图跨保存重开的语义比较，以及坏连接和未知图版本拒绝。已有测试继续覆盖未知文件版本、缺少模块、坏布局、坏绑定、非法 Base64 和超限素材。Core 的 0.1.0 旧图迁移与旧命令测试保留。

### 自动检查

```powershell
npm.cmd test
# tests 248, pass 248, fail 0

python -m unittest discover -s tests/contracts -p 'test_*.py'
# Ran 10 tests, OK

python -m unittest discover -s benchmarks/clap -p 'test_*.py'
# Ran 11 tests, OK

.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
# exit 0

npm.cmd run build
npm.cmd run build:clap
# 通过
```

### 浏览器旧工程复验

在默认编辑器 `http://127.0.0.1:5173/` 操作，结果在 [compat-result.json](../../../work/m2-35/compat-result.json)。

1. 无素材旧工程 `work/m2-25/layers-saved.soundgraph`：文件版本 1、图 0.2.0、修订 12。导出 48 kHz、2 声道、24,000 帧；另存为文件版本 1；刷新后重开，布局和声层保留，导出 WAV 与首次逐字节一致。
2. 带素材旧工程 `work/m2-24/portable.soundgraph`：文件版本 2、3 个嵌入素材、修订 4。导出 48 kHz、2 声道、19,200 帧；另存仍为版本 2 且含 3 个素材；刷新重开后素材恢复，导出 WAV 与首次逐字节一致。
3. 坏文件 `work/m2-35/broken.soundgraph` 的连接指向 `osc.missingIn`。打开返回 `INVALID_GRAPH · Invalid connection bad at osc.missingIn.`，当前无素材工程修订仍为 12、节点和声层不变。随后把 `a-amp` 增益改为 0.3、按 Ctrl+Z 撤销，工程可继续编辑，导出 WAV 与坏文件打开前逐字节一致。

基线 WAV 固定为 [no-asset.wav](../../../work/m2-35/baseline/no-asset.wav) 和 [asset.wav](../../../work/m2-35/baseline/asset.wav)，供 M2-37 对照。

### 人工验收

1. 打开无素材旧工程，导出、另存、刷新重开并再次导出，比较 WAV。
2. 打开带素材版本 2 工程，重复导出和重开。
3. 打开坏工程，确认错误包含节点和端口，原工程仍能改参、撤销和导出。
4. 对照 `docs/development/soundgraph-file.md` 的版本说明。

### 已知问题

- 旧图 0.1.0 在 Core 内部迁移为 0.2.0，但编辑器文件仍保留原始图版本，保存时不主动升级图版本。
- 无素材版本 1 工程只在当前会话解析绑定；跨会话素材恢复依赖版本 2 的嵌入字节。
- 坏连接错误已经包含节点和端口；缺少模块仍以模块 ID 报错。
- 本项不新增格式迁移器；图 0.3 和文件封装升级另行评审。
