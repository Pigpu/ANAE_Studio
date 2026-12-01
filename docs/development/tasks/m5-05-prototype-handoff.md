# M5-05 · 整体原型验收与 Studio 交接

- **负责人** A、B。
- **前置** [M2-31](m2-31-manual-prototype-acceptance.md)、[M4-08](m4-08-agent-prototype-acceptance.md)、[M5-04](m5-04-benchmark-and-listening.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 确认 B 可以接手的原型、契约、示例工程和事件流。记录验收结果和真实交接基线。
- **改动范围。** `docs/development/`、`docs/contracts/` 的交接说明和工作区内的共享样例。
- **实现顺序。** A 演示 Manual、Agent 和 Advanced，B 从交接基线启动并复验同一工程。双方确认 Runtime 版本、兼容范围和需要补的任务。
- **边界与回归。** 核对本地与远程基线、可复现启动方式、授权素材，以及无模型密钥时的手动和演示路径。

## 验收

在交接的工作区里新开一次环境，完成手动修改、Agent 任务和 Advanced 候选对照，由两位维护者确认 M3-01 可启动。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
