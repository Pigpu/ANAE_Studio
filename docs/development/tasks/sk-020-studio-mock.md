# M3-01 · Studio 与 Mock 切片

- B 负责，A 审查 Runtime 契约一致性。
- 目标为独立运行 Vue 3 + Vite + TypeScript 的专业音频工作台最小切片。显示图列表或简单连线、一个参数控件与任务时间线。
- 可修改 `apps/studio/`、`packages/mock-runtime/` 和本任务的 UI 与 Mock 测试。用公共接口适配，契约变化走共同评审。
- Mock 原型可基于已批准的[公共契约和示例](../../contracts/README.md)提前开始。实现 MockAudioEngine 和 MockAgentRuntime，复用同一示例与行为用例。正式接入以 [M4-13 整体原型验收与交接](m4-13-prototype-handoff.md) 的确认基线为准。
- 验收需在无真实引擎、模型密钥及后端的环境启动。用户能看到合法调参及提交结果，播放或重放有明确演示标识的示例流，恢复游标后不重复生成节点，能辨认失败与取消。
- 状态为等待原型验收。真实渲染器由 [M3-02](sk-030-runtime-integration.md) 接入。主题、完整节点画布和插件调试工作台沿后续任务推进。
