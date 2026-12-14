# M3-04a · Sound Planning 定向返修报告

2026-12-14 · Programmer 自测通过，待 Tech Leader 独立复验

基线 `3ee46d2`（M3-04 交付），验收记录 `b48c684`，分支 `feat/m3-01-model-provider`。
未切分支、未提交、未推送、未合并 main，未触碰 5199 与 `work/tl-04/` 的验收证据。
本报告覆盖 I-019（P1）、I-020（P2）、I-021。

## 1. 结论

| 问题 | 结论 |
| --- | --- |
| I-019 映射误报（P1） | **已修复。** 映射不再以「id 存在」判定实现：逐项核对模块版本、参数值、包络点、连线两端端口、输出端点与音频通路；共享输出被破坏会同时降级依赖它的声层；差异进入自动修复预算，预算耗尽后如实报 `partial`，不再出现「静音却 3/3 实现」。 |
| I-020 Schema 偏差（P2） | **已修复。** 两份实存历史现已通过公开 Schema（0 错误）。补齐 `plans`、`project.fileSha256`、`message.draft`、完整草稿记录与 `graphOperation`；计划正文改为引用版本化 SoundPlan 契约并使用 `urn` 注册表校验；`model.usage` 规范为 camelCase 并保留旧 snake_case 读取分支。 |
| I-021 试听后应用超时 | **属于自动化缺陷，不是产品缺陷。** 根因是测试脚本在计划卡展开后没有把思考面板滚回底部，应用按钮落在面板可视区之下并被输入条覆盖；撤销/重做一项则是玻璃菜单动画未结束时点击。已按用户操作方式修正脚本并改为点击前做命中测试；产品代码未因此改动。 |

## 2. 各项根因

### I-019 · 映射只校验了「id 存在」

`map_plan_to_graph` 的三处缺口：

1. **共享节点只查存在性。** `shared` 段只比对 `nodeIds` 是否出现在候选图里，完全不检查共享节点的参数与包络。`metal-out` 的 `gain` 从 0.6 改成 0、包络值全部归零，共享段仍报 `implemented`。
2. **连线只查 id。** 声层的 `connectionIds` 只判断「这个 id 在候选图里存在」，没有比对 `from`/`to` 的节点与端口。交换混音器目标端口后 id 不变，于是仍判实现。
3. **没有音频通路与输出端点的核对。** 只要有节点就叫实现，无法发现某层其实没有接到输出、或输出端点被改到别处。

修复前的独立复现（`work/tl-04/review.py`）显示三个变体都是 `3/3 implemented`，其中 `silence` 渲染 peak 0。

### I-020 · Schema 落后于真实序列化

历史文件实际写入了 M3-02c/M3-03/M3-04 的增量字段，而 `agent-project-history.v1.schema.json` 仍停在 M3-02b 的形状：

- 根缺 `plans`；`project` 缺 `fileSha256`；
- `message` 缺 `draft`，且 `status` 仍只允许三个终态词（写入方在有草稿时会把草稿状态写到消息上）；
- `draft` 缺 `instruction`/`operations`/`draftGraphRevision`/`latencyMs`/`model`/`provider`/`usage`/`planId`；
- 计划里的 `model.usage` 保存的是 Provider 适配器的原始计数（`input_tokens`/`output_tokens`/`reported`/`synthetic`），而 SoundPlan 契约写的是 camelCase 四键。

### I-021 · 应用按钮在面板可视区之外

失败时的 DOM 证据（本地按下图复现 Tech Leader 的 1920×1080）：

```json
{"disabled":false,"text":"应用到工程",
 "rect":[873,898,1628,1709],"viewport":[1920,1080],
 "hit":"DIV.bottom-dock-bar","hitIsButton":false,
 "scroll":[111,850,28,834,733]}
```

- 思考面板可视区是 y∈[111,850]，按钮在 y∈[873,898]：**在面板可视区之下**。
- 点击坐标落点的元素是输入条 `DIV.bottom-dock-bar`，不是按钮，所以没有发出 apply 请求。
- 面板此时 `scrollTop=28`（最大 101）：前一步「展开计划卡」把面板滚离底部后，面板按设计不再强制回到底部（`nearBottom` 机制），于是动作行留在折叠处之下。用户需要自己往下滚——产品行为正确，脚本没有模拟这一步。

## 3. 实际修改范围

| 文件 | 修改 |
| --- | --- |
| `services/anae-api/anae_agent/soundplan.py` | 重写 `map_plan_to_graph`（节点/模块/参数/包络/连线端点/输出/音频通路/共享块）；新增 `_close`、`_envelope_mismatch`、`_endpoint_matches`、`_forward_path`、`mapping_differences`、`mapping_diagnostics`；`check_operation_conformance` 增加包络点比对；`plan_operations(catalog)` 补默认参数；`bind_host_identity` 规范化 `model.usage`/`synthetic`；映射输出确定性排序与 `pathConnectionIds`、`shared.reason`、`output` 字段；容差常量。 |
| `services/anae-api/app.py` | 首次尝试按计划一致性做修复门禁；构建成功后用映射差异驱动既有修复预算并重检；`plan.mapping`/`plan.partial` 带 `shared`/`output`/`differences`；`repair.stopReason` 如实为 `completed`/`mapping_incomplete`；尝试记录带 `mapping` 摘要。 |
| `docs/contracts/sound-plan.v1.schema.json` | 映射新增可选 `output`、`shared.reason`/`parameterTargets`、`pathConnectionIds`；`parameterTarget.actualValue` 允许说明文本；`model.usage` 规范/旧形状二选一 + `model.synthetic`。 |
| `docs/contracts/schemas/agent-project-history.v1.schema.json` | 根 `plans`、`project.fileSha256`、`message.draft` 与状态词、完整 `draft`、`graphOperation`、`planRecord`（计划正文 `$ref` 到 `urn:anae:contract:sound-plan:v1`）。 |
| `docs/contracts/examples/sound-plan-{metal,engine}.v1.json` | 用真实宿主函数重算并重写（映射、`model.synthetic`）。 |
| `packages/anae-api-client/src/sound-plan.ts` | 映射与模型类型同步（`pathConnectionIds`、`shared.reason/parameterTargets`、`output`、`model.synthetic`、usage 兼容说明）。 |
| `apps/anae-editor/src/panels/AgentSoundPlanCard.vue` + 三语 i18n | 「未实现部分」新增共用输出路径条目，显示状态与原因。 |
| `scripts/browser-verify.mjs` | `revealPanelBottom`、`clickWhenHittable`；应用步骤先回到底部并做命中测试；菜单项等待动画结束并命中测试；新增 `m3-04.apply-undo-redo`、`m3-04.save-reopen-plan`、`m3-04.partial-mapping-shown`。 |
| `tests/sound-plan/test_mapping_verification.py`（新） | 26 项结构核对回归（含脚步/引擎/天气与等价实现）。 |
| `tests/sound-plan/test_history_schema.py`（新） | 11 项真实写入/读回/Schema 一致性、隐私与版本兼容反例。 |
| `tests/sound-plan/test_planning_pipeline.py` | 新增 5 项真实 HTTP + 真实隔离构建 + 真实渲染的返修回归。 |
| `tests/sound-plan/test_sound_contract.py`、`test_schema_samples.py`、`tests/agent-history/{samples.py,test_contract_samples.py}` | 跟随更强的映射与新增契约成员更新断言。 |

没有新增第二套引擎/系统，没有改 Studio 整体布局，没有实现 M3-06/M3-07/M3-10 的内容。

## 4. 修复前后对照（Tech Leader 的同一份复现）

同一份 `work/tl-04/review.py` 形状，在修复后重跑（`work/m3-04a/review.py`、`review.log`）：

| 变体 | 修复前 | 修复后 |
| --- | --- | --- |
| control | 3/3 implemented，shared implemented，peak 6025 | 3/3 implemented，shared implemented，peak 6025，`repair.used=0` |
| silence | **3/3 implemented**，peak **0** | **0 implemented / 3 partial**，shared `partial`（`gain 计划 0.6，实际 0`；`第 1 个包络值计划 0.9，实际 0`），`repair.used=1`，`stopReason=mapping_incomplete`，`plan.partial` 已发，peak 0 |
| routing | **3/3 implemented** | **1 implemented / 2 partial**（`wire-low-mix 终点计划 metal-mix.in1，实际 metal-mix.in2`；`wire-high-mix … in2 → in1`），`repair.used=1`，`plan.partial` 已发，peak 6025 |

`sound-planning` 场景新增的 `m3-04.partial-mapping-shown` 在真实 Studio 里验证同一件事：计划卡把两层都标成「部分实现」，并在「未实现部分」写出 `共用输出路径 · 部分实现` 与含 `gain` 的原因。

## 5. 正常与异常候选的映射结果

映射现在的判定链（`soundplan.map_plan_to_graph`）：

| 检查 | 失败时 |
| --- | --- |
| 节点存在（层节点 + 共享节点） | `missing` / `partial` |
| 模块 id 与版本一致 | `partial`，写明计划值与实际值 |
| 计划声明的参数值（容差 1e-6） | `partial`，`parameterTargets` 记录计划/实际 |
| 计划声明的包络（点数、时间点、数值） | `partial`，写明第几个点 |
| 连线存在且 `from`/`to` 节点与端口一致 | `partial`，`missingConnectionIds` |
| 工程输出端点等于计划输出 | 全部 `partial`，`output.matches=false` |
| 每个声层节点经健康节点到达输出 | `partial`，`outputPath=false` |
| 依赖的共享路径健康 | 共享 `partial`，依赖层同样降级 |

等价实现不被拒绝（`tests/sound-plan/test_mapping_verification.py::EquivalenceTests`）：
额外的辅助节点与连线（进入 `unmappedNodeIds`）、浮点尾差（0.6 与 0.6+1e-12）、计划未声明的额外参数、
节点与连线的顺序不同，都保持 `implemented`。

## 6. 原生渲染 PCM 指标

| 变体 | 预览 WAV 字节 | PCM16 peak |
| --- | --- | --- |
| control | 96 044 | 6 025 |
| silence | 96 044 | **0** |
| routing | 96 044 | 6 025 |

`silence` 的 peak 0 与映射的「0/3 实现」一致：结构上共享输出被归零，映射说的是实话。
`routing` 听感不变（混音器输入对称），但计划声明的连线端点确实没被遵守，映射据此判 `partial`——
这正是本轮要求「不能仅凭 id 存在就判定成功」的点。

## 7. 实存历史 Schema 验证结果

- `work/tl-04/sessions` 下两份真实历史：修复前各自 14 条 Schema 错误 → **修复后 0 条**。
- 4 条嵌入计划与其映射：修复前 `model.usage` 全部不合规、旧映射缺 `output`/`shared.reason` → **修复后 0 条**。
- 新写入路径（`tests/sound-plan/test_history_schema.py`，11 项）：真实 `write_history` → 读盘 JSON → Schema 校验；
  首次保存、重开后再保存、另存为各自校验；嵌入计划与映射单独用 SoundPlan 契约校验；
  隐私字段（`reasoning`/`apiKey`）与未知操作类型仍被拒绝；未知计划版本以 `unsupported-version` 只读保留。
- 兼容性：新增成员全部可选（`plans`、`output`、`shared.reason`、`draft.instruction`/`operations`），
  M3-02a/02b 时代的旧文件仍然合法——`tests/agent-history` 86 项保持通过。
- 旧计划里的 snake_case `model.usage` 由 Schema 的 legacy 分支与 TypeScript 读取端同时兼容。

## 8. 试听后应用的真实浏览器证据

在隔离服务（`work/m3-04a/sessions`、端口 25402、独立设置文件、构建产物 `apps/anae-editor/dist`）上：

| 场景 | 分辨率 | 结果 |
| --- | --- | --- |
| `sound-planning` | 1920×1080 | **10/10**（另 1 项环境检查通过） |
| `sound-planning` | 1600×900 | **10/10** |
| `agent-draft` | 1366×768 默认 | **13/13** |
| `agent` | 默认 | **26/27**（失败项 `agent.thinking-toggle`，与 Tech Leader 本轮 `work/tl-04/agent.log` 相同的既有 I-001） |

`m3-04.preview-apply` 的完整链路：计划 → 候选构建 → 查看计划 → 试听（96 044 字节 WAV，工程修订不变）→
应用到工程 → 修订 1→2（只增一次）→ 撤销 2→3（草稿节点移除）→ 重做 3→4（节点恢复）→ 保存 → 重开
（计划只读恢复、不重新调用模型）。点击位置由命中测试确定（1920×1080 为 1669,819；1600×900 为 1349,639）。

## 9. 测试命令、数量与失败项

| 命令 | 结果 |
| --- | --- |
| `npm run build`（vue-tsc + vite） | 通过，`✓ built in 427ms` |
| `npm test` | **856 通过 / 0 失败 / 0 跳过** |
| `tests/sound-plan` | **131 通过 / 0 失败** |
| `tests/project-history` | **67 通过 / 0 失败** |
| `tests/programming` | 25 通过 |
| `tests/script-execution` | 19 通过 |
| `tests/agent-history` | 86 运行 / 85 通过 / 1 跳过（既有跳过） |
| `tests/agent-provider` | 76 通过 |
| `tests/python-core` | 357 通过 |
| `tests/python-sdk` | 161 通过 |
| `tests/anae-api` | 92 通过 |
| Python 合计 | **1014 运行，1013 通过，1 跳过** |
| 浏览器 | sound-planning 10/10（两种分辨率）、agent-draft 13/13、agent 26/27 |
| `git diff --check` | 干净 |

失败项只有 `agent.thinking-toggle`，与本轮改动无关（Tech Leader 本轮验收日志中同样失败），已在 I-001 登记。

## 10. 仍未验证的事项

- **真实模型未运行**（无授权凭据，未读取任何私人 Key）：规划质量、声层设计合理性、材质差异的听感区分、
  真实调用成本与时延仍无结论。本轮所有浏览器/HTTP 证据来自确定性 Provider，只证明流程与结构核对。
- **未做听评**：映射只证明工程结构符合计划，不证明声音好听；`routing` 变体的听感与 control 相同，映射仍判 `partial`，
  说明结构一致性不等于听感一致。
- `agent.thinking-toggle`（I-001）仍是既有问题，本轮未处理。
- 动态控制（外部参数/事件/状态）仍为 `unsupported`（I-016），留给 M3-10。

## 11. 剩余普通问题

| 编号 | 级别 | 状态 |
| --- | --- | --- |
| I-019 | P1 | 已修复（本轮） |
| I-020 | P2 | 已修复（本轮） |
| I-021 | — | 判定为自动化缺陷，已修复脚本（本轮） |
| I-001 | P2 | 既有，未处理（`agent.thinking-toggle`） |
| I-016 | P3 | 设计边界，留给 M3-10/M6 |
| I-017 | P3 | 计划历史配额，留给 M3-11 |
| I-018 | P3 | 计划卡不做画布定位，留给 M3-11 |
| I-022 | P3 | 新增：映射容差是固定常量（参数 1e-6），若将来出现需要按参数类型放宽的场景再评估 |

## 12. 复现步骤

```powershell
# 1. 结构核对（不需要服务）
$env:PYTHONPATH = "$PWD\services\anae-api;$PWD\packages\anae-core\python"
.\.venv\Scripts\python.exe -B -m unittest discover -s tests/sound-plan -v

# 2. Tech Leader 的三个变体（需要本机原生库）
$env:ANAE_NATIVE_LIBRARY = (Resolve-Path 'work\m2-5-native-engine\build\anae-native.dll').Path
.\.venv\Scripts\python.exe -B work\m3-04a\review.py

# 3. 真实历史 Schema 校验（对任意历史目录）
.\.venv\Scripts\python.exe -B work\m3-04a\check_history_schema.py work/tl-04/sessions

# 4. 浏览器（独立端口与会话目录，不动 5199）
node scripts/browser-verify.mjs --base http://127.0.0.1:25402 `
  --scenario sound-planning --sessions work/m3-04a/sessions `
  --out work/m3-04a/browser1920 --width 1920 --height 1080
```

未提交、未推送、未启动 M3-05。
