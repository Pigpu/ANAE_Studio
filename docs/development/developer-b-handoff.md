# Developer B 交接单

本轮任务是 [SK-020 · Studio 与 Mock 切片](tasks/sk-020-studio-mock.md)。请先和 A 共同评审契约，把约定的基线提交记到任务卡。评审通过后，从该提交开独立分支，先让 Vue 3 + Vite + TypeScript 页面读取 Mock 中的一个工程、修改一个频率参数并呈现一次提交结果。再加可重放任务流，验证成功、冲突、取消。

## 只需先读这几份

1. [AGENTS.md](../../AGENTS.md) 和 [Studio 局部 AGENTS.md](../../apps/studio/AGENTS.md)说明工作规则与目录边界。
2. [SK-020 任务卡](tasks/sk-020-studio-mock.md)说明改动范围和验收条件。
3. [公共契约](../contracts/README.md)和 [TypeScript 类型](../../packages/contracts/src/index.ts)说明如何读取、编辑和订阅。
4. [tone-session 示例](../contracts/examples/tone-session.json)提供初始工程、已提交工程、命令和事件序列。

## 分工与验收

- B 在 `apps/studio/`、`packages/mock-runtime/` 和本任务的 UI/Mock 测试中工作。应用入口注入公共 `Runtime`，页面读取和提交都通过公共接口。A 在核心、SDK 和渲染器路径验证真实实现。
- 验收用一条短流程。页面独立启动，能看到初始图，用 SDK 修改一个参数，收到 `graph.committed` 后显示新值和修订号。任务区能重放演示事件、标明演示来源、从已处理的序号恢复，并清楚展示冲突和取消。
- 如果需要增改共享字段，先带上场景和最小示例同步给 A，双方评审后在独立契约 PR 更新 Schema、类型和示例。其余 UI 工作可继续基于已确认的字段推进。

## 可直接发给 B 或他的 Coding Agent

> 请负责 SK-020。先读根目录和 Studio 的 AGENTS.md，再读任务卡、公共契约及 tone-session.json。与 A 确认同一个基线提交后，在独立分支开发。首个小 PR 只做可独立启动的 Mock 界面、显示一张示例图、通过公共 AudioEngine 改一个频率参数并显示提交结果。下一小步加成功、冲突和取消的事件回放。使用公共 Runtime 接口，改动范围以任务卡为准。交付时附启动命令、实际测试结果和人工验收步骤。
