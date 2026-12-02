# 开发任务与交接

Tech Leader 和 Programmer 共用下面的任务卡。两个对话的职责和开场提示词见[双对话开发流程](../two-chat-workflow.md)。

## 编号与交付

- `M0-01` 表示 M0 的第 1 项。每项对应一个可以单独验收的结果，可以跨多个代码包。
- `M1-01b` 表示 `M1-01` 的第一次返修，后续用 `c`、`d`。发现实际问题时新建返修卡，写清复现、修复范围和原验收项的复测结果，单独提交。新增能力使用下一个数字编号。
- 开工前认领任务卡。卡片记录负责人、允许改动的路径、输入及依赖、交付物、验收办法和状态。交付集中汇报实际测试、接口变动和已知问题，验收后按编号单独提交，例如 `feat(M1-01): render saved graphs to WAV`。状态、测试结果与人工验收分别记录。

## 当前顺序

| 编号 | 负责人 | 依赖 | 交付与验收 | 状态 |
| --- | --- | --- | --- | --- |
| [M0-01 试听](m0-01-preview.md) | A | — | 浏览器点击播放、停止，能听见纯音与扫频，重播释放旧节点。 | 已通过浏览器验证并提交 |
| [M0-02 保存工程修改](m0-02-graph-edits.md) | A | M0-01 | 手动或本地指令改参，经 SDK 校验和提交后可试听新版本。 | 已通过测试并提交 |
| [M1-01 WAV 导出](m1-01-wav-export.md) | A | M0-02 | 从已保存工程下载 WAV，核对时长、频率和峰值。 | 已通过浏览器验证并提交 |
| [M1-02 CLAP 短音评分](m1-02-clap-baseline.md) | A | M1-01 | 用 WAV 和文字算出可复现的相似度矩阵，给出短音排序结论。 | 已通过技术验证并提交 |
| [M1-03 明确激光音参数](m1-03-laser-parameters.md) | A | M1-01 | 用起始频率、结束频率、时长和衰减控制短声，同一配置可重渲染。 | 已通过技术验证并提交 |
| [M1-04 有限预算参数搜索](m1-04-parameter-search.md) | A | M1-02、M1-03 | 固定种子，输出候选与迭代记录，复算最优结果。 | 已通过技术验证并提交 |
| [M1-05 初始化对比与试听包](m1-05-initialization-comparison.md) | A | M1-04 | 对比随机初始化、LLM 初始化及 LLM 加 CLAP，交付 WAV、参数、分数和记录。 | 已通过技术验证并提交，已记录一组人工盲听 |
| [M2-01 注册与发现模块](m2-01-module-discovery.md) | A | 公共契约草案 | 通过 SDK 查询模块，显示已保存的节点和线，并试听注册模块。 | 已通过人工验收 |
| [M2-02 引擎接线与试听](m2-02-graph-wiring.md) | A | M2-01 | 通过 SDK 添加节点、修改连线，验证导出和错误处理。 | 已实现并完成 WAV 对照，人工听感转入原型验收 |
| [M2-03 ANAE 音频编辑器第一版](m2-03-first-editable-canvas.md) | A | M2-02 | 在编辑器里改频率、接入增益、试听并导出。 | 已实现，用户验收发现交互问题 |
| [M2-03b 自由节点画布](m2-03b-modular-node-editing.md) | A | M2-03 | 自由放置和移动节点，拖线、拆线、卡片调参并试听。 | 已实现，用户反馈两处交互问题 |
| [M2-03c 画布平移与滑杆数值联动](m2-03c-canvas-pan-and-live-values.md) | A | M2-03b | 右键拖动画布，调滑杆时数值即时更新。 | 已通过用户验收 |
| [M2-04 多路渲染与混音](m2-04-multi-voice-mixing.md) | A | M2-03c | 两台振荡器经增益接入 Mixer 试听混音，断开一路只剩另一路，并删除未连接节点。 | 混音技术复核通过，删除问题已在 M2-04b 修复 |
| [M2-04b 删除节点时保护锁定连线](m2-04b-locked-mixer-connections.md) | A | M2-04 | 删除跨锁定层连线的节点时拒绝整批提交。 | 技术验收通过，待用户确认 |
| [M2-05 节点分类与基础振荡器](m2-05-module-palette-categories.md) | A | M2-04b 验收 | 从「声源」添加三角波、方波或锯齿波，接入现有混音路径并试听。 | 技术验收通过，待用户确认听感 |
| [M2-04c 一出多连共用渲染实例](m2-04c-shared-render-node-fan-out.md) | A | M2-05 验收 | 同一个节点给多条线送信号，接入 Mixer 的两路仍会求和。 | 技术验收通过，待用户确认听感 |
| [M2-06 无限点阵画布与滚轮缩放](m2-06-infinite-dot-canvas.md) | A | M2-04c 验收 | 画布无滚动条，右键平移、滚轮缩放后可继续放置和接线。 | 技术验收通过，待用户最终验收 |
| [M2-06b 画布空白区域可放置节点](m2-06b-place-nodes-across-viewport.md) | A | M2-06 | 在整个可见点阵范围点击放置或拖入模块。 | 用户验收通过 |
| [M2-07 节点锁定与解锁](m2-07-node-locking.md) | A | M2-06b 验收 | 从节点卡片锁定单个节点，参数和连线得到保护。 | 已实现，待用户验收 |
| [M2-08 撤销与重做](m2-08-undo-and-redo.md) | A | M2-07 验收 | Ctrl+Z 和 Ctrl+Y 撤销或重做画布编辑。 | 常用流程及默认参数返修通过技术验收 |
| [M2-08b 撤销使用默认参数的编辑](m2-08b-undo-default-parameters.md) | A | M2-08 实现 | Mixer 从默认两路增加后可以撤销及重做。 | Tech Leader 技术验收通过 |
| [M2-09 导出菜单与 SoundGraph 工程文件](m2-09-export-menu-and-soundgraph-file.md) | A | M2-08 验收 | 展开选择导出用途，保存并重新打开 `.soundgraph` 工程。 | 正常流程及损坏文件返修通过技术验收 |
| [M2-09b 识别结构损坏的工程文件](m2-09b-reject-malformed-projects.md) | A | M2-09 实现 | 缺字段或结构有误时显示提示，原工程可继续使用。 | Tech Leader 技术验收通过 |
| [M2-10 音频导出格式与音质](m2-10-audio-export-quality.md) | A | M2-09 验收 | 选择 WAV 或 MP3 和质量档位，导出实际采用该设置的文件。 | 格式和音质技术复验通过 |
| [M2-32 自动与手动音频导出时长](m2-32-audio-export-duration.md) | A | M2-10 格式导出复验 | 有限工程自动导出到结束，持续声按用户输入的时长导出。 | 常用流程通过技术复验 |
| [M2-32b 自动时长与当前工程一致](m2-32b-natural-end-and-export-revision.md) | A | M2-32 实现 | 末尾静音不延长文件，导出窗口随工程修订更新。 | 原返修用例通过，新增边界待 M2-32c |
| [M2-32c 切换工程后的导出与全程静音](m2-32c-export-project-switch-and-silence.md) | A | M2-32b 原用例复验 | 切换工程时更新导出窗口，全程静音时提示。 | 通过技术复验，窗口内撤销已复验 |

## 基础节点和工程编辑

M2-20c、M2-22b、M2-23 和 M2-22c 已通过技术验收。M2-24b 和 M2-34b 已通过独立复验。M2-25 的界面和 WAV 已复验，下一步处理声层锁和独奏资源。

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M2-11 白噪声与粉红噪声](m2-11-noise-sources.md) | A | M2-10、M2-04c | 添加两种噪声，固定种子可复渲染。 |
| [M2-12 低通、高通、带通与陷波](m2-12-basic-filters.md) | A | M2-11 | 扫动频率，试听四种滤波并核对频段。 |
| [M2-12b 滤波参数包络参与渲染](m2-12b-filter-parameter-automation.md) | A | M2-12 静态滤波复验 | 通过 SDK 设置包络，试听和导出的滤波参数按时间变化。 |
| [M2-33 节点详情、命名与画布操作](m2-33-canvas-selection-and-editing.md) | A | M2-06b、M2-07、M2-08b | 卡片调参、右键精调与重命名，单选和框选后可复制、批量删除或清空。 |
| [M2-33b 恢复导出窗口内的撤销与重做](m2-33b-export-undo-shortcut.md) | A | M2-33 | 打开导出窗口后可撤销断开输出，自动时长同步恢复。 |
| [M2-13 参数均衡](m2-13-parametric-eq.md) | A | M2-12 | 提升或衰减噪声的选定频段。 |
| [M2-14 失真与饱和](m2-14-distortion-and-saturation.md) | A | M2-12 | 调 Drive，试听失真和饱和的音色变化。 |
| [M2-15 延迟](m2-15-delay.md) | A | M2-12 | 比较两档延迟的回声间隔。 |
| [M2-16 混响](m2-16-reverb.md) | A | M2-15 | 给短音加混响，导出并核对尾音。 |
| [M2-15b 零反馈回声时刻与静音尾音](m2-15b-delay-timing-and-silent-tails.md) | A | M2-15、M2-16 | 零反馈回声在设定时刻，全程静音仍禁用导出。 | 技术验收通过，待用户试听 |
| [M2-17 压缩与限幅](m2-17-compressor-and-limiter.md) | A | M2-14 | 处理强弱变化并核对限幅后的导出峰值。 |
| [M2-17b 压缩与限幅的处理延迟及导出结尾](m2-17b-dynamics-render-end.md) | A | M2-17 | 自动导出保留处理后较晚到达的短脉冲。 | 短音与 M2-17c 返修通过技术复验 |
| [M2-17c 自动导出上限与 SDK 渲染时长](m2-17c-export-duration-contract.md) | A | M2-17b 常用样例复验 | 按实际帧数判断自动导出上限，保留 SDK 请求时长。 | 技术验收通过，待用户确认 |
| [M2-18 参数包络与短音](m2-18-envelope-editing.md) | A | M2-12b、M2-32c | 在卡片上编辑参数曲线，试听短音起伏并核对自动导出时长。 | 两点包络与 M2-18b 返修通过技术复验 |
| [M2-18b 已有包络的归零点编辑](m2-18b-envelope-actual-silence.md) | A | M2-18 两点包络复验 | 旧工程有多个尾部零点时，拖动圆点能改变自动导出时长。 | 技术验收通过，待用户确认 |
| [M2-19 LFO 与控制连线](m2-19-lfo-and-control.md) | A | M2-18 | 用一条控制线让参数周期变化。 | 基本流程和 M2-19b 返修均通过技术复验 |
| [M2-19b LFO 削波与控制输入校验](m2-19b-modulation-level-and-connection.md) | A | M2-19 基本流程复验 | 调制保持在原电平内，提交和打开时拒绝双控制源。 | 技术验收通过，待用户确认 |
| [M2-20 触发、门控与工程时间线](m2-20-triggers-and-timeline.md) | A | M2-18b、M2-19b | 在工程中设置多个触发点并导出核对。 | 基本调度通过，时长和撤销转入 M2-20b |
| [M2-20b 门控导出时长与同刻事件撤销](m2-20b-gate-timing-and-undo.md) | A | M2-20 基本调度复验 | 时长反映实际发声区间，撤销恢复同刻事件原顺序。 | 原用例通过，其他节点锁定时的撤销转入 M2-20c |
| [M2-20c 时间线撤销与其他锁定目标](m2-20c-timeline-undo-locked-target.md) | A | M2-20b | 撤销未锁定目标的编辑时保留其他锁定目标的事件。 | 技术验收通过 |
| [M2-21 单声道、立体声与声像](m2-21-stereo-routing.md) | A | M2-10、M2-12 | 试听左右声像，导出单双声道 WAV。 | WAV 声道通过复验，显示转入 M2-21b |
| [M2-21b 导出面板声道显示](m2-21b-export-channel-display.md) | A | M2-21 WAV 声道复验 | 导出面板正确显示 WAV 和 MP3 的声道。 | 技术验收通过，待用户确认 |
| [M2-22 WAV、MP3 导入与采样播放器](m2-22-sample-player.md) | A | M2-21、M2-16 | 导入真实 WAV 或 MP3，接线试听并导出。 | 同会话导入与导出通过，素材误绑定转入 M2-22b |
| [M2-22b 防止旧工程误绑定新素材](m2-22b-sample-binding-isolation.md) | A | M2-22 | 跨会话旧素材缺失时，新导入素材不会被旧节点误用。 | 旧图隔离通过，素材历史转入 M2-22c |
| [M2-23 工程素材的保存与重开](m2-23-portable-project-assets.md) | A | M2-09、M2-22b | 重新打开带采样素材的工程并继续编辑。 | 跨会话重开与文件保护通过 |
| [M2-22c 撤销与重做恢复采样素材](m2-22c-sample-binding-history.md) | A | M2-22b、M2-23 | 撤销与重做时，节点和声音素材恢复到同一状态。 | 技术验收通过 |
| [M2-24 峰值表、波形与频谱](m2-24-audio-monitoring.md) | A | M2-21、M2-12 | 在试听中检查峰值、波形和频谱。 | 主流程复验通过，初始化清理转入 M2-24b |
| [M2-24b 试听监测初始化失败时释放支路](m2-24b-monitor-setup-cleanup.md) | A | M2-24 | 初始化失败时立即断开分析支路，试听可继续。 | Tech Leader 复验通过 |
| [M2-34 退役 Engine Lab](m2-34-retire-engine-lab.md) | A | M2-24 | 删除旧实验页，ANAE 编辑器成为默认入口，测试与 CLAP 可独立运行。 | 默认入口与单独运行通过，并行缓存转入 M2-34b |
| [M2-34b 隔离编辑器与 CLAP 的开发缓存](m2-34b-isolate-vite-dev-cache.md) | A | M2-34 | 两个开发服务并行运行时，编辑器刷新后仍可操作。 | Tech Leader 复验通过 |
| [M2-25 声层分组与单独试听](m2-25-layers-and-solo.md) | A | M2-07、M2-20、M2-21 | 整理、锁定和单独试听声层。 | 界面和 WAV 通过，待 M2-25b、M2-25c |
| [M2-25b 声层锁授权与批量命令校验](m2-25b-layer-lock-authorization.md) | A | M2-25 | 默认客户端不能解锁，批量操作保留锁定保护。 | 已复现，待返修 |
| [M2-25c 独奏试听的音频上下文管理](m2-25c-solo-preview-context-lifecycle.md) | A | M2-25 | 反复独奏时，音频上下文的数量保持有界。 | 已复现，待返修 |
| [M2-26 Mixer 端口发现与提交校验](m2-26-mixer-port-validation.md) | A | M2-04、M2-05 | SDK 返回有效输入，非法端口提交被拒绝。 |
| [M2-27 工程宏参数](m2-27-macro-parameters.md) | A | M2-18、M2-25、M2-26 | 一个宏同时改多个参数，重开后仍可用。 |
| [M2-28 可复现的声音变体](m2-28-seeded-variants.md) | A | M2-11、M2-23、M2-27 | 固定种子可复现一组声音，选一份保存。 |
| [M2-29 FM 合成节点](m2-29-fm-synth.md) | A | M2-19、M2-26 | 用 FM 调制改变音色，核对边带。 |
| [M2-30 模态共振节点](m2-30-modal-resonator.md) | A | M2-20、M2-26 | 用短激励听到可控的金属共振。 |
| [M2-31 手动编辑器整体验收](m2-31-manual-prototype-acceptance.md) | A | M2-13、M2-17、M2-23、M2-24、M2-28、M2-29、M2-30、M2-33、M2-34 | 从空图做一个多层声音，保存、重开并导出。 |

## ANAE Agent 原型

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M4-01 Agent 后端与模型适配](m4-01-agent-service.md) | A | M2-31 | 后端发起真实模型任务，用替身复验超时与取消。 |
| [M4-02 模块发现与受限建图](m4-02-agent-tool-calling.md) | A | M4-01、M2-26 | 一句话添节点、接线、调参，通过 SDK 校验。 |
| [M4-03 草稿、应用与自动提交](m4-03-draft-and-commit.md) | A | M4-02、M2-08 | 试听草稿，验证自动提交、应用与丢弃。 |
| [M4-04 Agent 真实渲染与 DSP 测量](m4-04-render-and-dsp.md) | A | M4-03、M2-24 | 试听真实产物并核对 DSP 指标。 |
| [M4-05 参考音频与模型听评](m4-05-multimodal-audio.md) | A | M4-04、M2-22 | 用参考音频和生成片段改善下一次编辑。 |
| [M4-06 多轮编辑与锁定保护](m4-06-multi-turn-and-locks.md) | A | M4-05、M2-25、M2-27 | 保留手调和锁定内容，多轮修改工程。 |
| [M4-07 真实任务事件、取消和恢复](m4-07-task-events-and-recovery.md) | A | M4-04、M4-06 | 真实操作可观察、可取消、可重放。 |
| [M4-08 Agent 原型整体验收](m4-08-agent-prototype-acceptance.md) | A | M4-07、M2-31 | 自然语言生成多层声音，可手调、复听和导出。 |

## Advanced 与原型交接

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M5-01 CLAP 接入实际音频](m5-01-clap-runtime-scorer.md) | A | M4-08、M1-02 | 核对文字、CLAP 分数与实际音频版本。 |
| [M5-02 有预算的音频参数搜索](m5-02-bounded-optimizer.md) | A | M5-01、M1-04、M2-28 | 限定搜索次数和参数范围，可试听每个候选。 |
| [M5-03 Advanced 模式与候选对照](m5-03-advanced-mode.md) | A | M5-02、M4-03 | 在同一编辑器切换模式、比较并采纳候选。 |
| [M5-04 基准、盲听与效果结论](m5-04-benchmark-and-listening.md) | A | M5-03、M1-05 | 用留出样例和盲听比较真实效果。 |
| [M5-05 整体原型验收与 Studio 交接](m5-05-prototype-handoff.md) | A、B | M2-31、M4-08、M5-04 | 交接可运行基线、公共接口和示例。 |

## 正式 Studio 与插件工作台

M5-05 确认交接后，Developer B 开始 M3-01。M3-06 使用 M6-01 的插件示例验收，可与正式 Studio 的其他功能分别推进。

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M3-01 Studio 与 Mock](sk-020-studio-mock.md) | B | M5-05、批准的 Runtime 契约 | 独立启动，完成一次改参和事件重放。 |
| [M3-02 接入双运行时](sk-030-runtime-integration.md) | A、B | M0-02、M1-01、M3-01 | 同一界面对 Mock 和真实引擎执行相同编辑，真实模式可试听。 |
| [M3-03 正式 Studio 节点画布](m3-03-studio-canvas.md) | B | M3-02、M2-31 | 正式 Studio 自由摆点、连线、锁定并真实试听。 |
| [M3-04 Studio 工程、试听与监测](m3-04-studio-project-workflow.md) | B | M3-03、M2-31 | 重开原型工程，接入撤销、试听、监测和导出。 |
| [M3-05 Studio 的 Agent 画布反馈](m3-05-studio-agent-workflow.md) | B，A 评审 | M3-03、M4-08、M5-03 | 用真实事件展示 Agent 操作、候选和差异。 |
| [M3-06 插件开发与诊断工作台](m3-06-plugin-workbench.md) | B，A 评审 | M3-02、M6-01 | 校验插件清单，调参、试听并显示诊断。 |
| [M3-07 正式 Studio 整体验收](m3-07-studio-acceptance.md) | B、A | M3-04、M3-05 | 在正式 Studio 验收手动、Agent 和 Advanced。 |

## 开源发布与后续适配

M6-08 对应首个开源版本。M6-09 和 M6-10 在该版本发布后单独验收。

| 编号 | 负责人 | 前置任务 | 交付与验收 |
| --- | --- | --- | --- |
| [M6-01 官方插件与可运行插件示例](m6-01-official-and-example-plugins.md) | B，A 评审 | M5-05、M3-02 | 同一注册表发现、试听和渲染官方与示例插件。 |
| [M6-02 领域包与授权示例工程](m6-02-domain-packs.md) | B，A 评审 | M5-05、M6-01 | 不同用途各有授权样例、宏和可调配方。 |
| [M6-03 WAV 分轨与参数清单](m6-03-wav-stems.md) | B，A 评审 | M5-05、M2-25 | 导出对齐的分轨、混音和参数清单。 |
| [M6-04 FL Studio 分轨导入验证](m6-04-flstudio-adapter.md) | B，A 评审 | M6-03、M3-04 | 在经过实测的版本导入相同分轨。 |
| [M6-05 插件本地打包、校验与发布流程](m6-05-plugin-packaging.md) | B，A 评审 | M3-06、M6-01 | 打包并在干净环境显式注册一个插件。 |
| [M6-06 公开文档与快速上手](m6-06-public-docs.md) | A、B | M3-07、M6-02、M6-05 | 新用户可照文档建图、试听、导出和注册插件。 |
| [M6-07 持续集成与发布候选回归](m6-07-continuous-integration.md) | A、B | M3-07、M5-04、M6-01 | 干净环境自动回归契约、构建和关键流程。 |
| [M6-08 许可核查与首个开源发布](m6-08-release-review.md) | A、B，用户批准发布 | M6-04、M6-05、M6-06、M6-07 | 从发布候选安装，核对许可及版本后由用户批准发布。 |
| [M6-09 可编辑的 FL Studio 工程可行性](m6-09-editable-flstudio-feasibility.md) | B，A 评审 | M6-04、M6-08 | 实测模板、Patcher 和可编辑工程能否继续修改。 |
| [M6-10 下一种 DAW 适配验证](m6-10-additional-daw-adapter.md) | B，A 评审 | M6-03、M6-08 | 选定下一种 DAW 后实测分轨和参数映射。 |

## 规划卡与验收

- 开工前核对已验收的前置任务、实际基线和允许改动的路径。规划卡中的接口方案由对应维护者评审确认。公共接口变更一起更新 Schema、类型、示例、测试与文档。破坏性变更按仓库规则双人评审，架构决定记入 ADR。
- M2、M4、M5 的用户功能都在 ANAE 编辑器验收。M3 在正式 Studio 或 Workbench 验收。新增节点统一检查模块可发现、卡片参数带单位和范围、端口可连接、播放与导出走同一渲染逻辑。
- 下列命令可检查现有原型、契约和 ANAE 编辑器。服务、Studio、Workbench 或适配器新增的入口与测试命令在各卡开工时确认，交付时记录实际使用的命令、结果及人工复验方式。

```powershell
node --test tests/engine-lab/*.test.ts packages/soundgraph/src/index.test.mts packages/anae-core/src/index.test.mts tests/anae-editor/*.test.ts
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm run build:editor
npm run build
```

[SK-000](sk-000-architecture.md) 保留为共同契约评审记录。[SK-010](sk-010-core.md) 保留历次 Core、试听与导出的验收细节。A 从[开发路线](../developer-a-roadmap.md)查看顺序，B 在原型验收后从[交接单](../developer-b-handoff.md)接手。
