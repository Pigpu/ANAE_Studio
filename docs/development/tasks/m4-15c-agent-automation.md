# M4-15c · Agent 参数包络与激光声复验

- **负责人** A，B 审阅 Agent 工具对 Studio 的影响。
- **前置** [M4-15](m4-15-generate-soundgraph.md) 的 WAV 复验与现有 SDK 的 `envelope.set`。
- **状态** 离线对照与工具影响已独立复验，公共工具待评审，真实包络任务待验。

## 2026-12-04 · Tech Leader 独立渲染

三项 SDK 定向测试通过。现有编辑器 SDK 使用 `envelope.set` 一批写入频率与增益包络，在 Chrome 本地渲染 0.5 秒 WAV。实测首尾约 1720 Hz 和 323 Hz，尾段 RMS 约为中段的 31%。同次独立验收的真实模型草稿仍为约 440 Hz，尾段 RMS 约为 99.8%，因此真实 Agent 激光声保持待验。 [本地包络 WAV](../../../work/tech-leader-m4-conversation/offline-envelope.wav) · [测量对照](../../../work/tech-leader-m4-conversation/wav-review.json)

## 执行交接

真实 Qwen 将半秒激光声的指令转换为固定 440 Hz 正弦与固定增益。SoundGraph、SDK 和当前 Web Audio 已支持音高与增益包络，缺口在 Agent 建议的表达和校验。建议新增受限的参数包络操作，并映射到已有 `envelope.set`。优先用现有 SDK 生成离线扫频和淡出样例作为对照。

公共工具改动前，说明模块目录标记、工具 Schema、Agent SDK 兼容、Studio 显示及事件影响，提交评审。评审通过后同步类型、校验、对应 Schema、样例与测试，把自动化建议经现有草稿事务提交。对照锁定、非自动化参数、时间顺序与数值范围。沿用 SoundGraph 和工程文件格式。

## 验收

用同一句「做一个半秒的科幻激光声，音高从高到低，尾部淡出」生成可编辑的频率和增益包络。浏览器导出约 0.5 秒的真实草稿 WAV。用相同长度的首尾测量窗确认音高下降，尾段 RMS 明显低于中段。保存重开后包络可核对，一次撤销恢复空画布。替身覆盖锁定、非法时间点、越界、不可自动化参数和一次性提交。规格未获批准时交付技术对照及兼容说明，真实验收等待批准。

## 2026-12-04 · 离线包络对照与工具影响（本轮）

### 离线对照

`work/m4-15c/envelope-contract.test.ts`（3 项全过，使用现有 SDK 与 `envelope.set`）：

| 用例 | 结果 |
| --- | --- |
| 激光包络一次提交 | 频率 2000→1200→300 Hz、增益 0.6→0.5→0；两条 `envelope.set` 同批提交，修订只加一；线性插值显示音高随时间下降、末点增益为 0 |
| 非法输入 | 时间点乱序、增益越界（2）、不可自动化参数（compressor.threshold）均返回 `INVALID_GRAPH`，图不变 |
| 锁定节点 | 对锁定 `osc` 写包络返回 `LOCKED_SCOPE`，修订与节点保持原样 |

### 工具影响与提案

见 [impact.md](../../../work/m4-15c/impact.md)：建议新增受限 `set-envelope`（或 `add-node` 的可选 `envelopes`），映射到现有 `envelope.set`。校验覆盖节点/参数存在、`automatable`、数值范围、时间严格递增、锁定、同批一次性提交。影响面：工具 Schema 与 `agent-tools` 校验、Agent SDK 类型、事件描述、编辑器草稿显示与时间轴；旧客户端不发送新工具时行为不变，旧工程的 `NodeInstance.envelopes` 已在 0.2.0 契约内。

### 状态与未完成

规格评审未完成，因此**没有**修改公共工具、没有发起包络版真实激光请求。评审通过后再同步类型、校验、Schema、样例、事件与测试，并补真实 WAV 验收（0.5 秒、首窗高于尾窗、尾段 RMS 低于中段、保存重开、一次撤销）。

### 复跑

```powershell
node --test work/m4-15c/envelope-contract.test.ts
```

## 2026-12-04 · 复评等待与离线补测（本轮）

公共工具仍未评审，本轮**没有**改工具、没有发起真实包络请求。现有 3 项离线对照（`work/m4-15c/envelope-contract.test.ts`）继续通过；Tech Leader 的本地渲染记录（0.5 秒 WAV，首尾约 1720/323 Hz，尾段 RMS 约中段 31%）仍是包络可行性的依据。真实 Qwen 仍只给出静态正弦与增益（约 440 Hz，尾段约 99.8%）。等评审批准后再同步工具类型、校验、Schema、事件描述与真实 WAV 验收。

独立复跑三项离线测试通过。真实包络验收前，先用 [M4-06c](m4-06c-send-entered-instruction.md) 校对发出的 HTTP 指令。工具评审建议采用受限的独立 `set-envelope`，映射已有 `envelope.set`，SoundGraph 和工程文件格式沿用现有版本。

## 2026-12-04 · 等待评审的兼容补测（本轮）

公共工具仍未评审：本轮未改 `agent-tools` 类型/校验，未发真实包络请求。离线对照 3 项继续通过；M4-06c 已证明真实输入正确送达，M4-06b 的 `wet` 修正也已落地。包络版激光声（下扫＋淡出、保存重开、一次撤销）保持待验，等评审通过后接入 `set-envelope` 并补真实 WAV。

Tech Leader 已独立确认真实激光声指令原样到达后端，三项现有 SDK 对照复跑通过。本次真实模型用 LFO、滤波或增益等已有节点给出草稿；实际建议仍缺频率和增益包络。评审点为向 Agent 工具新增可选能力 `set-envelope`，复用 Core 的 `envelope.set` 和现有工程格式。

## 2026-12-04 · 仍未评审（本轮）

公共工具仍未批准。本轮未改 `agent-tools` 类型/校验、未发真实包络请求；3 项离线包络对照继续通过，真实包络激光保持待验。

Tech Leader 独立复跑三项 SDK 测试通过。真实激光验收前，补 [M4-04b](m4-04b-agent-draft-render-duration.md) 的时长对齐，避免把半秒音效固定导出为 1.5 秒。工具评审继续采用新增可选 `set-envelope` 并映射现有 `envelope.set` 的方案。
