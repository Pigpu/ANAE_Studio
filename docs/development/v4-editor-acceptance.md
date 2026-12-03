# 正式 v4 编辑器接入验收材料

2026-12-03。状态：**待审批，未接入正常编辑器画布**。本文件只准备接入后的验收用例和说明；v4 目前只在隔离页 `pilot-v4.html` 验证。

## 识别与入口

- 文件识别：顶层 `format: "anae-project"` 且 `fileVersion: 4`。
- 旧格式：`fileVersion: 1/2` 继续走默认打开；v3 `anae-subgraph-candidate` 继续只从 `?trial=subgraph` 打开。
- 正式接入后增加显式「打开 v4」和「另存为 v4」；不改变旧工程的默认保存版本，不把 v4 当默认格式。
- 未知 `fileVersion`、错误 `format`、缺字段、坏素材和挂空引用在打开阶段拒绝，保留当前工程、画布、定义和历史。

## 复用模块

- `apps/anae-editor/src/formal-project.ts`：v4 读取、迁移、序列化。
- `apps/anae-editor/src/subgraph-project.ts`：调用图和定义目录。
- `apps/anae-editor/src/pilot-v4.ts`：隔离页的打开、改参、WAV 导出和另存流程。
- 现有 `samples.ts` 素材解码、`engine.ts` SDK／执行计划、`trial-save.ts` 失败保护。
- 公共 SoundGraph 0.2.0、Core、SDK 和命令不变。

## 验收矩阵

| 用例 | 当前状态 | 验收材料 |
| --- | --- | --- |
| v1 普通工程默认打开、保存 | 已验证 | M2-49 `legacy-result.json`；夹具 `manual-project.soundgraph`。 |
| v2 带素材默认打开、保存、重开 | 已验证 | M2-47b／M2-31 结果与 `portable.soundgraph`。 |
| v3 试用候选只从试用入口打开 | 已验证 | M2-50b 多定义工程；`multi-project.soundgraph`。 |
| 未知版本 / 错误 format | 已用 v4 读取器验证 | `formal-project.test.ts`；坏文件保留当前工程。 |
| 坏 v4 字段、名称、布局、绑定、素材编码、引用 | 已验证读取器 | `formal-project.test.ts` 深度校验用例。 |
| 子图内部采样 | 已验证拒绝 | `index.test.mts`、`formal-project.test.ts`。 |
| 顶层采样字节与绑定 | 隔离页已验证 | `v4-pilot.soundgraph.json`、`v4-reference.wav`。 |
| 两子图＋采样共存、名称、布局 | 隔离页已验证 | M2-49 结果；`v4-reference.wav` 96,044 字节、`875de0c8…`。 |
| 正常画布打开 v4、改参、另存 | **待审批／未接线** | 隔离页等价流程已通过；正常画布未实际执行。 |
| 新浏览器配置重开正常画布 v4 | **待审批／未接线** | 隔离页新配置重开通过；正常画布待接口接入后复跑。 |
| v4 另存不覆盖原文件、失败保留状态 | 隔离页通过；正常画布待接线 | `serializeFormalProject`、v4 读取器错误路径。 |
| 旧默认保存仍为 v1/v2 | 已验证 | 默认编辑器不引用 v4 保存路径。 |
| 撤销、锁定、素材绑定 | 现有功能；v4 画布待接线 | M2-31／M2-47b 证据。 |

## 正常画布接入步骤（审批后）

1. 在 `App.vue` 增加显式的 v4 打开分支，先 `parseFormalProject`，再加载内嵌素材、绑定采样节点、装载定义目录和调用图。
2. 使用现有 `openTrialEngine`／试听／导出路径；预览和导出仍走执行计划。
3. 增加“另存为 v4”，复用 `serializeFormalProject`、布局、名称、素材 base64 和绑定；失败保留原工程和未保存编辑。
4. 保留 v1/v2 默认保存、v3 试用入口和原磁盘文件；不自动迁移。
5. 增加“打开 v4”入口标记和帮助文字，不改变默认启动页。
6. 复跑本文件全部矩阵，并用新 Chrome 配置重开 WAV 对照。

## 影响与审批

- Studio／第三方读取工具需识别 v4 包装和定义目录；旧工具打开 v4 应提示版本过新。v1/v2 不变。
- 正式格式版本、字段、迁移策略由项目负责人确认；Developer B 审阅 Studio 兼容性。ADR 0005 仍为提议。
- 公共 SoundGraph 0.2.0、SDK 方法名和命令格式不变；若需变更，另立影响清单。
- 回退只移除新入口和 v4 保存按钮，原 v4 文件仍可用隔离页或读取器打开。

## 当前可复验

```powershell
node --test tests/anae-editor/formal-project.test.ts tests/anae-editor/sdk-handoff.test.ts
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build:editor
```

隔离页流程、仓库内样例和真实 WAV 对照见 [Core／SDK 交接](core-sdk-handoff.md) 与 [交接夹具](../../tests/fixtures/handoff/README.md)。

## 待确认

- v4 是否获批、入口命名和是否允许“另存为 v4”出现在默认保存菜单。
- Studio 是否需要展开缓存或目录查询接口。
- 正常画布的 v4 验收脚本和截图未生成，因为接线尚未获批。
- 主观听感未评估。
