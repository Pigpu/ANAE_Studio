# M2.5-11 · Python SDK 脚本门面（`anae`）

2026-12-10。用户提出的新阶段：在已验收的 `anae_sdk`（事务/修订/锁/原生渲染的底层 Python 入口）之上，增加一层类似 Blender `bpy` 的正式脚本编程门面。目标调用风格（用户参考）：

```python
import anae
project = anae.Project()
with project.edit() as graph:
    noise = graph.add("noise.white")
    lowpass = graph.add("filter.lowpass", cutoff=1200)
    gain = graph.add("gain", value=0.5)
    lfo = graph.add("lfo", rate=0.9)
    graph.connect(noise, lowpass)
    graph.connect(lowpass, gain)
    graph.connect(lfo, gain.modulation)
    graph.output(gain)
audio = project.render(duration=5, sample_rate=48000)
project.save("sound.anae")
```

## 执行交接

- **目标**：新增 `anae` 顶层包（`import anae`），提供 `Project`、`Graph`、`Node`、`PortRef`、`Parameter` 代理、`Catalog`、`Audio`、`Analysis`、`Revision`、`EventStream` 与领域异常，使上述参考代码原样可运行。门面内部继续调用已验收的 `anae_sdk.Sdk/ProjectSession`，不重写 Core；保持 FastAPI/Studio/TS/C ABI 和既有公共契约不变。
- **范围（本轮 P0）**：`Project` 生命周期（新建/打开/保存/关闭）、`project.edit()` 上下文事务（一次退出 = 一次原子图命令）、`graph.add/connect/output`、节点句柄与端口推断、参数短名/别名与范围预校验、默认生产 catalog 与原生库懒加载、`project.render/analyze/preview` 返回 `Audio/Analysis`、`project.events` 游标与 `follow`、`project.undo/revision`、`anae.open()`、`.anae` 作为 v4 工程扩展名保存/打开。**本轮不做**：子图 GUI 式 builder、`.anae` 容器格式与迁移、Python 设备实时播放、事件持久化/跨进程、TS 侧高层 GraphModel；这些列入后续任务（见交付记录）。
- **允许修改**：`packages/anae-core/python/anae/`（新增）、`tests/python-sdk/test_anae_facade.py`（新增）、`examples/python-sdk/quick-start.py`（新增）、本卡、`docs/contracts/core-sdk.md`（新增“候选/待评审”章节）、`packages/anae-core/python/anae_sdk/README.md`（加一行入口指引）、`docs/PROGRESS.md`、`docs/STATUS.md`、任务索引本行、`work/m2-5-sdk-facade/`（证据）。不改 `anae_core/`、`anae_sdk/` 源码、FastAPI、TS client、SoundGraph/v4、C ABI、公共 Schema 与错误码集合。
- **依赖**：M2.5-07/07a/07b/07c、M2.5-10 已验收；当前生产 catalog（28 定义）与原生 DLL 可用；Python 3.12。
- **验收办法**：
  1. 用户参考代码（`noise.white`/`filter.lowpass`/`gain`/`lfo`、`gain.modulation`、`edit()`、`render(duration=5, sample_rate=48000)`、`save("sound.anae")`）原样运行；
  2. 同一图的 `anae` 门面渲染 WAV 与 `anae_sdk` 低层命令路径逐字节相同；`renderAllocations=0`；
  3. `edit()` 内抛异常不推进修订、不产生提交；一次 `edit()` 只推进一个 graphRevision；
  4. 28 个定义均可用短名解析；未知模块/未知参数/越界参数在提交前报可读错误；`sample-player@0.1.0/0.2.0` 可显式选版本；
  5. `save/anae.open` 重开后修订、图、渲染 WAV 一致；
  6. 现有 Python SDK 90/90、Python Core、FastAPI/Studio 回归不受影响；
  7. 示例 `examples/python-sdk/quick-start.py` 可复跑并留读数。
- **边界**：`anae` 是**新增门面**，不是对 `anae_sdk` 的替代或破坏；底层 `Result` API 保留。门面内部失败转换为领域异常，异常对象保留 `code/message/path/result`。`.anae` 本轮等同 v4 `anae-project` JSON 的扩展名，不新增格式 Schema；如需容器格式另立任务并走契约评审。Python 不持有声卡，试听/设备播放仍归宿主。

## 交付记录 · Programmer，2026-12-10

**状态**：自测通过，等待 Developer A 公共 API 评审（新增候选门面）与 Tech Leader 独立复核。`anae_sdk`、Core、FastAPI、TS client、SoundGraph/v4、C ABI、公共 Schema/错误码均未改；`anae` 是纯新增包，内部调用已验收的 `Sdk`/`ProjectSession`。

**改动文件**

- `packages/anae-core/python/anae/`（新增）：`__init__.py`、`errors.py`、`catalog.py`、`graph.py`、`project.py`、`audio.py`、`events.py`、`models.py`、`README.md`。
- `tests/python-sdk/test_anae_facade.py`（新增 21 项）、`examples/python-sdk/quick-start.py`（新增参考写法示例）。
- 本卡、`docs/contracts/core-sdk.md`（新增“候选/待评审”章节）、`packages/anae-core/python/anae_sdk/README.md`（入口指引）、`docs/PROGRESS.md`、`docs/STATUS.md`、任务索引、`work/m2-5-sdk-facade/`（证据）。

**复跑命令（迁移根目录）**

```powershell
$env:PYTHONPATH="packages/anae-core/python"
python -B examples/python-sdk/quick-start.py
python -B -m unittest discover -s tests/python-sdk -p "test_anae_facade.py" -v
python -B -m unittest discover -s tests/python-sdk
python -B -m unittest discover -s tests/python-core
python -B -m unittest discover -s tests/anae-api
python -B work/m2-5-sdk-facade/run-evidence.py
```

**实际读数（`work/m2-5-sdk-facade/results.json`）**

| 验收项 | 读数 |
| --- | --- |
| 参考代码 | `anae.Project()` → `with project.edit() as graph:` 短名建 4 节点/3 连接/LFO→gain.modulation/输出；一次 edit 只推进 **1** 个 graphRevision（0→1） |
| 5 秒渲染 | 240,000 帧 / 48 kHz / 1 声道 / 5.000 s；WAV sha256 `d9a1a6c096bad8f36f11b63b150d28ce19121e8a2a82b9ac1cf83f62b3815624`；`renderAllocations=0`；peak 0.074031、RMS 0.015800 |
| 与低层 SDK 对照 | 同一图经 `anae_sdk.apply_operations` 低层命令渲染，WAV **逐字节相同**（`test_render_matches_low_level_sdk_wav`） |
| 保存/重开 | `.anae` 保存为 v4 `anae-project`；`anae.open` 重开修订 1、4 节点、3 连接、输出相同，重渲 WAV sha 相同 |
| 目录/参数 | 生产 catalog 28/28；`noise.white`/`filter.lowpass`/`gain`/`lfo` 等短名解析；`cutoff`→`frequency`、`value`→`gain`、`time_ms`→`timeMs`；默认值补齐；未知模块/未知参数/越界/非数值在提交前报可读错误 |
| 原子性 | 块内异常不提交、修订不变；`expected_revision` 过期 → `RevisionConflict` 且图不变；嵌套 edit / 块外改图被拒 |
| 事件/撤销 | `project.events.read(cursor)` 游标续读（`graph.committed`），撤销推进修订并回到上一图 |
| 回归 | 门面 **21/21**；Python SDK **111/111**（原 90 + 新 21）；Python Core **301/301**；FastAPI API **51/51**；示例 `quick-start.py` 退出 0 |
| 原生缺失 | 指定不存在 DLL 时渲染 → `anae.NativeUnavailable`，消息含 `build.ps1` 提示 |

**未覆盖项（本轮 P0 边界）**

- 尚未提供 `pip install` 打包：当前仓库内通过 `PYTHONPATH=packages/anae-core/python` 使用，wheel/平台 DLL/生产 catalog 打包列入后续任务。
- `.anae` 只是 v4 JSON 扩展名；zip 容器（工程 + 素材 + manifest）、迁移与大素材管理未做。
- 子图 builder/公开参数 DSL、包络自动化高层封装、Python 设备实时播放、事件持久化/跨进程、Agent patch/draft 一等对象、TS 侧高层 GraphModel 未做；这些继续走已有 `anae_sdk`/HTTP 能力。
- 公共 API（命名、异常、事务语义、`.anae` 扩展名）属于新增候选契约，已写 `docs/contracts/core-sdk.md` 待评审章节；评审通过前不冻结公共承诺。

**证据**

`work/m2-5-sdk-facade/`：`results.json`、`out/reference.wav`、`out/reference.anae`、`logs/{quick-start,tests-python-sdk,tests-python-core,tests-anae-api}.log`、`run-evidence.py`。

