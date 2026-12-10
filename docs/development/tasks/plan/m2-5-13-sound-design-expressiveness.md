# M2.5-13 · 完整声音设计：子图 / 采样 / 包络 / 图层

2026-12-10。用户选择先做 **B**：把 Studio 文档能表达的声音设计元素都做成 Python 写法，
并保持与代码视图互转；A（网页代码页签）等前端接口，C（Agent 直接写 Python）留到 M3/M4。

## 执行交接

- **目标**：在 `anae` 门面与代码视图上补齐：
  1. **子图**：`project.subgraph(...)` + `with sub.create?` 定义为真实 `definition.put`；支持内部节点/连接/输出、`input()` 输入端口、`expose()` 公共参数（含多 target 与 envelope-start）、子图调用节点（含嵌套子图）；子图内参数包络。
  2. **参数包络**：`node.envelope(parameter, [(time, value), ...])` / `None` 清除，提交 `envelope.set`。
  3. **图层**：`graph.add_layer(name, id=...)`，节点 `layer=` 指定；代码视图保留图层。
  4. **内嵌采样**：`project.add_sample(path/bytes)` 导入 PCM16 WAV；`graph.add("sample.player", sample=...)` 自动写 `sampleBindings`；保存/重开保留；代码视图把采样提取为 `assets/*.wav` 并用相对路径重建。
  5. **代码视图**：支持上述全部文档内容 + `layout/nodeNames` 元数据 + 连接 id 往返；`save_code` 提取采样；`from_code(base_dir=...)` 解析相对采样路径；`set_metadata` 回写布局/名称。
- **允许修改**：`packages/anae-core/python/anae/{graph.py,project.py,code.py,subgraph.py,models.py,__init__.py,README.md}`、`tests/python-sdk/test_anae_facade.py`、`examples/python-sdk/sound-design.py`、本卡、`docs/contracts/core-sdk.md`（候选章节）、任务索引、`docs/PROGRESS.md`、`docs/STATUS.md`、`work/m2-5-sdk-facade/`（证据）。不改 `anae_core/`、`anae_sdk/` 源码、FastAPI、TS、SoundGraph/v4、C ABI、公共 Schema/错误码。
- **依赖**：M2.5-11 门面、M2.5-12 代码视图；生产 catalog 与原生 DLL。
- **验收办法**：
  1. 子图定义提交后 `subgraph_definitions` 可见、调用节点可渲染；嵌套子图可用；
  2. 图层/包络/采样组合工程渲染正常、peak 不削波；
  3. 代码视图 → `from_code(base_dir=...)` 后 canonical graph（忽略 revision）、definitions、sampleBindings、layout/nodeNames 与 WAV 一致；
  4. 现有门面 29 项 + 新增 4 项测试；SDK/Core/API 回归通过。
- **边界**：锁定节点/图层的代码视图、子图内部采样槽（definition 0.3.0）、编辑已存在子图定义、首图层非 `main` 的打开工程、`pip` 打包、Agent 沙箱仍不在本卡。

## 交付记录 · Programmer，2026-12-10

**状态**：自测通过（B0）。已提交 dddd402（GitHub nae-python-sdk）并快进合并 main（d64e99a..dddd402）。`anae_sdk`/Core/FastAPI/TS/SoundGraph/v4/C ABI/Schema 未改；新增能力是候选公共 API 的扩展。

**改动**

- `packages/anae-core/python/anae/models.py`：`Layer`、`Sample`。
- `packages/anae-core/python/anae/graph.py`：`add_layer`、`node.envelope`、`sample=` 绑定、包络点校验、子图模式。
- `packages/anae-core/python/anae/subgraph.py`（新增）：`Subgraph` builder、`input()/output()/expose()`、definition 组装与提交。
- `packages/anae-core/python/anae/project.py`：`subgraph()`、`add_sample()`、`samples`、`set_metadata`、子图/资产状态装载与目录刷新、采样绑定提交。
- `packages/anae-core/python/anae/code.py`（重写）：definitions/layers/envelopes/assets/samples/layout 代码生成、连接 id 与元数据往返、`save_code` 资产提取、`from_code(base_dir=...)`。
- `tests/python-sdk/test_anae_facade.py`：新增 4 项 B 用例并升级 v4 全量往返用例（门面共 33 项）。
- `examples/python-sdk/sound-design.py`（新增）：子图 + 采样 + 图层 + 包络 + 代码往返完整示例。
- 本卡、契约候选章节、任务索引、PROGRESS/STATUS、`work/m2-5-sdk-facade/` 证据。

**复跑命令（迁移根目录）**

```powershell
$env:PYTHONPATH="packages/anae-core/python"
python -B examples/python-sdk/sound-design.py
python -B -m unittest discover -s tests/python-sdk -p "test_anae_facade.py" -v
python -B -m unittest discover -s tests/python-sdk
python -B -m unittest discover -s tests/python-core
python -B -m unittest discover -s tests/anae-api
python -B work/m2-5-sdk-facade/run-evidence.py
```

**实际读数（`work/m2-5-sdk-facade/results.json`）**

| 验收项 | 读数 |
| --- | --- |
| 完整示例 | 2 图层（main/drums）、1 子图定义（`anae.subgraph.energy-pulse`）、1 内嵌采样（tone.wav）、5 节点；0.5 s 渲染 24,000 帧；peak 0.3211（不削波）；WAV sha `1411ba52…` |
| 代码往返 | 子图 + 采样工程：graph（忽略 revision）/definitions/sampleBindings/WAV 全部一致；采样提取为 `assets/tone.wav` 并由 `from_code(base_dir=...)` 重建 |
| v4 富文档 | `v4-pilot.soundgraph.json`（子图调用 + 内嵌采样 + 布局/名称）代码往返：graph/definitions/samples/layout/WAV 全部一致 |
| 门面测试 | **33/33**（新增图层/包络/采样/子图/嵌套子图/代码往返用例） |
| 回归 | Python SDK **123/123**、Python Core **301/301**、FastAPI API **51/51** |
| 安全边界 | 代码视图仍拒绝 `import os`/`open()`/`while`/`project.save()`/dunder/`eval` 等（现有 6 类全部拒绝）；锁定节点/图层、definition 0.3.0 内部采样槽显式 `UnsupportedCapability` |

**未覆盖 / 后续**

- 锁定节点/图层的代码视图、子图内部采样槽（0.3.0）、编辑已存在子图定义、首图层非 `main`、代码注释/源码原文保真。
- `from_code` 的 AST 白名单不是安全沙箱；Agent 直接执行仍需 M3 隔离进程 + 资源限制 + draft/确认。
- 网页代码页签/画布同步归前端（等接口）；`pip install` 打包、容器格式、设备实时播放仍待后续。

**补充（同日）**：新增面向使用者的 [`docs/python-sdk.md`](../../../python-sdk.md)（14 节，含完整模块速查表）；写文档时补齐 `graph.remove("已有节点/连接 id")` 并补测试（门面 34/34、Python SDK 124/124）。文档全部代码片段已由 `work/m2-5-sdk-facade/verify-python-sdk-guide.py` 实际执行验证。

**证据**：`work/m2-5-sdk-facade/results.json`（`soundDesign` / `v4Roundtrip` 段）、`examples/python-sdk/out/sound-design-view.py`、`out/sound-design-code/`、`out/v4-code/`、`logs/`。
