# M4-21 · 多模态 Provider 与输入契约试验

- **负责人** A，B 评审前端契约。
- **前置** [M4-01 真实 API](m4-01-agent-service.md)、[Agent 规格](../../contracts/agent-specification.md)和 [Agent SDK 规格](../../contracts/agent-sdk-specification.md)通过评审。
- **状态** 评审前交付已独立复核。六项离线测试和夹具读取通过，公共接口与真实多模态调用待评审。
- **执行范围** 后端 Provider 和任务上下文、授权的研究夹具、Agent SDK 原型和契约测试。保留文本入口。先用 Qwen Omni 验文字、图片、参考音频以及组合输入，再测原生工具调用及工具结果回传。按模型、区域、接口、模式记录实际能力。如果组合调用失败，实测「分析摘要 → 文本工具建议」路径。视频只保留类型和能力标志。
- **验收** 用授权样例得到可校验的分析或工具结果。覆盖不支持组合、超限、失败与取消。确认旧文本路径可复跑，密钥、媒体原文和私有元数据不进入公开日志或事件。
- **本轮固定场景** 准备一段可分享的短脚步音频和一张地面材质图。记录图片、音频、组合输入及工具回传的实际效果。场景相关判断写成设计推断。规格评审前可以准备夹具、离线测试与兼容性说明，公共接口实施按评审结论推进。

## 2026-12-04 · 评审前夹具与离线契约（本轮）

### 评审状态

`docs/contracts/agent-specification.md` 与 `agent-sdk-specification.md` 仍标注「多模态扩展为评审草稿」。按本卡要求，本轮不新增公共类型、不改 HTTP Schema、不发起真实多模态请求；只交付夹具、离线测试和兼容性说明。

### 夹具

| 文件 | 内容 | 大小 |
| --- | --- | --- |
| `tests/fixtures/multimodal/footstep.wav` | 自制 0.35 秒脚步：噪声脉冲 + 72 Hz 衰减 + 起始点击 | 33,644 B |
| `tests/fixtures/multimodal/ground-concrete.png` | 自制 128×128 程序化混凝土纹理 | 18,659 B |

两者由 `work/m4-21/make-fixtures.mjs` 用固定种子生成，可重复产出相同字节，许可证为 CC0，不含真人录音或第三方素材。说明见 `tests/fixtures/multimodal/README.md`。

### 离线契约测试

`work/m4-21/media-contract.mjs` 是评审前的原型（不在公共包里），`media-contract.test.mjs` 6 项全过：

| 用例 | 结果 |
| --- | --- |
| 授权夹具的图片＋音频组合 | 通过，消息只含 `image_ref`/`audio_ref` 与角色，不含字节 |
| 视频与未知 kind | `UNSUPPORTED_MEDIA_COMBINATION` / `INVALID_SCHEMA` |
| 不支持的 MIME、重复 id | `UNSUPPORTED_MEDIA_TYPE` / `INVALID_SCHEMA` |
| 图片超 5 MB、音频超 10 秒 | `MEDIA_TOO_LARGE` / `MEDIA_TOO_LONG` |
| 已取消的请求 | `CANCELLED`，不进入 Provider |
| 纯文本路径 | 通过，无 `media` 字段 |

兼容性说明见 [compatibility.md](../../../work/m4-21/compatibility.md)：新增 `media` 为可选字段，旧客户端与旧工程不受影响；Studio 需要上传入口；事件只回公开摘要；未实现时回退为 `UNSUPPORTED_CAPABILITY`。

### 纯文本路径

本轮 M4-15 的真实请求（`task-2`）与 M4-01c 的日志测试都走纯文本路径，未受原型影响。真实多模态调用（图片、音频、组合、工具回传）**未执行**，等规格评审通过和授权范围明确后补测。

### 设计推断（非实测）

- 脚步与地面材质更适合影响材质/空间描述，不应直接当作波形参数；没有视觉分析结果前，模型不应从图片推断具体 DSP 数值。
- 若组合输入与工具调用不能在同一请求完成，优先走「经校验的分析摘要 → 文本工具建议」，并以真实调用记录为准。

### 复跑

```powershell
node work/m4-21/make-fixtures.mjs
node --test work/m4-21/media-contract.test.mjs
```
