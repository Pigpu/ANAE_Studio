# M4-06c · 发送实际输入与多轮语义复验

- **负责人** A，Tech Leader 独立复验。
- **前置** [M4-15b](m4-15b-agent-conversation-preview.md) 左下角对话和 [M4-06b](m4-06b-follow-up-edit-context.md) 混响参数修正。
- **状态** 实际输入转发、真实混响建议、锁定和手调保留已独立复验。保持原音量未通过，转 [M4-06d](m4-06d-reverb-level-preservation.md)。

## 2026-12-04 · Tech Leader 独立复验

浏览器请求原样携带半秒激光声与空间感两条输入。真实 Qwen 给出合法混响（`anae.reverb`，`wet=0.3`、`tailSeconds=1.5`），应用后起音保持锁定，手调增益保留为 0.45。Python 复算两组浏览器 WAV，中段 RMS 分别下降 5.87 dB 和 4.49 dB，因此复合要求只通过混响部分。两组导出均为 0.5 秒，完整混响尾部由 M4-06d 测量。 [浏览器记录](../../../work/tech-leader-agent-levels/m4-06c-real.json) · [WAV 测量](../../../work/tech-leader-agent-levels/wav-review.json)

## 复现与执行交接

在左下角输入「再加一点空间感，保留现在的音量」。对话显示这句输入，但浏览器发出的 `POST /agent/tasks` 的 `instruction` 是「在输出前加一个增益，把音量调低」。编辑器已经取到了输入值，真实／脚本化 HTTP 路径在 `createTask` 处却传入固定常量。后端会继续把收到的指令原样交给 Provider。

范围为编辑器 Agent 请求、本地可复跑回归和交接文档。统一当轮对话、草稿和 HTTP 请求使用同一输入。默认示例只用于对应的空输入策略。沿用现有请求协议，修改工程仍走公共 SDK。请求摘要扩展继续随 M4-06b 评审。

## 验收

用固定音量和空间感两条不同输入验证各自的 HTTP 请求字段，并核对脚本化／真实来源及旧任务隔离。通过后用真实 Provider 复跑空间感，与应用前 WAV 比较。检验锁定起音、原手调值、可撤销性及合法混响或等效处理。若发送无误但结果仍偏离需求，记录对应任务与 WAV，由 M4-06b 完善上下文；依赖包络的尾音验收随 M4-15c 推进。

## 2026-12-04 · 实际输入修正与真实验复（本轮）

### 修复

`generateAgentDraft` 调用 `client.createTask` 时传的是固定常量 `AGENT_INSTRUCTION`，编辑器已取到输入却没用上。改为传当轮 `instruction`；对话、草稿记录、HTTP 请求现在共用同一输入。

### HTTP 证据（CDP 抓取 POST /agent/tasks）

| 对话输入 | 请求 `instruction` | 图 |
| --- | --- | --- |
| 把音量调低 | 把音量调低 | anae-editor，修订 0，1 节点 |
| 再加一点空间感，保留现在的音量 | 再加一点空间感，保留现在的音量 | anae-editor，修订 0，1 节点 |

### 真实复验（5181，Qwen）

| 步骤 | 结果 |
| --- | --- |
| 激光草稿 | 锯齿波＋LFO＋增益，应用后修订 2 |
| 锁定起音、手调增益 | `laser-source` 已锁定；增益改为 0.45 |
| 「再加一点空间感，保留现在的音量」 | 请求字段与输入一致；模型新增 `space-reverb`（anae.reverb），应用后修订 5 |
| 锁定与手调 | 最终 `laser-source` 仍锁定，增益仍为 0.45 |
| WAV | 应用前：0.5 秒、峰值 0.4045、中段 RMS 0.2116、尾段 0.0687；加混响后：峰值 0.3157、中段 0.1077、尾段 0.0347；图与实际 WAV 都发生了变化 |

本轮不再属于“建议偏离需求”的发送问题：输入已正确到达模型，模型也选择了混响。尾音缩短仍依赖包络工具评审。

### 复跑

```powershell
node work/m4-06c/run-m4-06c.mjs          # 两条输入与 HTTP 字段
$env:M4_EDITOR="http://127.0.0.1:5181/"; node work/m4-06c/run-m4-06c-real.mjs
```

产物：[m4-06c-result.json](../../../work/m4-06c/m4-06c-result.json) · [m4-06c-real.json](../../../work/m4-06c/m4-06c-real.json)。
