# Core／SDK 升级交接

2026-12-03。适用基线：`feat/m2-editor-checkpoints` 的 `f778259` 加本轮未提交改动。正式 v4 工程格式仍是提案，默认编辑器未接入。

独立验收确认 SDK 流程可运行。M2-51b 起样例已移入仓库测试夹具，不再依赖当前工作区的 `work/`；多份用户子图共存见 [M2-50b](tasks/m2-50b-subgraph-export-identity.md)。 [可移植夹具](../../tests/fixtures/handoff/README.md)

## 一条可复跑流程

```powershell
node --test tests/anae-editor/sdk-handoff.test.ts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
```

`tests/anae-editor/sdk-handoff.test.ts` 使用真实 `AnaE Core` 和公共 `createPreviewEngine`，注入本地测试替身渲染器，覆盖：

- `listModules`：发现 `anae.sine@0.1.0`；
- `readGraph`：读取修订 0；
- `apply`：提交 `frequency 440 → 550`，返回修订 1；
- `lastCommit`：读取 `graph.committed`，核对 graph ID、revision 和 operations；
- `render`／`startPreview`：测试替身收到提交后的图；
- 过期修订：`REVISION_CONFLICT`；
- 锁定节点：`LOCKED_SCOPE`。

测试替身只替换音频后端，不替换 Core、图校验、命令和事件路径。真实 Web Audio 适配器的成功、锁定与过期行为由现有编辑器／浏览器回归和夹具样例覆盖；两实例隔离见 [M2-42](tasks/m2-42-plan-render-isolation.md) 与 [M2-46](tasks/m2-46-candidate-project-subgraphs.md)。

## 十项验收登记

| # | 验收项 | 状态 | 可运行证据 |
| --- | --- | --- | --- |
| 1 | 构建有效基础 DSP 图 | 已验证 | [`manual-project.soundgraph`](../../tests/fixtures/handoff/manual-project.soundgraph)、编辑器和 SDK 测试。 |
| 2 | 实际渲染 WAV | 已验证 | M2-31 48 kHz／双声道 12,000 帧 `3f5aa9dd…`；M2-49 v4 24,000 帧。 |
| 3 | 封装复合子图 | 已验证（试用） | M2-50 从选区导出 `anae.subgraph.user-custom@0.1.0`。 |
| 4 | 两个公开参数 | 已验证（试用） | M2-50 定义公开 `frequency`／`ratio`；M2-27 公开 `pitchHz`／`intensity`。 |
| 5 | 在另一图复用 | 已验证（试用） | M2-50 第二份工程导入并放置两份实例。 |
| 6 | 参数真实改变声音 | 已验证 | M2-50 A 左声道变化、B 右声道逐样本不变；M2-27b 同类对照。 |
| 7 | 两实例状态隔离 | 已验证 | M2-42 交错／停止一路；M2-46 两份实例与手动图 WAV 相同。 |
| 8 | 保存重开保持语义 | 已验证（v3／v4 隔离） | M2-49 v4 两子图加顶层采样重开；M2-50 自定义子图重开。 |
| 9 | 旧工程可用 | 已验证 | M2-49 重新打开 v1／v2／v3 并对照 WAV；M2-35 旧版基线。 |
| 10 | 自动检查通过 | 已验证 | 335 项 TypeScript、11 项契约、11 项 CLAP、类型检查、编辑器／CLAP 构建。 |

## 样例与 WAV

- 手动两层工程：[`manual-project.soundgraph`](../../tests/fixtures/handoff/manual-project.soundgraph)、[`manual-reference.wav`](../../tests/fixtures/handoff/manual-reference.wav)。
- v4 子图＋内嵌采样：[`v4-pilot.soundgraph.json`](../../tests/fixtures/handoff/v4-pilot.soundgraph.json)、[`v4-reference.wav`](../../tests/fixtures/handoff/v4-reference.wav)。
- 自制子图：[`definition-220.subgraph.json`](../../tests/fixtures/handoff/definition-220.subgraph.json)、[`definition-330.subgraph.json`](../../tests/fixtures/handoff/definition-330.subgraph.json)、[`multi-project.soundgraph`](../../tests/fixtures/handoff/multi-project.soundgraph)、[`multi-reference.wav`](../../tests/fixtures/handoff/multi-reference.wav)。
- 两实例与隔离依据：[M2-46](tasks/m2-46-candidate-project-subgraphs.md)、[M2-42](tasks/m2-42-plan-render-isolation.md)。

## 可移植夹具与开发环境复跑

- 仓库夹具：[`tests/fixtures/handoff/`](../../tests/fixtures/handoff/)，包含手动工程、v4 子图＋内嵌采样工程、两份自制子图定义、多定义工程及对应 WAV。来源和 SHA-256 见 [`README`](../../tests/fixtures/handoff/README.md)。
- 真实 Web Audio 后端复跑（需要开发服务器和 Chrome CDP）：

```powershell
$env:ANAE_BASE_URL = "http://127.0.0.1:5173"
$env:ANAE_CDP_PORT = "9223"
node tests/fixtures/handoff/real-render.mjs
```

  脚本打开 v4 隔离页和默认编辑器夹具，分别导出 48 kHz WAV，与 `v4-reference.wav`、`manual-reference.wav` 逐字节比对。只读夹具和本机 Chrome；不依赖历史 `work/`。

- 干净副本验证：复制仓库但不带 `work/`，链接 `node_modules`，运行 `npm.cmd test`、契约、类型检查和构建；本机结果为 335 项 TypeScript、11 项契约通过。真实后端在上述 5174 端口的干净副本上导出 `875de0c8…` 和 `3f5aa9dd…`，与夹具一致。

## Developer B 验收步骤

1. 在无历史 `work/` 的副本中按上方命令运行 Node 测试、契约测试、类型检查和构建。
2. 启动开发服务器，运行 `tests/fixtures/handoff/real-render.mjs`，确认两个 WAV 与夹具逐字节一致。
3. 打开 `tests/fixtures/handoff/README.md`，核对素材全部由本仓库生成、无第三方版权素材。
4. 用默认编辑器打开 `manual-project.soundgraph`，用 `?trial=subgraph` 打开 `multi-project.soundgraph`，用隔离页打开 `v4-pilot.soundgraph.json`，确认打开、试听和导出路径。
5. 检查公共 SoundGraph 0.2.0、SDK 方法名和默认入口未变；v4 仅在隔离页，正式接入仍待审批。
6. 将发现记录在对应任务卡；真实 Agent 模型不在本次验收范围。

## 兼容与格式状态

- 公共 SoundGraph 0.2.0、命令、事件和 SDK 方法名未变。
- v1／v2 普通工程走现有 `parseProject`；v3 试用候选只从 `?trial=subgraph` 读取。
- v4 `anae-project`／`fileVersion: 4` 只在隔离试运行页和只读迁移测试中使用，默认编辑器未接入，项目负责人和 Developer B 未批准。
- v4 首版拒绝子图定义内部采样节点；顶层采样节点和绑定继续按普通工程规则工作。
- 子图定义首版零外部输入、单音频输出、同层、两个公开数值参数，不含采样／嵌套／事件依赖。

## 未验证与待确认

- 正式 v4 版本号、字段命名、Studio 兼容性和迁移按钮待评审。
- Agent 真实模型、Agent Runtime、ExecutionEventSource 和 DAW 适配器未接入。
- 两实例隔离依据包含既有浏览器 WAV 和计划测试，但没有在 Agent 服务层重复执行。
- 主观听感由项目负责人确认；本轮只提供频率、峰值、边距和逐字节对照。
- 正式公共契约若调整，需要单列调用方、迁移方法和审批；本轮未改公共契约。

## Agent 开工前检查清单

- [ ] 从 `docs/development/soundgraph-upgrade.md` 的十项表确认没有新的未关闭返修。
- [ ] 运行 `npm.cmd test`、契约检查、契约类型检查和编辑器构建。
- [ ] 用当前默认入口打开 [`manual-project.soundgraph`](../../tests/fixtures/handoff/manual-project.soundgraph)，试听并导出 WAV。
- [ ] 用 `?trial=subgraph` 打开 v3 样例，确认两实例调参、锁定、撤销和保存重开。
- [ ] 用 v4 隔离页打开 v4 样例，确认两子图调用和一个顶层采样绑定；不要把它当默认入口。
- [ ] 确认公共 SDK 仍是 0.2.0，正式格式未批准，Agent 不依赖 v4 包装。
- [ ] 读取 `lastCommit` 事件而不是轮询 UI；过期修订和锁定分别处理。
- [ ] 真实模型接入前另开任务，不在本轮 SDK 交接中接入。
