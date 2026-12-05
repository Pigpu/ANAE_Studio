# 开发任务

## 当前顺序

### 当前验收组

**只领 [M3-04 · 持续五秒的滚筒洗衣机声](plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声)。** 关掉专用配方，普通入口要产出一份可重开的工程。生成版和手工参考都导出五秒 WAV。项目负责人试听确认中段和尾段都能听出翻滚。

第一份声音通过后，再做 [M3-05 · 陌生声音复验](plan/m3-text-agent.md#m3-05--验证质量能推广到陌生声音)。Developer B 可以并行准备 [M5-02 · 独立工作台与 Mock](plan/m5-studio.md#m5-02--独立工作台与-mock)。

## 按阶段领任务

| 里程碑 | 编号 | 第一步与验收终点 |
| --- | --- | --- |
| [M1 · ANAE Core](plan/m1-core.md) | [M1-01](plan/m1-core.md#m1-01--播放和停止一个声音) · [M1-02](plan/m1-core.md#m1-02--注册和发现音频节点) · [M1-03](plan/m1-core.md#m1-03--编辑事务修订与锁定) · [M1-04](plan/m1-core.md#m1-04--基础合成处理与混音) · [M1-05](plan/m1-core.md#m1-05--实时试听与离线-wav) | 从一个声源的播放、停止开始，到经 SDK 接线、改参并导出 WAV。 |
| [M2 · SoundGraph IR](plan/m2-soundgraph-ir.md) | [M2-01](plan/m2-soundgraph-ir.md#m2-01--固定图的版本与兼容读取) · [M2-02](plan/m2-soundgraph-ir.md#m2-02--表达时间线调制与公开参数) · [M2-03](plan/m2-soundgraph-ir.md#m2-03--编译声音图并接入默认渲染) · [M2-04](plan/m2-soundgraph-ir.md#m2-04--复用子图与独立实例) · [M2-05](plan/m2-soundgraph-ir.md#m2-05--正式工程格式与迁移) | 先固定图契约与旧图读取，再验执行计划、子图和正式保存。 |
| [M3 · Text Agent](plan/m3-text-agent.md) | [M3-01](plan/m3-text-agent.md#m3-01--真实文本接口与模型设置) · [M3-02](plan/m3-text-agent.md#m3-02--设计计划进入受限建图) · [M3-03](plan/m3-text-agent.md#m3-03--草稿渲染和确认应用) · [M3-04](plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声) · [M3-05](plan/m3-text-agent.md#m3-05--验证质量能推广到陌生声音) · [M3-06](plan/m3-text-agent.md#m3-06--多轮局部修改与保护) · [M3-07](plan/m3-text-agent.md#m3-07--实际音频评价与有限优化) | 从真实文本请求到可编辑草稿，再验声音质量、陌生提示和局部修改。 |
| [M4 · Multimodal Agent](plan/m4-multimodal-agent.md) | [M4-01](plan/m4-multimodal-agent.md#m4-01--核对媒体契约和供应商能力) · [M4-02](plan/m4-multimodal-agent.md#m4-02--图片引导生成和局部改图) · [M4-03](plan/m4-multimodal-agent.md#m4-03--参考音频引导声音设计) · [M4-04](plan/m4-multimodal-agent.md#m4-04--组合输入与材质变体) · [M4-05](plan/m4-multimodal-agent.md#m4-05--视频输入可行性) | 先验图片和参考音频的真实接口，再做组合输入和视频试验。 |
| [M5 · ANAE Studio、前端页面](plan/m5-studio.md) | [M5-01](plan/m5-studio.md#m5-01--用户入口和快速上手页面) · [M5-02](plan/m5-studio.md#m5-02--独立工作台与-mock) · [M5-03](plan/m5-studio.md#m5-03--接入真实引擎与节点画布) · [M5-04](plan/m5-studio.md#m5-04--工程保存重开和导出) · [M5-05](plan/m5-studio.md#m5-05--agent-对话草稿与反馈) · [M5-06](plan/m5-studio.md#m5-06--正式工作台验收) | 从用户入口和 Mock 界面开始，到正式页面接入手动和 Agent 工作流。 |
| [M6 · 开放生态与宿主 Runtime](plan/m6-ecosystem-runtime.md) | [M6-01](plan/m6-ecosystem-runtime.md#m6-01--定义可携带资产和宿主运行时) · [M6-02](plan/m6-ecosystem-runtime.md#m6-02--godot-运行时样例) · [M6-03](plan/m6-ecosystem-runtime.md#m6-03--unity-运行时样例) · [M6-04](plan/m6-ecosystem-runtime.md#m6-04--daw-运行与交换样例) · [M6-05](plan/m6-ecosystem-runtime.md#m6-05--开放插件和声音资产示例) · [M6-06](plan/m6-ecosystem-runtime.md#m6-06--开放发行候选与文档) · [M6-07](plan/m6-ecosystem-runtime.md#m6-07--批准首个公开版本) | 先定义宿主运行和资产，再分开验收 Godot、Unity、DAW，最后交发布候选。 |

[总路线图](../../ROADMAP.md) · [当前状态](../../STATUS.md) · [完整历史索引](history.md)

## 规划卡与验收

<a id="编号与交付"></a>

开工前核对编号、基线、负责人、依赖和允许改动的路径。每项在对应阶段页有独立任务节。新一轮交接使用这里的编号和链接。碰到旧提交里的同号任务，按原路径到历史索引查证。 [双对话流程](../two-chat-workflow.md)

交付时记实际命令、结果和未过关项。替身测试、真实 API 和人工试听分别记。改公共接口按原流程审批。 [公共契约](../../contracts/README.md)

```powershell
npm test
python -m unittest discover -s tests/contracts -p 'test_*.py'
node node_modules/typescript/bin/tsc --project packages/contracts/tsconfig.json
npm run build:editor
```

<a id="agent-后续验收"></a>
<a id="已验证能力"></a>
<a id="编排和模型设置接续"></a>
<a id="soundgraph-升级阶段"></a>
<a id="soundgraph-升级任务"></a>
<a id="后续编辑器任务"></a>
<a id="基础节点和工程编辑"></a>
<a id="基础里程碑明细"></a>
<a id="anae-agent-原型"></a>
<a id="advanced-与原型交接"></a>
<a id="agent-sdk声音程序复用与交付"></a>
<a id="多模态声音设计"></a>
<a id="正式-studio-与插件工作台"></a>
<a id="开源发布与后续适配"></a>
