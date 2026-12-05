# ANAE 开发任务

## 当前验收组

**现在做 [M3-04 五秒洗衣机声](plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声)。** 关掉专用配方，生成一份可重开的五秒工程。盲听时，中段和尾段都能认出翻滚。预计 1–3 个工作日，人工试听另约。

Developer B 可以并行做 [M5-02 Studio 模拟工作台](plan/m5-studio.md#m5-02--独立工作台与-mock)。

## M1 至 M6 任务表

A 负责引擎和 Agent，B 负责正式前端与试用。点击任务名看执行卡，点击「明细」看原任务和验收记录。

| 任务 | 交付与验收 | 前置 | 分工 | 状态 |
| --- | --- | --- | --- | --- |
| **M1 · ANAE Core** |  |  |  |  |
| [M1-01 声音播放与停止](plan/m1-core.md#m1-01--播放和停止一个声音) · [明细](task-details.md#m1-01) | 能播放纯音和扫频，停播或重播时旧声音退出。 | — | A | 已复验 |
| [M1-02 音频节点注册](plan/m1-core.md#m1-02--注册和发现音频节点) · [明细](task-details.md#m1-02) | 能查到节点版本、端口和参数，并接线发声。 | M1-01 | A | 已复验 |
| [M1-03 工程修改与锁定](plan/m1-core.md#m1-03--编辑事务修订与锁定) · [明细](task-details.md#m1-03) | 合法修改只提交一次，锁定、越界或过期的修改被拒绝。 | M1-02 | A | 已复验 |
| [M1-04 合成、处理与混音](plan/m1-core.md#m1-04--基础合成处理与混音) · [明细](task-details.md#m1-04) | 两路声音可混音，关闭一路后输出正确，固定种子的噪声可复跑。 | M1-02、M1-03 | A | 已复验 |
| [M1-05 试听与 WAV 导出](plan/m1-core.md#m1-05--实时试听与离线-wav) · [明细](task-details.md#m1-05) | 同一工程可试听和导出，核对 WAV 时长、声道和峰值。 | M1-03、M1-04 | A | 已复验 |
| **M2 · SoundGraph IR** |  |  |  |  |
| [M2-01 图版本与兼容读取](plan/m2-soundgraph-ir.md#m2-01--固定图的版本与兼容读取) · [明细](task-details.md#m2-01) | 旧图能打开并渲染，未知版本和损坏文件有明确提示。 | M1-03 | A，B 复核 | 0.2.0 已实施 |
| [M2-02 时间线与参数调制](plan/m2-soundgraph-ir.md#m2-02--表达时间线调制与公开参数) · [明细](task-details.md#m2-02) | 事件、包络与公开参数按预期改变实际 WAV。 | M2-01 | A，B 复核 | 技术基线已验 |
| [M2-03 声音图编译](plan/m2-soundgraph-ir.md#m2-03--编译声音图并接入默认渲染) · [明细](task-details.md#m2-03) | 默认渲染按执行计划发声，旧工程的 WAV 可对照。 | M1-05、M2-01 | A | 已复验 |
| [M2-04 子图与独立实例](plan/m2-soundgraph-ir.md#m2-04--复用子图与独立实例) · [明细](task-details.md#m2-04) | 同一子图可放两个实例，改一个参数不会串到另一个实例。 | M2-02、M2-03 | A，B 复核 | 隔离试用通过 |
| [M2-05 v4 保存与迁移](plan/m2-soundgraph-ir.md#m2-05--正式工程格式与迁移) · [明细](task-details.md#m2-05) | 普通画布可读写 v4，旧工程和带素材项目仍可重开。 | M2-04、格式审批 | A、B | 待审批 |
| **M3 · Text Agent** |  |  |  |  |
| [M3-01 真实文本接口](plan/m3-text-agent.md#m3-01--真实文本接口与模型设置) · [明细](task-details.md#m3-01) | Qwen 和 DeepSeek 可接收文本并生成结果，面板显示来源和用量。 | M1-03、M2-01 | A | 真实请求已验 |
| [M3-02 计划与受限建图](plan/m3-text-agent.md#m3-02--设计计划进入受限建图) · [明细](task-details.md#m3-02) | 先显示计划，再搭可编辑的图。非法参数或接线会被拒绝。 | M3-01 | A | 正常流程已验 |
| [M3-03 草稿试听与应用](plan/m3-text-agent.md#m3-03--草稿渲染和确认应用) · [明细](task-details.md#m3-03) | 草稿可试听和导出，确认后提交一次，撤销可恢复原图。 | M1-05、M3-02 | A | 主流程已验 |
| [M3-04 五秒洗衣机声](plan/m3-text-agent.md#m3-04--持续五秒的滚筒洗衣机声) · [明细](task-details.md#m3-04) | 关掉专用配方生成可重开的工程，盲听能认出中段和尾段的翻滚。 | M3-02、M3-03 | A，B 听评 | **正在验收** |
| [M3-05 陌生声音复验](plan/m3-text-agent.md#m3-05--验证质量能推广到陌生声音) · [明细](task-details.md#m3-05) | 普通入口生成一种无配方的机械声，交付可重开的图和实际 WAV。 | M3-04 | A | 待前置通过 |
| [M3-06 局部修改与保护](plan/m3-text-agent.md#m3-06--多轮局部修改与保护) · [明细](task-details.md#m3-06) | 追问只改目标参数，锁定层保持原样，五秒导出和撤销通过。 | M3-04 | A | 单个案例已验 |
| [M3-07 声音评价与优化](plan/m3-text-agent.md#m3-07--实际音频评价与有限优化) · [明细](task-details.md#m3-07) | 用候选 WAV、用量和盲听比较生成与有限次优化。 | M3-04、M3-05 | A | 已有离线实验 |
| **M4 · Multimodal Agent** |  |  |  |  |
| [M4-01 媒体接口试验](plan/m4-multimodal-agent.md#m4-01--核对媒体契约和供应商能力) · [明细](task-details.md#m4-01) | 实测图片、音频和组合输入，验证超限、取消及文本回归。 | 接口评审、真实 API 授权 | A，B 评审 | 已有离线试验 |
| [M4-02 图像引导建图](plan/m4-multimodal-agent.md#m4-02--图片引导生成和局部改图) · [明细](task-details.md#m4-02) | 用物体图做声音、用材质图改一层，工程均可试听和重开。 | M4-01、M3-04 | A，B 复核 | 待开工 |
| [M4-03 参考音频引导](plan/m4-multimodal-agent.md#m4-03--参考音频引导声音设计) · [明细](task-details.md#m4-03) | 从参考音频提取节奏或动态，生成可编辑的图，与原音对照。 | M4-01、M3-03 | A | 待开工 |
| [M4-04 组合输入与材质变体](plan/m4-multimodal-agent.md#m4-04--组合输入与材质变体) · [明细](task-details.md#m4-04) | 用同一段脚步配不同地面图，听得出材质变化并保留原节奏。 | M4-02、M4-03 | A，B 复核 | 待开工 |
| [M4-05 视频验证](plan/m4-multimodal-agent.md#m4-05--视频输入可行性) | 用短片核对关键动作与发声时刻，记录支持的输入与限制。 | M4-04 | A | 待验证 |
| **M5 · Studio 与前端** |  |  |  |  |
| [M5-01 用户入口与上手页](plan/m5-studio.md#m5-01--用户入口和快速上手页面) · [明细](task-details.md#m5-01) | 第一次打开的人能找到样例、播放声音并进入编辑。 | 可并行 | B | 正式页面待做 |
| [M5-02 Studio 模拟工作台](plan/m5-studio.md#m5-02--独立工作台与-mock) · [明细](task-details.md#m5-02) | 无模型密钥也能改参并重放成功、冲突和取消的事件。 | 已批准的运行时契约 | B | **可并行** |
| [M5-03 真实引擎与画布](plan/m5-studio.md#m5-03--接入真实引擎与节点画布) · [明细](task-details.md#m5-03) | 在正式 Studio 搭两层声音，调参、锁定并实际试听。 | M5-02、M1/M2 基线 | B，A 接入 | 待接入 |
| [M5-04 工程保存与导出](plan/m5-studio.md#m5-04--工程保存重开和导出) · [明细](task-details.md#m5-04) | 带素材工程在另一个浏览器配置中重开，能核对声音并导出。 | M5-03，v4 等 M2-05 | B，A 复核 | 原型已验 |
| [M5-05 Agent 对话与草稿](plan/m5-studio.md#m5-05--agent-对话草稿与反馈) · [明细](task-details.md#m5-05) | 从正式对话查看计划和草稿，可以试听、应用和处理失败。 | M5-03、Agent 交接 | B，A 接入 | 待交接 |
| [M5-06 正式工作台验收](plan/m5-studio.md#m5-06--正式工作台验收) · [明细](task-details.md#m5-06) | 从入口跑通手动与已接入的 Agent 功能，交付可部署构建。 | M5-01、M5-04、M5-05 | A、B | 待验收 |
| **M6 · 开放生态与 Runtime** |  |  |  |  |
| [M6-01 资产与宿主运行时](plan/m6-ecosystem-runtime.md#m6-01--定义可携带资产和宿主运行时) · [明细](task-details.md#m6-01) | 测试宿主能加载声音资产，播放两个实例并独立调参。 | M2 契约确认 | A，B 评审 | 待评审 |
| [M6-02 Godot 运行时](plan/m6-ecosystem-runtime.md#m6-02--godot-运行时样例) | 示例项目能从脚本加载、调参、播放和停播，切场景会释放资源。 | M6-01 | A、B | 待排期 |
| [M6-03 Unity 运行时](plan/m6-ecosystem-runtime.md#m6-03--unity-运行时样例) | 示例场景可在干净环境复跑，多个实例互不影响。 | M6-01 | A、B | 待排期 |
| [M6-04 DAW 交换与运行](plan/m6-ecosystem-runtime.md#m6-04--daw-运行与交换样例) · [明细](task-details.md#m6-04) | 分轨导入后对齐，指定宿主中的实时插件可加载、调参和出声。 | M6-01 | A、B | 待宿主验证 |
| [M6-05 开放插件与示例](plan/m6-ecosystem-runtime.md#m6-05--开放插件和声音资产示例) · [明细](task-details.md#m6-05) | 干净副本可注册插件并重开示例，版本和许可可追溯。 | M6-01 | B，A 评审 | 本地注册已验 |
| [M6-06 发行候选与文档](plan/m6-ecosystem-runtime.md#m6-06--开放发行候选与文档) · [明细](task-details.md#m6-06) | 新用户能从干净环境安装候选并复跑公开示例。 | M5-06、M6-05、目标宿主已验 | A、B | 待发候选 |
| [M6-07 首个公开版本](plan/m6-ecosystem-runtime.md#m6-07--批准首个公开版本) · [明细](task-details.md#m6-07) | 复跑最终候选，用验收和许可记录批准发布。 | M6-06 | A、B | 待批准 |

[路线图](../../ROADMAP.md) · [当前状态](../../STATUS.md) · [全部原任务明细](task-details.md)

## 规划卡与验收

开工前核对编号、基线、负责人、依赖和允许改动的路径。每项在对应阶段页有独立任务节。新一轮交接使用这里的编号和链接。碰到旧提交里的同号任务，按原路径到历史索引查证。 [双对话流程](../two-chat-workflow.md)

交付时记实际命令、结果和未过关项。替身测试、真实 API 和人工试听分别记。改公共接口按原流程审批。 [公共契约](../../contracts/README.md)

```powershell
npm test
python -m unittest discover -s tests/contracts -p 'test_*.py'
node node_modules/typescript/bin/tsc --project packages/contracts/tsconfig.json
npm run build:editor
```
