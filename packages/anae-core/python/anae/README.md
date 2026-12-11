# `anae` · Python 脚本编程门面（M2.5-11）

`anae` 是 ANAE 的正式声音脚本入口，写法类似 Blender 的 `bpy`：用 Python
变量、函数、循环和批量操作构建 SoundGraph，然后离线渲染、分析、导出和保存。

它是**新增门面**：底层仍调用已验收的 `anae_sdk`（一个 `Sdk` + 每个工程一个
`ProjectSession`），Core 规则、工程 v4 格式、FastAPI/Studio、TypeScript client 与
C ABI 均不变。宿主（浏览器 Studio、桌面端）继续负责用户手势与低音量播放；
`anae` 只做离线渲染与数据操作。

## 快速开始

```python
import anae

project = anae.Project()                 # 自动加载生产 catalog；DLL 在首次渲染时懒加载
with project.edit() as graph:            # 一次事务 = 一次原子提交 = 一个 graphRevision
    noise = graph.add("noise.white")
    lowpass = graph.add("filter.lowpass", cutoff=1200)
    gain = graph.add("gain", value=0.5)
    lfo = graph.add("lfo", rate=0.9)

    graph.connect(noise, lowpass)        # 自动 audioOut -> audioIn
    graph.connect(lowpass, gain)
    graph.connect(lfo, gain.modulation)  # 自动 controlOut -> modulationIn
    graph.output(gain)

audio = project.render(duration=5, sample_rate=48000)   # Audio：PCM/WAV/统计/修订
print(audio.frames, audio.analyze().peak, audio.analyze().rms)
audio.save("sound.wav")
project.save("sound.anae")               # v4 工程 JSON；.anae 只是扩展名
project.close()

reopened = anae.open("sound.anae")
print(reopened.revision, [node.id for node in reopened.graph])
```

## 完整声音设计（M2.5-13）

脚本可以表达 Studio 文档里的全部创作元素：

```python
# 子图定义 + 公共参数 + 内部包络
pulse = project.subgraph("energy-pulse", description="Short pitched pulse")
with pulse.edit() as sub:
    osc = sub.add("sine")
    amp = sub.add("gain", gain=0.8)
    sub.connect(osc, amp)
    sub.output(amp)
    sub.expose(osc, "frequency", name="pitchHz", minimum=40, maximum=2000, default=440)
    sub.expose(amp, "gain", name="intensity", minimum=0, maximum=1, default=0.8)
    amp.envelope("gain", [(0.0, 0.8), (0.12, 0.0)])

# 内嵌采样、第二图层、子图调用
sample = project.add_sample("tone.wav", name="tone.wav")
with project.edit() as graph:
    drums = graph.add_layer("Drums", id="drums")
    call = graph.add(pulse, id="pulse-a", pitchHz=550, intensity=0.4)
    player = graph.add("sample.player", id="tone", sample=sample, layer=drums)
    mix = graph.add("mixer", inputs=2)
    graph.connect(call, mix, target_port="in1")
    graph.connect(player, mix, target_port="in2")
    graph.output(mix)
```

| 元素 | Python 写法 |
| --- | --- |
| 子图定义 | `sub = project.subgraph(name, id=, version=, description=)`；`with sub.edit():` 内用同一套 `add/connect/output`；`sub.input(...)`、`sub.expose(...)` 声明输入与公共参数；退出即 `definition.put` |
| 子图调用 | `graph.add(sub, pitchHz=550)` 或 `graph.add("anae.subgraph.<id>@<版本>", ...)` |
| 参数包络 | `node.envelope("frequency", [(0.0, 220.0), (0.5, 440.0)])`；传 `None` 清除 |
| 图层 | `layer = graph.add_layer("Drums", id="drums")`；`graph.add(..., layer=layer)` |
| 内嵌采样 | `sample = project.add_sample("tone.wav")`；`graph.add("sample.player", sample=sample)`（自动写 `sampleBindings`，保存重开保留） |
| 编辑布局/名称 | `project.set_metadata(layout={...}, node_names={...})`；代码视图自动生成注释并保留往返 |

## 图 ↔ Python 代码视图（M2.5-12/13）

同一份 ANAE 文档可以生成可读 Python，也可以从 Python 重建，这是可视化与脚本之间
的桥：

```python
code = project.to_code()                 # 或 project.code
project.save_code("graph-view.py")       # 写代码，并把内嵌采样提取到 ./assets/

rebuilt = anae.from_code(code, base_dir=".")   # 相对采样路径按 base_dir 解析
assert rebuilt.session.read_graph() == project.session.read_graph()
assert rebuilt.subgraph_definitions == project.subgraph_definitions
assert rebuilt.render(0.5).to_wav() == project.render(0.5).to_wav()
```

生成的代码是确定性的、可读的：短模块名、只写非默认参数、自动端口推断、稳定 node
id/连接 id、子图定义与调用、采样变量、图层变量、包络、布局/名称注释。循环/批量
脚本生成的图，代码视图是**展开形式**（Python 循环不会被反编译）。

`anae.from_code` 只接受受限作者子集（`import anae`、`Project`/`edit()`/子图/图方法、
`range` 循环、数字/字符串字面量；禁止文件/网络/函数/类/`while`/dunder/`eval`）。它是
**作者子集校验，不是安全沙箱**；Agent 自动执行必须走后续的隔离进程 + 资源限制 +
draft/确认流程。

尚未支持：锁定节点/图层、子图内部采样槽（definition schemaVersion 0.3.0）、编辑已存在
的子图定义、第一个图层不叫 `main` 的打开工程；这些会显式报 `UnsupportedCapability`。


## 接口

### `anae.Project(path=None, *, catalog=None, sdk=None, graph_id="project", seed=42)`

- 新建工程用 `anae.Project()`；打开文件用 `anae.open(path)` / `anae.Project(path)`。
- `catalog` / `sdk` / `library_path` 可注入（测试或宿主复用已有 `anae_sdk.Sdk`）。
- 工程句柄：`project.revision`、`project.graph`（只读 `GraphView`）、
  `project.events`、`project.session`、`project.sdk`、`project.path`。
- `project.save(path=None)` 返回 `SaveInfo`（实际写入修订/字节/sha256）。
- `project.undo()`：Core 的单步撤销。

### `project.edit(*)` → `Graph`

进入时返回可编辑 `Graph`；退出时把所有 `node.add` / `connection.add` /
`parameter.set` / `output.set` / `timeline.add` 合成**一个** Core 图命令并提交：
成功只推进一个 `graphRevision`，块内抛异常则不提交、不推进修订。可选
`expected_revision=` 做乐观并发校验，`command_id=` 用于重试去重（与 SDK/HTTP 相同语义）。

`Graph`：

| 方法 | 说明 |
| --- | --- |
| `graph.add("noise.white", frequency=..., id=None, layer=None)` | 返回 `Node` 句柄；短名解析、自动 id、默认 layer、参数默认值补齐 |
| `graph.connect(source, target)` | source/target 可为 `Node` 或端口引用（`gain.modulation`）；自动选择匹配端口 |
| `graph.connect(..., source_port=, target_port=, id=)` | 显式端口/连接 id |
| `graph.output(node_or_port)` / `graph.output(None)` | 设置/清除工程输出 |
| `graph.set_parameter(node, "gain", 0.3)` | 参数变更（也可 `node["gain"]=0.3`、`node.params.gain=0.3`） |
| `graph.trigger(gate, 0.05)` | 在事件输入端口添加时间线 trigger |
| `graph.remove(node_or_connection)` | 删除节点（连同连接）或连接 |
| `graph.nodes` / `graph.connections` / `graph.find()` | 当前编辑视图 |

`Node` 句柄：`id/module/module_id/module_version/parameters/inputs/outputs`；
端口引用用属性（`gain.modulation`、`noise.audio`、`gate.open`）。

### 执行与文件

```python
audio = project.render(duration=1.5, sample_rate=48000, channels=1, seed=42)
audio = project.preview(duration=0.5)          # 短渲染，WAV 交给宿主播放
analysis = project.analyze(audio)              # 或 project.analyze(duration=...)
info = project.export("out.wav", duration=1.5) # 渲染 + 原子写 16-bit PCM WAV
```

`render/preview` 返回 `Audio`：`samples`（交织 float32）、`sample_rate`、`channels`、
`frames`、`duration_seconds`、`wav_bytes`、`wav_sha256`、`stats`、
`render_allocations`、`revision`；方法 `to_wav()`、`save(path)`、`analyze()`。
Python 侧不打开音频设备，也不应用播放音量。

### 事件

```python
for event in project.events:                  # 当前页
    print(event.sequence, event.type, event.revision)
for event in project.events.follow(timeout=1.0):   # 从游标继续（阻塞到超时）
    ...
page = project.events.read(after_sequence=0)  # 显式游标
```

事件信封与 SDK/HTTP 相同：`sequence/type/revision/payload`，会话内内存日志，
游标只在会话生命周期内有效。

### 错误

失败的 Core 结果在门面边界转成 `anae.AneError` 子类，保留 `code/message/path`
与原 `result`：

| 异常 | code |
| --- | --- |
| `InvalidSchema` / `InvalidGraph` / `UnknownModule` / `UnknownParameter` | 对应契约码（后两者与 `InvalidGraph` 同码） |
| `RevisionConflict` / `LockedScope` / `UnsupportedCapability` / `Cancelled` / `Internal` / `NotFound` | 对应契约码 |
| `NativeUnavailable` | `INTERNAL`，DLL 缺失时给构建提示 |
| `EditContextError` / `StaleHandle` / `AneDeveloperError` | 编程误用（`RuntimeError` 族） |

底层 `anae_sdk` 的 `Result` API 完全保留，宿主/HTTP 可继续直接用。

## 与 `anae_sdk` 的关系

| 场景 | 推荐入口 |
| --- | --- |
| Python 脚本、批量生成、Agent 局部编辑、示例 | `anae`（本包） |
| FastAPI/Studio 后端、需要直接查看 `Result`/HTTP 同构字段 | `anae_sdk` |
| Core 规则、SoundGraph 校验、原生渲染实现 | `anae_core` / C++ engine |

## 边界（本轮 P0）

- `.anae` 本轮是 v4 `anae-project` JSON 的扩展名，不新增容器/压缩格式；容器化与
  大素材管理另立任务并需要契约评审。
- 子图定义为一次性 `definition.put`；编辑已存在的定义、子图内部采样槽（schemaVersion
  0.3.0）、锁定节点/图层的代码视图互转尚未支持，会显式报错而不是静默丢信息。
- 参数包络只暴露 `node.envelope(parameter, [(time, value), ...])`；包络曲线/自动化
  录制等宿主交互仍走 `anae_sdk`/HTTP 能力。
- Python 设备实时播放、事件持久化/跨进程、TS 侧高层模型不在本轮；`anae` 只做离线
  渲染与数据操作，播放由宿主负责。
- 一个 `Project` 持有一个会话；同一文件的多入口权威会话规则由 FastAPI/`ProjectSession`
  层保证。`edit()` 不支持嵌套。
- 发布包名为 `anae-sdk`（`pip install anae-sdk`），Python ≥3.10；原生引擎 DLL 按平台单独
  构建，通过 `ANAE_NATIVE_LIBRARY` 或 `library_path=` 指定。仓库内开发仍可用
  `PYTHONPATH=packages/anae-core/python`。
