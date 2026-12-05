# 开发任务与交接

[六阶段路线图](../../ROADMAP.md) 是排期入口，包含制作内容、时间、依赖和通过条件。[当前状态](../../STATUS.md) 记录已经证实的能力和卡点。旧任务编号及历史证据见 [历史任务索引](history.md)，各任务卡保留原路径。

## 当前顺序

### 当前验收组

| 顺序 | 交付 | 谁来确认 | 通过条件 |
| --- | --- | --- | --- |
| **现在** | 一份五秒、可重开的普通入口洗衣机工程，附生成版和手工参考 WAV。 | Programmer 实施，Tech Leader 核对工程和 WAV，Developer B 协助盲听，项目负责人确认声音。 | 关闭洗衣机配方，在中段和尾段都能听出持续翻滚。水声和电机不能盖住翻滚。一次应用、撤销和重开都通过。 |
| **第一份通过后** | 复验另一种机械声、少量重复生成和已有局部编辑。 | Programmer、Tech Leader | 同一个结构能用于陌生例子。记录每次真实结果、用量和耗时，已有局部编辑回归通过。 |
| **可并行** | Developer B 试用已验证的编辑器，准备正式 Studio Mock，按步骤记录问题。 | Developer B | 可以独立重开并试用示例，清楚区分模拟和真实结果。正式接入使用共同确认的交接版本。 |

当前产品里程碑为 **M3 Text Agent**。沿用已有工作单 [M4-08e](m4-08e-plan-driven-generation.md#当前工作单) 和工程与 WAV 验收卡 [M4-08d](m4-08d-mechanical-sound-acceptance.md)。M5 可并行准备 Studio，M3 的其它声音等当前交付通过后再领。

## 按阶段查任务

| 阶段 | 执行入口 | 详细记录 |
| --- | --- | --- |
| M1 · ANAE Core | [模块发现](m2-01-module-discovery.md) · [引擎接线与试听](m2-02-graph-wiring.md) · [WAV 导出](m1-01-wav-export.md) | [基础里程碑](history.md#基础里程碑明细) |
| M2 · SoundGraph IR | [SoundGraph 规范](../../contracts/soundgraph.md) · [执行计划](m2-44-editor-compiled-render-entry.md) · [v4 接入评审](m2-52-formal-project-editor-entry.md) | [图升级](history.md#soundgraph-升级任务) |
| M3 · Text Agent | [当前工作单](m4-08e-plan-driven-generation.md#当前工作单) · [真实音频](m4-08d-mechanical-sound-acceptance.md) · [Agent 结构](../agent-current-flow.md) | [Agent 原型](history.md#anae-agent-原型) · [Agent SDK](history.md#agent-sdk声音程序复用与交付) · [评价与交接旧卡](history.md#advanced-与原型交接) |
| M4 · Multimodal Agent | [媒体输入试验](m4-21-multimodal-provider-context.md) · [图片改图](m4-22-image-to-soundgraph.md) · [材质与参考音频](m4-23-material-footstep-variants.md) | [多模态任务](history.md#多模态声音设计) |
| M5 · ANAE Studio、前端页面 | [B 的交接与试用](../developer-b-handoff.md) · [Mock 切片](sk-020-studio-mock.md) · [正式验收](m3-07-studio-acceptance.md) | [Studio 与插件工作台旧卡](history.md#正式-studio-与插件工作台) |
| M6 · 开放生态、ANAE Runtime for Godot/Unity/DAW | [插件契约](../../contracts/plugin-sdk.md) · [快速上手](m6-06-public-docs.md) · [许可和发布](m6-08-release-review.md) | [发布及宿主适配](history.md#开源发布与后续适配) |

## 规划卡与验收

开工前在对应卡写明负责人、要交付的东西、允许改的路径、依赖和验收办法。任务索引只保留阶段和正在做的交付。每轮的证据写回原卡，返修只有产生独立交付时才另开卡。 [双对话流程](../two-chat-workflow.md)

技术验收使用工程和实测 WAV。声音是否可辨认由人工试听记录。测试报告写出命令、结果及失败样本，真实 API、脚本化替身与人工试听分别记录。改公共接口时按原流程审批。 [公共契约](../../contracts/README.md)

```powershell
npm test
python -m unittest discover -s tests/contracts -p 'test_*.py'
node node_modules/typescript/bin/tsc --project packages/contracts/tsconfig.json
npm run build:editor
```

## 旧链接

<a id="编号与交付"></a>
[编号与交付](#规划卡与验收)

<a id="agent-后续验收"></a>
<a id="已验证能力"></a>
<a id="编排和模型设置接续"></a>
[Agent 状态](../../STATUS.md#当前阶段) · [模型与媒体](../agent-orchestration-and-providers.md)

<a id="soundgraph-升级阶段"></a>
<a id="soundgraph-升级任务"></a>
<a id="后续编辑器任务"></a>
<a id="基础节点和工程编辑"></a>
<a id="基础里程碑明细"></a>
[Core 与编辑器历史](history.md#基础里程碑明细)

<a id="anae-agent-原型"></a>
<a id="advanced-与原型交接"></a>
<a id="agent-sdk声音程序复用与交付"></a>
<a id="多模态声音设计"></a>
[Agent、Advanced 与多模态历史](history.md#anae-agent-原型)

<a id="正式-studio-与插件工作台"></a>
<a id="开源发布与后续适配"></a>
[Studio 与发布历史](history.md#正式-studio-与插件工作台)
