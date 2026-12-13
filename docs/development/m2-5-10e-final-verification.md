# M2.5-10e 最终技术验收报告

2026-12-12 · Programmer 自测 · 状态：Programmer 自测通过，待 Tech Leader 复验

本报告覆盖 10e 的七项工作：场景隔离、十项历史未覆盖场景、七组三入口一致性、失败路径、
干净环境构建、M3 准入审计与全量回归。10d 的修复复验见
[10d 返修报告](m2-5-10d-studio-repair.md)，M3 审计见 [M3 准入能力审计](m3-readiness-audit.md)。

## 1. 基线与环境

- 工作树 `work/anae-integration`，分支 `fix/m2-5-studio-closeout`，基线
  `fb7ece4e675267d07674443fa792a7a6ad1b86b9`；`main` 与 `origin/main` 都是 `fb7ece4`，
  `git fetch` 成功且没有新提交。
- Windows 11 10.0.22631、Python 3.12.7、Node 24.18.0、Chrome 159.0.8154.58。
- 原生库 `work/m2-5-native-engine/build/anae-native.dll`，sha256 `7e7f90d7…`，与本机
  `build.json` 一致；Tech Leader 独立重建的 `9e3b75a7…` 在 `work/tl-final/native-test/`，本轮未替换。
- 服务：`127.0.0.1:25206`，会话目录 `work/m2-5-closeout/10e/sessions`。

## 2. 10d 修复复验

| 检查 | 结果 |
| --- | --- |
| `subgraph.inner-layout-persist`（组合流程） | 通过：`definitionLayouts[...@0.1.1]` 有 `sine-1` |
| `definition-layout` 隔离场景 | 7/7：拖动 → 保存新版本 → 重进恢复 → 保存重开保持 → WAV 不变 |
| `wire` 隔离场景 | 13/13：音频/控制/事件连线选中与删除、撤销重做、右键菜单、Esc/空白、缩放、输入框保护、保存重开 |
| `basic.connection-control`（组合流程） | 通过：`lfo-1.controlOut -> gain-2.modulationIn` |
| `framing` 隔离场景 | 6/6：1920→1366 缩窗后 OUTPUT 仍在视口内，修订不变，手动平移保留 |
| `drop` 隔离场景 | 4/4：首次与平移缩放后落点误差 < 1 px，保存重开保持 |
| `output-port` 隔离场景 | 5/5：1366/1920 端口命中，61% 缩放仍可点，拖线设置输出 |
| `audio.monitor-lr` | 通过：左右峰值两格 |
| `ui.output-node-1366` / `-1920` / `node-drop-position` / `wire-interaction` | 通过 |

## 3. 场景隔离

`scripts/browser-verify.mjs` 现在按场景运行，每个场景先重新加载页面（Studio 在加载时新建会话），
所以前置条件互不影响。可单独运行：

```
basic  connections  wire  audio  timeline  layers  materials
subgraph-delete  subgraphs  multiple-io  event-ports  nested  nested-subgraphs
persistence  conflict  dialogs  definition-layout  framing  drop  output-port
studio  ui  three-entry  smoke  all
```

- 数据准备与界面验证分开：节点与连线通过调色板点击和端口拖拽创建（真实界面路径），只有
  “打开已保存工程”“渲染对比”使用页面里的公开客户端，并在结果里标注。
- 结果分类：`PASS` / `FAIL` / `BLOCKED`（`NotAutomated`）/ `MANUAL_REQUIRED`（`skip`）/
  `KNOWN_DEFECT`（`knownDefect`，本轮清零）。没有把未自动化或已知缺陷计为通过。
- `all` 依次运行 `studio`、`ui` 与除 `three-entry` 外的全部隔离场景；`three-entry` 由
  `scripts/verify-three-entry.py` 带 `--manifest` 单独驱动。

## 4. 十项历史未覆盖场景

| 场景 | 结论 | 证据 |
| --- | --- | --- |
| `catalog.timeline-event` | 通过：面板选择 `gate-1.open`、0.05 s，事件写入图，渲染 0 → 0.7067 RMS | `timeline` 场景 5/5 |
| `catalog.timeline-remove` | 通过：删除后音频恢复静音，撤销恢复、重做再删，保存重开保持 | 同上 |
| `catalog.layers` | 通过：新建声层、移动节点、锁定阻止删除、解锁删除、撤销重做、保存重开 | `layers` 场景 5/5 |
| `materials.sample-param` | 通过：导入临时 WAV、双击建采样节点、绑定正确、`sampleId` 不再可编辑、`loop=1`、导出与重开 SHA 一致 | `materials` 场景 3/3 |
| `subgraph.delete-after-calls` | 通过：3 个调用时删除定义被拒；删完调用后删除成功；保存重开为空 | `subgraph-delete` 4 项通过 |
| `subgraph.multiple-io` | 通过：框选两条并行链封装出 2 输入/2 输出，调用卡端口数与定义一致，渲染有声，保存重开端口不变 | `multiple-io` 4/4 |
| `subgraph.event-ports` | 通过：封装出事件输入与事件输出，时间线触发子图事件打开 gate（0 → 0.7067 RMS），保存重开保留端口 | `event-ports` 3/3 |
| `subgraph.nested` | 通过：两层嵌套（外层调用内层），渲染有声，保存重开后两个定义都在且 SHA 稳定 | `nested` 2/2 |
| `ui.save-dialog` | 人工验收（系统对话框阻塞服务） | `dialogs` 记录步骤 |
| `ui.import-dialog` | 人工验收（同上） | `dialogs` 记录步骤 |

未通过或未自动化项：`subgraph-delete.undo-redo` 记录为未自动化——Studio 的撤销栈只记录图命令，
删除子图定义是文档编辑，Ctrl+Z 不会恢复（Core 的 workspace undo 支持，store 未调用）。这是本轮
新发现的限制，列入 M3 前置问题。

## 5. 七组三入口一致性

`scripts/verify-three-entry.py` 用 SDK 建 A–G 七个工程并保存，然后分别用 **Studio 页面客户端**
（真实 Chrome 里的同源客户端，打开文件并渲染）、**HTTP 服务**（独立进程）和 **Python SDK**（独立
打开同一文件）读取与渲染，比较图、定义、定义布局、元数据、素材、修订与 WAV SHA-256。

| 工程 | 图 | 定义 | 布局 | 元数据 | 素材 | 修订 | WAV |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A 基础振荡器与增益 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `96ba6df6…` |
| B 噪声、滤波与控制调制 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `2538997f…` |
| C 多声层与混音 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `92b44d8c…` |
| D 时间线、事件与包络 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `6386d42b…` |
| E 多实例子图 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `3d781594…` |
| F 内嵌 WAV 采样 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `5b52e907…` |
| G 子图+公开参数+内嵌采样 | 一致 | 一致 | 一致 | 一致 | 一致 | 一致 | `cb88592b…` |

7/7 通过。三个入口的 WAV 摘要与上一轮 HTTP/SDK 对照完全一致，说明新增的浏览器入口没有改变渲染。

限制：系统“打开工程”对话框会阻塞服务，所以 Studio 入口用页面里的公开客户端打开文件，而不是
菜单；`persistence` 场景另有“编辑 → 保存 → 重开 → 渲染 SHA 一致”的界面路径证据。

## 6. 失败路径与工程保护

新增 `tests/anae-api/test_failure_paths.py`（12 项，全部通过）：过期修订、未知模块、未知参数、
越界参数、未知节点、非法连接类型、部分失败原子回滚、命令 ID 重放但载荷变化、删除使用中的定义、
使用中定义的结构编辑、锁定节点删除、删除不存在的定义。每项都断言错误码与“图未改变”。

## 7. 干净环境构建与 CI

| 项 | 结果 |
| --- | --- |
| `npm ci` / `npm test` / `npm run build` | 当前工作树通过（Node 731、构建成功） |
| Python 依赖 | `python -m venv .venv` + `pip install -r services/anae-api/requirements.txt` 成功（fastapi 0.128.8、uvicorn 0.40.0、jsonschema 4.26.0） |
| FastAPI 启动 | 用新虚拟环境、`PYTHONPATH=packages/anae-core/python` 启动，`/healthz` 正常，`/` 与 `/python-sdk.html` 由构建产物提供 |
| wheel | `anae_sdk-0.3.0-py3-none-any.whl`，41 文件，sha256 `86a1d651…`；`pip --target` 隔离安装后 `python -B -S` 导入 `anae`/`anae_sdk`/`anae_core` 为 0.3.0/0.3.0/0.2.0，代码视图可用 |
| 版本一致性 | 通过 |
| 原生引擎 | 沿用 Tech Leader 已验证的构建（本机默认库指纹与 `build.json` 一致）；本轮未重建 |
| CI | `.github/workflows/regression.yml` 与 `contract-checks.yml` 解析通过；新增测试落在 Node/API/Core 套件内，工作流无需改结构；远端绿灯由 Tech Leader 推送后核实 |

## 8. 完整测试统计

| 套件 | 本轮 | 10d 基线 | 最初基线 |
| --- | ---: | ---: | ---: |
| Node | 731 | 731 | 726 |
| Contracts | 11 | 11 | 11 |
| Python Core | 309 | 309 | 301 |
| Python SDK | 155 | 155 | 127 |
| API | 75 | 63 | 61 |
| 合计 | **1,281** | 1,269 | 1,226 |

新增 12 项失败路径测试。没有删除测试、没有跳过失败用例、没有放宽断言。

浏览器合计 **158 项通过、0 失败、0 已知缺陷、13 项未自动化/人工**：

| 场景 | 通过 | 未自动化 |
| --- | ---: | ---: |
| `studio`（1920 组合） | 58 | 8 |
| `ui`（1366 视觉与交互） | 17 | 2 |
| `basic` | 4 | 0 |
| `wire` / `connections` | 13 | 0 |
| `audio` | 4 | 0 |
| `timeline` | 6 | 0 |
| `layers` | 6 | 0 |
| `materials` | 4 | 0 |
| `subgraph-delete` / `subgraphs` | 4 | 1 |
| `multiple-io` | 5 | 0 |
| `event-ports` | 4 | 0 |
| `nested` / `nested-subgraphs` | 3 | 0 |
| `persistence` | 2 | 0 |
| `conflict` | 4 | 0 |
| `dialogs` | 1 | 2（人工） |
| `definition-layout` | 7 | 0 |
| `framing` | 6 | 0 |
| `drop` | 4 | 0 |
| `output-port` | 5 | 0 |
| `three-entry`（七组工程） | 1（7/7 组一致） | 0 |

在干净服务上连续运行 `--scenario all` 得到 137 通过 / 3 失败 / 13 未自动化；3 项失败都来自
`definition-layout` 与 `subgraph-delete` 的同一类问题：连续运行时面板行还没渲染就点击。已给这两处
补上面板行等待，随后单独运行分别 7/7 与 4/4（+1 未自动化）通过。单场景运行是权威证据，`all` 用于
回归巡检。

## 9. 音频结果

- 七组工程三入口 WAV 逐字节一致（§5）。
- 时间线/事件场景：触发前 RMS 0，触发后 0.7067；删除事件后恢复 0。
- 采样场景：0.12 s 临时 WAV，渲染 RMS 0.688，保存重开 SHA 不变。
- 多输入输出子图：RMS 0.4129；嵌套子图：RMS 0.688。
- 导出：`导出` 菜单下载的 WAV SHA 与服务端渲染一致（`575db902…`）。
- 没有物理声卡与听感验收，只记录 PCM 与波形读数。

## 10. 已知限制

1. Studio 撤销不覆盖文档编辑（删除子图定义后 Ctrl+Z 无效）。
2. 系统文件对话框不可自动化，保存/打开为人工验收项。
3. 子图内部采样槽（0.3.0）只能由 Studio 创建，Python 高层门面不支持，代码视图明确拒绝。
4. 端口命中区在 61% 缩放下约 10.6 屏幕像素，低于常见 16 px 触控建议。
5. 原生引擎未在全新机器重建，未做跨平台验证。
6. 本轮未推送，远端 CI 结果未核实。

## 11. 人工验收清单

- 文件 → 另存为：中文文件名、含空格路径、覆盖已有测试工程、取消一次、不可写路径报错、保存后路径状态。
- 文件 → 打开工程：有效工程、旧版兼容工程、组合工程、含子图与素材的工程、非法文件、取消、
  中文与空格路径、不存在文件；每次失败后原工程仍可用。
- 物理声卡试听：确认点击后有声、音量安全、停止与切换工程后旧音源释放。

## 12. 建议的 M2.5 最终结论

自动化测试 1,281 项全通过；七组工程三入口一致；十项历史未覆盖场景中 8 项自动化通过、2 项人工；
10d 的六项缺陷复验通过；失败路径 12 项通过；wheel 隔离安装通过；M3 准入能力已审计并列明前置
问题。建议 Tech Leader 在完成第 11 节的人工项后，将 M2.5 标记为正式验收通过；M3 启动前先处理
“文档编辑撤销”和“子图内部采样槽契约”两项。

## 13. 复验命令

```powershell
# 套件
npm.cmd test
npm.cmd run build
python -B scripts/check-version-consistency.py
foreach ($suite in 'contracts','python-core','python-sdk','anae-api') {
  .venv/Scripts/python.exe -B -m unittest discover -s "tests/$suite" -v
}

# 三入口七组
.venv/Scripts/python.exe -B scripts/verify-three-entry.py --out work/m2-5-closeout/10e/three-entry

# 浏览器（先按 README 启动服务）
node scripts/browser-verify.mjs --scenario all --width 1920 --height 1080 `
  --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/browser/all `
  --sessions work/m2-5-closeout/10e/sessions-all --shots work/m2-5-closeout/10e/screenshots
```
