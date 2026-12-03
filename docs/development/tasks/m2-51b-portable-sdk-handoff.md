# M2-51b · 从干净工作区复跑 Core／SDK 交接

- **负责人** Developer A，Developer B 审阅交接。
- **前置** [M2-51](m2-51-core-sdk-upgrade-handoff.md)、[M2-50b](m2-50b-subgraph-export-identity.md)。
- **状态** Tech Leader 已在无历史 `work/` 的源码副本独立运行测试、构建和真实后端 WAV 对照。Developer B 审阅待完成。

## 执行交接

- 目前交接文档引用 9 个 `work/` 路径。这些工程和 WAV 在当前工作区存在，Git 中没有它们。把必要输入放到已约定的样例或测试夹具目录，或由一个有文档入口的脚本从仓库数据生成。生成结果可写入空的临时目录。源码、依赖和复跑步骤要能随提交拿到。 [路径核对](../../../work/tech-leader-m2-49-51/handoff-paths.json)
- 交付最小的普通工程、带采样与子图的 v4 试验工程、两份自制子图复用的样例。只使用生成或已授权素材。交接指南记录启动方式、试听步骤和真实 WAV 比对方法。
- 用同一份 SDK 命令样例复跑两条路径：真实 Core＋本地测试渲染器，以及浏览器的真实 Web Audio 适配器。比较模块发现、提交事件、锁定、旧修订错误。真实路径输出 WAV，测试替身明确标注。可复用本轮验收脚本和证据，移除硬编码旧项目位置的依赖。
- 在没有历史 `work/` 的干净副本运行定向测试、全套测试、契约、类型检查和编辑器构建。说明哪些样例属于 v4 隔离验证，并写明 Developer B 的复跑入口和 Agent 开工条件。范围为测试、夹具、脚本和交接文档，公共接口沿用现状。

## 2026-12-03 · 可移植交接记录

### 仓库夹具

- 新增 [`tests/fixtures/handoff/`](../../../tests/fixtures/handoff/)：
  - 手动两层工程与 48,044 字节 WAV；
  - v4 两子图＋顶层内嵌采样工程与 96,044 字节 WAV；
  - 两份不同 ID 的自制子图定义、多定义工程与 96,044 字节 WAV。
- 全部由本仓库编辑器或测试生成；`quiet-tone.wav` 为 440 Hz、0.5 秒、峰值约 0.12 的 PCM16，无第三方素材。每个文件的 SHA-256 和来源写入夹具 README。
- 交接文档的 9 个 `work/` 链接已替换为夹具或任务卡；当前文档不再依赖历史工作区。

### 干净副本复跑

- 复制仓库到无 `work/` 的目录，链接 `node_modules`：
  - 定向 SDK／封装／迁移测试 14 项通过；
  - 全套 335 项 TypeScript 通过；
  - 契约 11 项、契约类型检查和编辑器构建通过。
- 在干净副本启动 5174 开发服务器，运行 [`tests/fixtures/handoff/real-render.mjs`](../../../tests/fixtures/handoff/real-render.mjs)：
  - v4 隔离页导出 96,044 字节、`875de0c8…`，与 `v4-reference.wav` 逐字节相同；
  - 默认编辑器打开手动工程导出 48,044 字节、`3f5aa9dd…`，与 `manual-reference.wav` 逐字节相同。
- 同一份 Node 测试使用真实 Core 与测试替身；浏览器脚本使用真实 Web Audio 后端。测试替身产物标记为 fixture，不作为听感证据。

### Developer B 入口

- 按 [`core-sdk-handoff.md`](../../development/core-sdk-handoff.md) 的“Developer B 验收步骤”运行：干净副本测试、真实后端 WAV 对照、三份夹具打开与试听、公共接口和 v4 隔离状态核对。
- v4 仍是隔离页，正式入口待审批；Agent 真实模型和服务不在本项。

### 已知问题

- `real-render.mjs` 需要已运行的开发服务器和 Chrome CDP；它不负责启动浏览器。
- 夹具 WAV 是 48 kHz 双声道，固定时长来自工程包络；测试替身只产出 fixture 标识，不生成音频。
- 干净副本使用原仓库的 `node_modules` 链接，未单独安装依赖；依赖锁文件随仓库提供。
