# Developer B 交接单

<a id="from-main-deploy"></a>

## 从试用基线部署编辑器

从 `cks-aoba/ANAE_Studio` 创建独立副本。旧版浏览器试用的已核对提交为 `13c0d32ed2a4c68353d3ad2499775a65410c5678`，按本次交接指定的提交复验。在仓库根目录使用 Node.js 24 执行：

```text
npm ci
npm run dev:editor
```

打开 [本地编辑器](http://127.0.0.1:5173/) 做开发版复验。部署时执行 `npm run build:editor`，将 `apps/anae-editor/dist` 作为站点的静态文件目录。部署在站点根路径下，从首页进入编辑器。当前默认画布及模拟 Agent 草稿在浏览器内运行，静态站点无需配置模型密钥或 Agent 后端。

建议从以下四个操作核对部署体验：

1. 在「添加模块」内滚到底，拖最后一个模块到画布。画布和工具栏应留在原位置。再试一次点击模块后点画布放置、接线及缩放。
2. 打开 [两层旧工程](../../tests/fixtures/handoff/manual-project.soundgraph)，试听并导出 48 kHz 立体声 WAV。对照 [参考 WAV](../../tests/fixtures/handoff/manual-reference.wav)。再导入一份可再分发的 WAV，保存并换会话重开。
3. 用 `?trial=subgraph` 打开 [子图工程](../../tests/fixtures/handoff/multi-project.soundgraph)，调一个实例、保存并重开。正式 v4 文件仍由独立评审推进。
4. 在普通画布点「Agent 草稿」，按生成、试听、丢弃和应用各走一遍。应用后撤销一次，确认原图和声音恢复。界面会标注模拟建议，真实 API 的试用由 A 在后端工作区另外验收。

记录用到的提交、浏览器、窗口大小、复现步骤、预期和实际表现；音频问题附可重开的工程与 WAV。此次是编辑器部署体验，Studio 正式接入按下方交接条件推进。

**正式接入条件**由 A、B 核对可运行提交、公共接口和样例后，按 [M5-03](tasks/plan/m5-studio.md#m5-03--接入真实引擎与节点画布) 接入真实引擎，Text Agent 按 [M5-05](tasks/plan/m5-studio.md#m5-05--agent-对话草稿与反馈) 接入。Developer B 可以提前做 [M5-02 Mock](tasks/plan/m5-studio.md#m5-02--独立工作台与-mock)。

## 只需先读这几份

1. [AGENTS.md](../../AGENTS.md) 和 [Studio 局部 AGENTS.md](../../apps/studio/AGENTS.md)说明工作规则与目录边界。
2. [M5-02 任务节](tasks/plan/m5-studio.md#m5-02--独立工作台与-mock)说明改动范围和验收条件。
3. [公共契约](../contracts/README.md)和 [TypeScript 类型](../../packages/contracts/src/index.ts)说明如何读取、编辑和订阅。
4. [契约示例](../contracts/README.md)提供初始工程、已提交工程、命令和事件序列。按交接基线选取随附的版本。

## 分工与验收

- B 从交接的 ANAE 编辑器复验手动编辑和 Agent 流程，再在 `apps/studio/` 做正式界面。交接包包括可运行的基线提交、启动命令、公共 SDK 与 Runtime 版本、可重开的工程、示例事件和回归结果。
- B 在 `apps/studio/`、`packages/mock-runtime/` 和本任务的 UI/Mock 测试中工作。应用入口注入公共 `Runtime`，页面读取和提交都通过公共接口。A 在核心、SDK 和渲染器路径验证真实实现。
- 验收用一条短流程。页面独立启动，能看到初始图，用 SDK 修改一个参数，收到 `graph.committed` 后显示新值和修订号。任务区能重放演示事件、标明演示来源、从已处理的序号恢复，并清楚展示冲突和取消。
- 如果需要增改共享字段，先带上场景和最小示例同步给 A。双方评审后在同一 PR 更新 Schema、类型、示例、契约测试和文档。破坏性变更附版本、影响和迁移步骤。其余 UI 工作可继续基于已确认的字段推进。

## 可直接发给 B 或他的 Coding Agent

> 请按 M5-02 准备独立工作台与 Mock。先读根目录和 Studio 的 AGENTS.md，再读任务卡、公共契约及 tone-session.json。与 A 确认同一个基线提交后，在独立分支开发。可独立启动的 Mock 界面需显示一张示例图，通过公共 AudioEngine 改一个频率参数并显示提交结果，支持成功、冲突和取消的事件回放。使用公共 Runtime 接口，改动范围以任务卡为准。交付时附启动命令、实际测试结果和人工验收步骤。
