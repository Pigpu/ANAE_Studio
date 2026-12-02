# M2-04 · 多路渲染与混音

- **负责人** A。**依赖** [M2-03c 画布平移与滑杆数值联动](m2-03c-canvas-pan-and-live-values.md)，用户验收通过后开工。
- **交付** 编辑器提供 Mixer 模块。两台振荡器各经一个增益接入 Mixer，试听和导出听到两路叠加；断开一路后只剩另一路；未连接的节点可以删除。
- **状态** 混音结果已通过技术复核，锁定连线问题已在 [M2-04b](m2-04b-locked-mixer-connections.md#2026-11-30--tech-leader-验收) 修复并通过技术验收。

## 执行交接

### 基线与复现

渲染器目前只接受单路信号：[settings()](../../../packages/renderer-webaudio/src/index.ts) 从 `SoundGraph.output` 回溯一条链，要求每个 `audioIn` 恰好一条连线，接两路声源会返回 `UNSUPPORTED_CAPABILITY`。Core 的 [apply](../../../packages/anae-core/src/index.ts) 没有实现 `node.remove`，该操作落入 default 分支返回同一错误码；契约的 TypeScript 签名（`packages/contracts/src/index.ts` 第 96 行）和 JSON Schema（`docs/contracts/anae-0.1.0.schema.json` 第 228 行）都已声明它，所以补上实现不构成契约变更。编辑器模块定义硬编码在 [engine.ts](../../../apps/anae-editor/src/engine.ts)，[App.vue](../../../apps/anae-editor/src/App.vue) 的 `label()`、侧栏模块按钮和 `addModule` 的节点 ID 前缀目前只区分正弦波与增益。

2026-11-30 复核基线：19 项实验页测试、10 项 SoundGraph、Core 与接线测试、1 项画布坐标测试和 `npm run build:editor` 全部通过。当前目录没有可用 Git 元数据；使用其他 worktree 时须先核对 M2-03c 的实际实现和本卡。

### 允许修改的路径

| 路径 | 用途 |
| --- | --- |
| `packages/renderer-webaudio/src/index.ts` | 多路信号编译与多振荡器调度，试听和离线导出共用同一编译。 |
| `packages/anae-core/src/index.ts` | 实现 `node.remove` 级联删除。 |
| `apps/anae-editor/src/` | 注册 `anae.mixer`，绘制 Mixer 卡片与输入端口，新增删除节点按钮。 |
| `packages/anae-core/src/index.test.mts`、`tests/anae-editor/` | 覆盖删除语义与混音渲染，新增 mixer 与输入数量测试文件。 |
| 本任务卡、`docs/PROGRESS.md`、`docs/STATUS.md` | 回填实际测试、音频测量、人工验收和已知问题。实现或验证状态变化时更新状态。 |

### 复用接口（公共契约保持 0.1.0，Schema 不动）

- `GraphOperation` 已含 `node.remove`，只在 Core 补校验和实现，契约文件不改。
- `NodeDefinition` 是纯数据，新增 mixer 定义不动 Schema 和类型。
- SDK `createPreviewEngine` 和渲染器工厂签名 `(storeWav, resolve?)` 不变。
- App.vue 复用 `apply()` 串行队列、参数草稿机制、平移坐标换算和拖线命中逻辑；接线沿用「每个输入端口一条线」的替换行为，Mixer 各输入口互不影响。
- 如遇公共接口或跨包边界需要变化，先交回 Tech Leader 确认再动。

### Mixer 模块定义

```text
id: anae.mixer        version: 0.1.0
inputs:  in1–in8（kind: audio，最多启用 8 路）
outputs: audioOut（kind: audio）
parameters: inputs（unitless，1–8，默认 2，不可自动化）
```

卡片默认只显示 in1、in2，并在最后一路端口下方提供「＋ 添加输入」和「− 减少输入」。加号把 `inputs` 加一，卡片多显示一路输入；减号把 `inputs` 减一，并在同一批删除指向被隐藏端口的连线。每个启用端口最多一条连线，未连接的启用端口在渲染时按静音处理，「断开一路只剩另一路」就靠这一条。Mixer 输出为各路直接相加，不做自动电平补偿：试听音量由渲染器现有的 `previewGainLimit` 限制，导出削波由每路增益节点控制，本轮验收每路增益取 0.5。单个 Mixer 最多 8 路，需要更多路时串联第二个 Mixer。

### 实现顺序

1. **Core 实现 `node.remove`**：字段校验只允许 `type` 和 `nodeId`；节点不存在返回 `NOT_FOUND`；节点所在层锁定时返回 `LOCKED_SCOPE`；级联删除该节点的全部连线；`output` 指向被删节点时同批置空；最后经 `validateSoundGraph` 校验，修订号照常加一。Core 测试覆盖上述分支，以及与其他操作组合在同一命令里的原子性。
2. **渲染器多路编译**：从 `output` 回溯改为递归。增益沿用现有单路逻辑；mixer 从 `inputs` 参数读取启用路数，按启用的 in1–inN 收集子路径，经 GainNode 求和；每路保留自己的参数和包络；检测环；单个输入端口多于一条连线时报错，消息沿用 `Connect exactly one audio source to <节点>.<端口>.` 格式；连接指向未启用端口时报出专门错误。App.vue 的 `renderError` 正则须覆盖 audioIn 和 in1–in8，缺了这步提示会以英文原文显示。
3. **多振荡器调度**：所有声源共享起止时刻与淡入淡出总增益；`stop()` 停掉全部振荡器并断开全部节点；`finished` 在全部声源结束后落定；离线渲染走同一编译，混音与单路都能编码 WAV。
4. **编辑器**：engine.ts 注册 mixer 定义（in1–in8 + `inputs` 参数）；App.vue 的 `label()` 与侧栏模块按钮补 Mixer 名称和说明（当前会回退显示模块 ID）；`addModule` 的节点 ID 分支补 mixer 前缀（当前除增益外一律生成 `osc-` 前缀）；Mixer 默认显示 in1、in2，端口编号按 22 px 间距排列，最后一路下方提供加号/减号，卡片高度随启用路数增长；加号提交 `parameter.set`，减号提交同批的 `parameter.set` 与相关 `connection.remove`；节点卡片新增「删除」按钮，提交 `node.remove` 并清理该节点的位置与参数草稿，输出卡不加此按钮。
5. **回归与测量**：复跑 M2-03b 的直连与两级串联增益 WAV 对照；输出两路混音 WAV（440 Hz 与 880 Hz 各经 0.5 增益，0.5 秒、48 kHz、单声道）与断开一路后的单路 WAV，测量频率成分和峰值；实验页三角波与激光扫频回归。

### 边界情况

- 删除 `output` 指向的节点后输出清空，界面显示「输出未连接」，试听给出缺线提示。
- Mixer 所有启用的输入口都未接线时，试听和导出给出缺线提示，程序保持可用。
- 断开一路后另一路的试听和导出正常，每次成功提交修订号加一。
- 删除带有连线的节点时连线一起消失，修订号只加一。
- 减号隐藏某一路时，同批删除指向该路的连线，修订号只加一；加到 8 路后加号隐藏，减到 1 路后减号隐藏。
- 通过 SDK 直接连接到未启用端口时，图校验通过，渲染器返回 `UNSUPPORTED_CAPABILITY` 并指出该端口未启用。
- 自环拒绝、越界参数恢复和闲置节点不影响输出的行为保持不变。

### 测试命令

从仓库根目录运行：

```text
npm test
node --test packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/wiring.test.ts tests/anae-editor/canvas-interaction.test.ts
node --test tests/anae-editor/mixer.test.ts tests/anae-editor/mixer-inputs.test.ts   （新增）
npm run build:editor
```

WAV 预期数值：

| WAV | 频率成分 | 峰值（约） |
| --- | --- | ---: |
| 混音（两路都接） | 440 与 880 Hz | 28800 |
| 断开一路后 | 仅 440 Hz | 16384 |

峰值的来历：单路是 0.5 增益的正弦，幅度 0.5 对应 16384；两路相加的理论最大值来自 0.5·sin(a)+0.5·sin(2a) 约 0.879 的包络，对应约 28800，随相位和淡入淡出窗口略有浮动。

### 编辑器验收

1. 打开 `npm run dev:editor` 显示的地址。放置一个 Mixer 和第二个振荡器，两台振荡器分别设 440 Hz 和 880 Hz，再放两个增益各设 0.5。确认 Mixer 默认只显示 in1、in2，最后一路下方有「＋ 添加输入」。
2. 接线：振荡器 1 → 增益 1 → Mixer in1，振荡器 2 → 增益 2 → Mixer in2，Mixer audioOut → 输出。点试听，应听到两个音高叠加；导出 WAV，记下修订号。
3. 点「＋ 添加输入」，确认卡片出现 in3 并长高；再放一台 660 Hz 振荡器和 0.5 增益，接到 Mixer in3。试听应听到三层音高叠加。点「− 减少输入」，确认 in3 和它上面的连线一起消失，修订号加一。
4. 点击「增益 2 → Mixer in2」那条线拆线，或用「当前连线」列表里的拆线按钮。再试听，应只听到 440 Hz；导出第二份 WAV，按「测试命令」一节的预期表核对两份文件的频率成分和峰值。
5. 点振荡器 2 卡片的「删除」按钮，卡片和剩余连线消失，修订号加一；试听仍只有 440 Hz。
6. 回归：把振荡器 1 经增益 1 直连输出（不经 Mixer）试听，与之前一致；拖动频率滑杆时数值即时跟随；右键平移画布仍可用。

### 记录要求

回填实际测试项数与结果、两份 WAV 的频率与峰值测量、浏览器各步操作结果和已知问题。实现或验证状态变化时更新 STATUS。验收通过后按 `feat(M2-04): ...` 单独提交。

## 2026-11-30 · 实施与验证记录

### 改动文件

| 文件 | 改动 |
| --- | --- |
| `packages/anae-core/src/index.ts` | 实现 `node.remove`：字段只接受 `type` 和 `nodeId`；节点不存在返回 `NOT_FOUND`，所在层锁定返回 `LOCKED_SCOPE`；删除节点和它的全部连线，`output` 指向该节点时置空；同一批操作在末尾统一校验，修订号加一。 |
| `packages/renderer-webaudio/src/index.ts` | 从输出递归编译信号树。增益沿用单入单出；Mixer 从 `inputs` 参数读取启用路数，按 in1–inN 收集子路径，经 GainNode 求和，未接输入按静音处理；连接指向未启用端口时报错；所有振荡器共用起止时刻和总淡入淡出，`stop()` 停止全部声源，`finished` 等最后一个声源结束后落定。试听和离线渲染共用这份编译。 |
| `apps/anae-editor/src/engine.ts` | 注册 `anae.mixer` 0.1.0：输入 in1–in8，输出 audioOut，参数 `inputs` 默认 2、范围 1–8、不可自动化。 |
| `apps/anae-editor/src/mixer-inputs.ts` | 新增输入数量工具：默认 2、上下限 1–8、取整、步进和计算被隐藏端口。 |
| `apps/anae-editor/src/App.vue` | 补 Mixer 的中文名与说明、`mix-` 节点 ID 前缀、按启用路数绘制 in1–in8 端口和各自的连线坐标、加号/减号与动态卡片高度、节点删除按钮；减号同批拆掉被隐藏端口的连线；提交 `node.remove` 后清理位置、参数草稿和错误文字；端口错误提示覆盖 `audioIn` 和 `in1`–`in8`。 |
| `apps/anae-editor/src/style.css` | Mixer 端口行、加号/减号和删除按钮样式。 |
| `packages/anae-core/src/index.test.mts` | 新增 6 项删除测试：级联删除、无关连线与输出保留、节点不存在、层锁定、多余字段、同批失败回滚。 |
| `tests/anae-editor/mixer.test.ts` | 混音渲染测试扩展到 10 项，新增缺失计数默认 2、按计数求和、隐藏端口拒绝、越界计数拒绝、第八路等 5 项。 |
| `tests/anae-editor/mixer-inputs.test.ts` | 新增 4 项输入数量测试：默认值、上下限取整、隐藏端口、步进边界。 |

### 接口影响

公共契约保持 0.1.0，Schema、`GraphOperation` 类型、SDK 签名和渲染器工厂签名都没有改。`node.remove` 原本已在 TypeScript 和 JSON Schema 中声明，本轮只补 Core 实现，因此不构成公共接口变更。Mixer 的 `inputs` 是 `NodeDefinition` 里的普通模块参数，不改变公共类型；渲染器新增 Mixer 编译，并新增“至少连接一路”和“端口未启用”两条错误消息。

### 实际测试

- `npm test`：19 项通过。
- `node --test packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/wiring.test.ts tests/anae-editor/canvas-interaction.test.ts`：17 项通过，其中 SoundGraph 4 项、Core 11 项、接线 1 项、画布坐标 1 项。
- `node --test tests/anae-editor/mixer.test.ts tests/anae-editor/mixer-inputs.test.ts`：14 项通过，其中渲染 10 项、输入数量 4 项。
- `npm run build:editor`：`vue-tsc --noEmit` 和 Vite 构建通过，共 20 个模块。
- `npm run build`：实验页类型检查和构建通过，共 28 个模块。
- `python -m pytest tests/contracts -q`：8 项契约测试通过。
- 合计 58 项测试通过，其中 TypeScript 50 项、Python 契约 8 项。

### WAV 测量

在无头 Chrome 158 中经编辑器 SDK 保存 revision 1 的混音工程并导出 WAV，再断开「增益 2 → Mixer in2」得到 revision 2 的单路 WAV。两份文件都是 48 kHz、单声道、24,000 帧、48,044 字节。

| WAV | 频率成分（Goertzel，0.05–0.45 s） | 峰值 |
| --- | --- | ---: |
| `work/m2-04/mix.wav` | 440 Hz 约 16384，880 Hz 约 16384 | 28839 |
| `work/m2-04/single-440.wav` | 440 Hz 约 16384，880 Hz 约 0.11 | 16384 |

两份文件的峰值分别为 28839 和 16384，落在预期表 28800 与 16384 附近；混音的误差来自采样点位置和 8 ms 淡入淡出窗口。断开一路后 880 Hz 的成分降到约 0.11，属于 16 位量化噪声的量级。NumPy FFT 独立复算得到相同的峰值和成分。

M2-03b 回归对照：初始工程直连输出的 WAV 峰值为 32768，440 Hz 成分约 32767；两级 0.5 增益串联的峰值为 8192，440 Hz 成分约 8192。两项与上一轮记录一致，文件在 `work/m2-04/direct.wav` 和 `work/m2-04/two-stage-gain.wav`。

### 浏览器操作检查

用 Chrome DevTools Protocol 在 1600×1000 视口执行与验收步骤相同的 DOM 操作，页面没有脚本错误。

1. 侧栏出现「混音器 / 合并多路声音」。放置后生成 `mix-` 前缀的卡片，默认只显示 in1、in2，端口中心间距 22 px，卡片高度 155 px，下方有「＋ 添加输入」和「− 减少输入」。
2. 依次连接振荡器 1 → 增益 1 → Mixer in1、振荡器 2 → 增益 2 → Mixer in2、Mixer → 输出。连线列表显示五条连线，修订号到 9。
3. 点「＋ 添加输入」，卡片显示 in3，计数 3/8，高度 170 px，修订号到 10；把增益 2 也接到 in3 后修订号到 11。点「− 减少输入」，in3 和它上面的连线一起消失，计数回到 2/8，高度回到 155 px，修订号到 12。
4. 点「增益 2 → 混音器 1」拆线，修订号到 13，Mixer 只剩 in1。试听显示“正在试听当前工程”，约 0.5 秒后显示“试听已结束”。
5. 删除振荡器 2，卡片和两条相关连线消失，修订号到 14；再次试听仍能正常开始和结束。
6. 拆掉 Mixer 最后一路输入后试听，提示“请至少将一个声音输出连接到混音器 1。”
7. 把增益 1 直连输出后试听，开始和结束状态正常。拖动频率滑杆时，数值框立即显示 660。
8. 播放中提前点停止，全部声源停止，页面没有脚本错误，状态显示“试听已停止。”

听感、真实扬声器音量和右键平移由用户按上文「编辑器验收」复验。

### 用户验收

1. 刷新 http://127.0.0.1:5176/ ，按「编辑器验收」1–5 步放置 Mixer、两台振荡器和两个增益，完成接线、试听、加号/减号、拆线和删除。
2. 两份参考 WAV 在 `work/m2-04/mix.wav` 和 `work/m2-04/single-440.wav`，可直接播放对照。
3. 复听时确认混音有两层音高，拆掉一路后只剩 440 Hz，删除振荡器 2 后试听不受影响。
4. 执行「编辑器验收」第 6 步的直连、滑杆和右键平移回归。

### 已知问题

- Mixer 各路按单位增益直接相加，没有每路独立音量或声像；验收里的 0.5 增益来自前置增益节点。
- 单个 Mixer 最多 8 路。需要更多输入时串联第二个 Mixer，把它的 audioOut 接到前一个 Mixer 的启用输入。
- `inputs` 是控制拓扑的模块参数，不是音频参数，也不能写包络；通过 SDK 写入小数时图校验只检查范围，渲染器会返回 `INVALID_GRAPH`，写入 0 或大于 8 会在图校验阶段被拒绝。
- 通过 SDK 直接连接到未启用端口时，渲染器返回 `UNSUPPORTED_CAPABILITY` 并指出该端口未启用；编辑器只绘制启用的端口，正常操作不会产生这种图。
- 删除仍被下游使用的声源后，下游增益会因缺少输入而阻止试听，提示“请将一个声音输出连接到<增益>的输入端口”。按验收顺序先拆「增益 2 → Mixer」再删除振荡器 2，就不会遇到这条提示。
- 试听总增益仍受 `previewGainLimit` 0.08 限制，多路叠加的听感音量较低；导出时各路峰值由前置增益控制。
- 节点位置、页面内工程和删除结果只保存在当前页面内存，刷新后回到初始工程；本轮没有撤销功能。
- 当前目录没有可用 Git 元数据，没有执行分支或提交操作。
- [任务索引](README.md)里 M2-04 的状态仍写作“已规划”，该文件不在本卡允许修改的路径内；验收后可按需要同步。

用于复现的临时脚本在 `work/m2-04/render-wav.mjs`、`work/m2-04/ui-smoke.mjs` 和 `work/m2-04/screenshot.mjs`，不构成提交内容。

## 2026-11-30 · Tech Leader 验收

独立复跑 50 项 TypeScript 测试、8 项 Python 契约测试、契约类型检查及编辑器和实验页构建，均通过。输出目录设在临时目录。独立复算四份现有 WAV，均为 48 kHz、单声道、16 位、24,000 帧。混音峰值 28839，440 Hz 与 880 Hz 成分均约 16384。断开 880 Hz 后，峰值 16384，880 Hz 成分降到 0.11。旧版直连和双增益 WAV 的峰值为 32768 和 8192。实机听感沿用本卡的用户验收步骤。

验收新增一项 Core 复现。未锁定振荡器接到锁定增益时，直接拆线返回 `LOCKED_SCOPE`，删除振荡器却让修订号增加并清除了同一条连线。整项暂不通过，先修 [M2-04b](m2-04b-locked-mixer-connections.md)。当前目录没有可用 Git 元数据，无法核对提交。
