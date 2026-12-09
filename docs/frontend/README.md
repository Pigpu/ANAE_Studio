# ANAE Studio Web 前端交接

> 面向将参与 ANAE Studio Web 开发的前端同学。目标是在不接触内部设计/任务档案的前提下，
> 让前端能独立完成画布与交互层，并通过稳定的公共接口与 Python/C++ 音频核心协作。

## 1. 项目是什么

ANAE 是程序化声音设计工具。SoundGraph（JSON 工程）是声音程序的公共表示；编辑器把节点
和连线画出来，把用户操作变成命令，交给后端校验、提交、渲染和分析。当前迁移方向是：

```
Vue Studio（画布/交互）
        │  TypeScript client（packages/anae-api-client）
        ▼
FastAPI 服务（services/anae-api，Python）
        ▼
Python SDK（packages/anae-core/python/anae_sdk）
        ▼
C++ Native Engine（packages/native-engine）—— 离线渲染 WAV
```

浏览器只通过 HTTP 与后端通信；不在浏览器里直接执行未经验证的用户脚本或私接内部实现。
`/web-audio.html` 是旧的 Web Audio 实现，只保留作迁移对照，不是后续开发入口。

## 2. 前端负责的范围

**可以改**（前端 owner）：

- `apps/anae-editor/` 的页面、组件、样式与交互（普通首页 `/`）；
- `packages/anae-api-client/` 的 TypeScript HTTP 客户端及其测试；
- `tests/anae-editor/` 中与 Studio 前端相关的测试；
- 新画的节点/连线/面板/弹窗/快捷键/布局/可访问性等 UI。

**只读或需要后端评审**：

- `docs/contracts/`（SoundGraph、命令、错误对象、HTTP 契约是公共契约，改动需要评审）；
- `packages/contracts/`、`packages/soundgraph/`（公共类型和工程校验，修改需 A/Tech Lead 评审）；
- `services/`、`packages/anae-core/python/`、`packages/native-engine/`（后端/音频核心，前端不改）；
- `docs/ARCHITECTURE.md`、`docs/contracts/*`：需要更新时先提 issue/PR 说明。

前端不接触私有任务卡、设计稿原件和内部证据目录；这些不进公共仓库。

## 3. 已有代码与“可参考实现”

当前普通首页 `apps/anae-editor/index.html` 加载 `src/migration/`，是一个**功能演示画布**：
新建普通工程、打开 plain/combined 工程、参数编辑、保存/重开、试听/停止、导出 WAV、
事件流和冲突刷新。它覆盖了 API 接入方式，但界面是简版，产品视觉/完整交互由前端接手。

`packages/anae-api-client/src/index.ts` 是应该直接复用的 client：类型化、无第三方运行时依赖，
覆盖 health/modules/projects/graph/events/commands/edits/undo/save/render/preview/analyze/close。

## 4. 本地怎么跑

```powershell
# 1) 前端依赖与类型检查
npm install
npm.cmd run build:editor        # vue-tsc + vite build；产物在 apps/anae-editor/dist
npm.cmd test                    # Node 测试（含前端/client 测试）

# 2) 后端服务（需要 Python 3.12 + FastAPI 依赖）
python -m pip install -r services/anae-api/requirements.txt
$env:PYTHONPATH = "packages/anae-core/python"
$env:ANAE_SESSIONS_DIR = "work/anae-studio-sessions"   # 任意可写目录
$env:ANAE_API_UI_DIR = "apps/anae-editor/dist"         # 让服务同时托管构建后的页面
python -B -m uvicorn app:create_app --factory --app-dir services/anae-api --host 127.0.0.1 --port 5199
```

打开 `http://127.0.0.1:5199/`。不设置 `ANAE_API_UI_DIR` 时，API 只提供 JSON/WAV，可用
`npm run dev:editor` 启动 Vite 开发页并通过 `?api=http://127.0.0.1:5199/api/anae/v1` 指向服务。

后端渲染需要 `anae-native.dll`；它由 `packages/native-engine/build.ps1` 构建（需要固定版本
Zig/miniaudio，具体见 `packages/native-engine/README.md`）。前端日常开发可以只运行 API 和
已构建 DLL 的服务；没有 DLL 时查询、编辑、保存仍可用，渲染/试听会报 `INTERNAL`。

## 5. 必须遵守的 UI 行为

- **用户手势播放**：试听只能由用户点击触发；默认音量 0.2；停止、切换工程和离开页面要使
  正在等待的试听请求失效，迟到的 WAV 不得再 `play()`、挂音源或改写停止状态（当前实现是
  `MigrationApp.vue` 的 `previewGeneration` 模式，可参考或复用）。
- **Revision**：界面显示 `graphRevision`；每次成功编辑后从响应/事件更新。过期
  `expectedRevision` 返回 409，页面应提示刷新并重新取 graph，不要自动无限重试。
- **失败**：失败命令不改变工程；错误对象是 `{code, message[, path]}`，显示可读提示。
- **事件**：`GET /events?after=cursor` 返回事件页与 `lastSequence`；用返回的 `lastSequence`
  作为下一游标，空页保持原游标。切换工程/重开后游标重置为 0。
- **WAV**：预览/导出走 `audio/wav` 响应；导出页面应校验 `X-ANAE-Wav-Sha256` 与界面展示的
  修订一致；不要把 WAV 数组塞进 JSON。
- **不可变对象**：graph/revision 来自服务端，前端不要自行递增 revision 或伪造回执。
- **无音频设备假设**：服务只返回 WAV；播放/音量/设备由浏览器负责。

## 6. 当前能力边界（2026-12）

- **DSP 节点**：C++ 原生引擎实现了 **28 个版本定义 / 27 个模块 ID**：原本 Studio 的
  24 个内建模块 ID 全部实现且可加载（`sample-player` 有 0.1.0/0.2.0 两个版本），另有
  triangle/square/sawtooth 三个随附波形插件。生产模块目录在
  `packages/anae-core/python/anae_sdk/module-catalog.json`（28 条），服务 `/modules` 返回它。
- 但当前**普通首页的调色板是演示用 3 个模块**（sine/gain/delay）；把全部节点接入画布、
  完成分类/搜索/节点参数表单/端口校验，是前端接下来的工作。旧的 `/web-audio.html` 仍带
  原有 24 个 Web Audio 节点，但它不是 C++ 管线，只作对照。
- 子图、公开参数、时间线事件、内嵌采样工程已有 API 和演示页支持；更完整的子图编辑体验待
  前端与后端一起设计。
- 事件流当前是轮询；SSE/WebSocket 是预留方向，接口层应留出可替换的订阅抽象。
- Agent 面板、协同编辑、插件市场属于后续里程碑，前端先保留布局/状态接口。

## 7. 交付与协作流程

1. 从公共仓库 fork，基于 `main` 建分支：`studio/<short-feature>`。
2. 每次 PR 保持小而可审查；至少包含：截图/说明、`npm.cmd test`、`npm.cmd run build:editor`、
   相关 client 测试；涉及接口的 PR 附 curl/浏览器复现步骤。
3. 不修改后端/公共契约；需要新字段或端点时，先提 issue，由后端更新契约并评审，前端再消费。
4. 不使用内部设计稿/任务卡原文；公共仓库只放实现、公共契约和本交接文档。
5. PR 由前端 owner 自查 + 后端/架构 reviewer 各一人通过后合并；禁止直接 push `main`。
6. 不提交密钥、私有素材、`.env`、DLL/构建产物、内部证据目录。

## 8. 建议的代码结构（前端可以重构）

- `src/studio/`：页面壳、菜单、面板、状态管理；`src/canvas/`：画布、节点、连线、选择/框选；
  `src/panels/`：属性、模块目录、事件、工程文件；
- `packages/anae-api-client`：HTTP 适配层，不要在其他组件里散落 `fetch`；
- 状态与后端 revision 对齐：单一 project state store，所有 mutation 经 client；
- 事件订阅抽象（轮询 → 未来 SSE/WS 不改组件）；
- 模块目录动态渲染（不要硬编码 24/28 个节点表单）；
- 渲染/试听/导出共用一个“请求/取消/失效”生命周期，方便以后加协作与流式。

## 9. 交接文档清单

公共仓库：

- `README.md`、`docs/ARCHITECTURE.md`：项目与架构总览；
- `docs/contracts/README.md`、`soundgraph.md`、`core-sdk.md`、`plugin-sdk.md`：
  SoundGraph、SDK 与插件契约；
- `docs/contracts/anae-0.2.0.schema.json`：工程/命令/事件的 JSON Schema；
- `docs/contracts/anae-http-api.md`：HTTP API 契约（路由、错误码、修订、事件游标、WAV）；
- `packages/anae-api-client/`：前端使用的 TypeScript 客户端；
- `apps/anae-editor/src/migration/`：可运行的画布演示实现（可参考，不必保留视觉）；
- `services/anae-api/README.md`：服务启动与健康检查；
- 本文件：范围、协作方式、行为约束与未来接口。

## 10. 验收前自检

- `npm.cmd test`、`npm.cmd run build:editor` 通过，无 TypeScript 错误；
- 从 `/` 完成：新建 → 编辑 → 保存 → 重开 → 试听 → 停止 → 导出；
- 冲突：外部推进 revision 后编辑，界面提示刷新且不自动重试；
- 事件：游标连续、空页不跳号；试听在请求在途时停止不播放；
- 页面导出的 WAV 与同一 revision 的 `/render/metadata`（或 SDK 渲染）sha 一致。

有问题时，在公共仓库开 issue 或直接联系后端/架构负责人；不要把私有设计文档上传到 GitHub。
