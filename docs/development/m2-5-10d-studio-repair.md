# M2.5-10d Studio 交互及工程持久化返修报告

2026-12-12 · Programmer 自测 · 状态：Programmer 自测通过，待 Tech Leader 复验

本轮处理 10d-01 至 10d-06 六项缺陷。证据在 `work/m2-5-closeout/10d/`，分支
`fix/m2-5-studio-closeout`（基线 `fb7ece4e675267d07674443fa792a7a6ad1b86b9`）。

## 1. 基线与环境

- 工作树 `work/anae-integration`，分支 `fix/m2-5-studio-closeout`，从 `fb7ece4` 创建；`main` 与
  `origin/main` 都是 `fb7ece4`，`git fetch` 成功且没有新提交，工作树干净开工。
- 环境：Windows 11 10.0.22631、Python 3.12.7、Node 24.18.0、Chrome 159.0.8154.58。
- 原生引擎沿用 `work/m2-5-native-engine/build/anae-native.dll`，sha256
  `7e7f90d7f8075bd813770ba52f99e49309307b8d457db07a80f9ab1fabd31d06`，与本机 `build.json`
  一致。Tech Leader 独立重建的 `9e3b75a7…` 在 `work/tl-final/native-test/`，本轮没有替换默认路径
  的库，所有 WAV 对照都在同一份库上完成。
- 服务：`http://127.0.0.1:25205`，会话目录 `work/m2-5-closeout/10d/sessions`，前端
  `apps/anae-editor/dist`。

## 2. 缺陷复现

### 2.1 子图内部布局不持久化（10d-01）

复现：两个节点封装成子图 → 进入内部编辑器 → 拖动内部节点 → 保存新版本 →
`client.project(sid).snapshot.definitionLayouts` 仍为空，再次进入内部编辑器回到网格位置。

根因分三层：v4 字段已批准并支持读写；`anae_core.workspace` 的 `metadata.set` 只处理
`layout`/`nodeNames`/`sampleBindings`，读到 `definitionLayouts` 既不校验也不写入；即使 stage
里写了，`_next_state` 仍从旧 state 复制该字段，发布时丢掉。前端也没有读取和提交该字段的代码。

### 2.2 无法单独删除连线（10d-02）

复现：连一条音频线后，点击、右键、Delete 都没有反应；只能撤销或删掉端点节点。`wire-layer` 是
`pointer-events: none` 的 `aria-hidden` SVG，连线只有装饰路径，没有命中目标、选中状态和删除命令。

### 2.3 控制连线在 1920 组合场景超时（10d-03）

独立探针在 1920×1080 用与组合场景相同的前置状态复现 2/2 次：`lfo-1` 由调色板加到视口中心
`(910,225)`，它的 `controlOut` 世界坐标 `(1157,292)` 落在 OUTPUT 终点卡的 `(980–1228, 210–306)`
范围内；终点卡在 DOM 中靠后并盖住端口，`elementFromPoint` 返回 `.node-card.output-node`，
`pointerdown` 落到终点卡上把 OUTPUT 拖走，根本没有发起连线。1366×768 只差约 3.4 px 所以通过。
根因是 `findFreeSpot()` 的碰撞列表只含图节点，漏了 UI 专用的终点卡。

### 2.4 缩窗后 OUTPUT 越界（10d-04）

1920×1080 打开后缩到 1366×768：`stageRight=1050`、`outputLeft=1152`。`fitToGraph()` 只在
`graphId` 变化时调用，容器尺寸变化没有重新取景。

### 2.5 拖放落点忽略 Y（10d-05）

新建工程后从调色板拖入节点，卡片落在自动布局行而不是释放点。`setLocalNodePosition` 记录了落点，
但 `resolvedPositions` 在“用户尚未拖动过”时会做一次自动分离，把新卡片推到下一行。

### 2.6 OUTPUT 端口与标题重叠（10d-06）

端口圆点在卡片左边缘，`::before` 命中区 7px；标题行与端口垂直方向接近，命中区放大后相邻端口
（22px 间距）互相覆盖，`elementFromPoint` 可能返回同卡的另一个端口或标题文本。

## 3. 修改方案

| 任务 | 方案 |
| --- | --- |
| 10d-01 | `metadata.set` 接受并校验 `definitionLayouts`（键引用定义、节点属于该定义、有限坐标），发布时用 stage 值；删除/替换定义后同一事务内清理孤儿布局；TS SDK 同步实现；TS client 增加可选字段；Studio store 在打开编辑器时按 `id@version` 读取，保存新版本时把 `definition.put` 与 `metadata.set` 放进同一个 edit |
| 10d-02 | 新增透明命中层 `.wire-hit`（`pointer-events: stroke`，线宽按缩放换算为约 14 屏幕像素），点击选中、右键菜单「删除连线」、Delete/Backspace 删除、Esc/空白取消；键盘可聚焦（`role=button`、`tabindex=0`、Enter/Space 选中、Delete 删除）；删除走 `graph.apply` 的 `connection.remove`；定义编辑器内部走本地编辑历史；数字输入框获得焦点时 Delete/Backspace 不再触发删除 |
| 10d-03 | `findFreeSpot()` 把终点卡加入碰撞列表；`resolvedPositions` 的自动分离也避开终点卡；驱动器的 `connectPorts()` 在拖拽前检查端口是否被遮挡，直接报出遮挡元素 |
| 10d-04 | 用 `ResizeObserver` 监听画布容器，用户未手动平移/缩放时重新取景；手动平移/缩放后保留视图，`适应画布` 随时恢复并把视图交还自动取景 |
| 10d-05 | 显式放置（拖放、粘贴、素材落点）的节点记入 `pinnedNodeIds`，自动分离跳过这些节点；落点锚点固定为指针减去 `(40,20)` |
| 10d-06 | 端口 `z-index: 3` 保证压在标题之上；命中区固定 5px（端口间距的一半），避免相邻端口互相抢点击；按缩放实测命中目标 10.6–22 px |

## 4. 修改文件

| 文件 | 改动 |
| --- | --- |
| `packages/anae-core/python/anae_core/workspace.py` | `metadata.set` 支持/校验 `definitionLayouts`；发布用 stage；删除定义后清理布局 |
| `packages/sdk/src/subgraph-types.ts` | `metadata.set` 操作增加可选 `definitionLayouts` |
| `packages/sdk/src/subgraph-workspace.ts` | 同步校验、发布与清理 |
| `packages/anae-api-client/src/index.ts` | 新增 `DefinitionLayoutMap`，`metadata.set` 增加该字段 |
| `apps/anae-editor/src/studio/store/projectStore.ts` | 读取/提交内部布局；连线选中与删除；显式落点固定；编辑器布局种子 |
| `apps/anae-editor/src/studio/store/useStudio.ts`、`StudioShell.vue` | 连线选中/删除的接线 |
| `apps/anae-editor/src/canvas/CanvasStage.vue` | 连线命中层/选中/右键菜单/键盘；取景包含终点卡并在缩窗时重取景；拖放固定；端口层级与命中区；输入框焦点保护 |
| `apps/anae-editor/src/canvas-interaction.ts` | `wireHitStrokeWidth`、`connectionRemoveOperation` |
| `apps/anae-editor/src/i18n/{zh-CN,en-US,ja-JP}.ts` | 连线与状态文案 |
| `tests/python-core/test_core_project_workspace.py` | 8 项 `definitionLayouts` 事务测试 |
| `tests/anae-editor/public-subgraph-sdk.test.ts` | 1 项 workspace `metadata.set` 测试 |
| `tests/anae-editor/canvas-interaction.test.ts` | 2 项连线命中宽度与删除操作测试 |
| `scripts/browser-verify.mjs` | 端口遮挡预检；`wire`/`definition-layout`/`framing`/`drop`/`output-port` 五个隔离场景；更新组合场景里过期断言 |
| `docs/development/proposals/m2-5-10d-definition-layouts.md` | 契约变更提案 |

## 5. 公共契约影响

`definitionLayouts` 本身是 M2-R-14c/10a 已批准的 v4 字段，v4 reader/writer、Core state 与
`snapshot()` 都已支持。本轮补的是文档事务 `metadata.set` 的写入与校验，属于可选的附加字段，没有
改变事务语义、修订规则、错误码、路由或 Schema。提案
[`m2-5-10d-definition-layouts.md`](proposals/m2-5-10d-definition-layouts.md) 记录了数据结构、写入
方式、版本关联、修订、撤销、兼容性与回退范围，请 Tech Leader 确认这算“实现遗漏的补齐”还是“需先
评审的契约变更”；若判定为后者，回退范围是 4 个源码文件与对应测试。

## 6. 自动化测试

| 套件 | 本轮读数 | 基线 |
| --- | ---: | ---: |
| Node | 731 通过 / 0 失败 / 0 跳过 | 728 |
| 契约 | 11 | 11 |
| Python Core | 309 | 301 |
| Python SDK | 155 | 155 |
| API | 63 | 63 |
| 合计 | 1,269 | 1,258 |

新增 11 项：Core 8 项（写入、未知定义键、未知节点、非有限坐标、省略字段保持、撤销恢复、删除清理、
v4 往返）、Node 3 项（workspace 写入/校验/清理、连线命中宽度、删除操作）。`npm run build` 通过，
`scripts/check-version-consistency.py` 通过。没有删除测试、没有放宽断言。

## 7. 浏览器验证矩阵

真实 Chrome 159，服务 `127.0.0.1:25205`，结果在
`work/m2-5-closeout/10d/browser/results-*.json`。

| 场景 | 结果 | 覆盖 |
| --- | --- | --- |
| `studio`（1920×1080 组合流程） | 58 通过 / 0 失败 / 8 未自动化 | 含 `basic.connection-control`、`subgraph.inner-layout-persist`、`audio.monitor-lr`，三项本轮由失败转为通过 |
| `ui`（1366×768 视觉与交互） | 17 通过 / 0 失败 / 2 人工 | 含 `ui.output-node-1366`、`ui.output-node-1920`、`ui.node-drop-position`、`ui.wire-interaction` |
| `wire` | 13 / 13 | 音频/控制/事件连线选中与删除、撤销重做、右键菜单、Esc 与空白取消、缩放后命中、输入框焦点保护、保存重开 |
| `definition-layout` | 7 / 7 | 拖动内部节点、保存新版本写入布局、重新进入恢复、保存重开保持、WAV 不变 |
| `framing` | 6 / 6 | 新工程取景、1920 缩到 1366、修订不变、手动平移保留、适应画布包含终点卡 |
| `drop` | 4 / 4 | 首次拖放、平移缩放后拖放、保存重开位置 |
| `output-port` | 5 / 5 | 1366/1920 端口命中、缩放到 61% 仍可点、拖线到终点卡设置输出 |

合计 110 项通过、0 失败、0 已知缺陷、10 项未自动化（8 项组合流程限制 + 2 项系统文件对话框）。
截图 11 张在 `work/m2-5-closeout/10d/screenshots/`。

## 8. 修改前后对照

| 项 | 修改前 | 修改后 |
| --- | --- | --- |
| 内部布局 | `definitionLayouts` 为空，重进回网格 | 写入 `id@version` 键，重进与重开都保持 |
| 连线删除 | 无法点击 | 点击选中、Delete/右键删除、撤销重做可用 |
| 控制连线（1920 组合） | 超时，连线未建立 | 通过，`lfo-1.controlOut -> gain-2.modulationIn` |
| OUTPUT 缩窗 | 1366 下 `outputLeft=1152` 越界 | 缩窗后 815–998 在 248–1050 视口内 |
| 拖放落点 | Y 被自动布局覆盖 | 落点与释放点一致（误差 < 1 px） |
| 端口命中 | 命中区 7px、可被标题或相邻端口抢走 | 端口层级最高、命中区 5px、61% 缩放仍可点 |

## 9. 未完成事项

- 系统文件对话框（另存为、打开工程）在本机有 tkinter，点击会弹出阻塞式系统窗口，无法自动化，
  记录为人工验收项；保存与打开通过公开 HTTP 客户端验证。
- 组合流程里 8 项未自动化（时间线增删、声层移动、采样参数、删除全部调用后删定义、多输入输出、
  事件端口、嵌套子图）留给 10e 用独立场景补齐，本轮不把它们计为通过。
- 子图内部采样槽（定义 0.3.0）的编辑仍只在 Studio 侧可用，Python 高层门面不支持，属于既有边界。
- 本轮没有重建原生 DLL，也没有跨平台验证。

## 10. 需要 Tech Leader 评审的决策

1. `metadata.set` 增加 `definitionLayouts`：确认按“已批准字段的实现补齐”处理，或要求先评审再合并
   （提案第 13 节给出回退范围）。
2. 拖放锚点定为指针减去 `(40,20)`：本轮按现有实现记录为契约，若要改成指针即卡片左上角，需要
   同步调整场景与文档。
3. 端口命中区固定在 5px（世界单位）：在 61% 缩放下约 10.6 屏幕像素，若产品要求更大的最小命中区，
   需要提高端口间距或改成屏幕空间命中层。

## 11. 10e 可直接使用的命令

```powershell
# 服务（10d 已用端口与目录，10e 可换自己的目录）
$env:PYTHONPATH = "packages/anae-core/python"
$env:ANAE_SESSIONS_DIR = "work/m2-5-closeout/10e/sessions"
$env:ANAE_API_UI_DIR = "apps/anae-editor/dist"
$env:ANAE_NATIVE_LIBRARY = (Resolve-Path work/m2-5-native-engine/build/anae-native.dll).Path
.venv/Scripts/python.exe -B -m uvicorn app:create_app --factory --app-dir services/anae-api --host 127.0.0.1 --port 25206

# 隔离场景（逐个可跑）
node scripts/browser-verify.mjs --scenario wire --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/wire
node scripts/browser-verify.mjs --scenario definition-layout --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/layout
node scripts/browser-verify.mjs --scenario framing --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/framing
node scripts/browser-verify.mjs --scenario drop --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/drop
node scripts/browser-verify.mjs --scenario output-port --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/ports

# 组合流程与视觉
node scripts/browser-verify.mjs --scenario studio --width 1920 --height 1080 --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/studio
node scripts/browser-verify.mjs --scenario ui --width 1366 --height 768 --base http://127.0.0.1:25206 --out work/m2-5-closeout/10e/ui/visual
```
