# M2-R-13d 证据：内嵌素材旧标识重映射

2026-12-06 · Programmer 候选实现与证据（未提交、未推送）· 基线 `2a0de26` · 工作副本 `work/anae-batch2-20261206`

复验反例：[m2-r-second-batch-closeout-review](../../../../docs/development/m2-r-second-batch-closeout-review.md) 的「M2-R-13d 内嵌素材旧标识重映射」。

## 0. 复跑顺序（仓库根目录）

```text
# 1) 生成夹具（旧标识/内容标识四组对照：普通、嵌套、旧 v4 宿主绑定、同内容多标识）
node work/batch2-20261206/tools/build-m2r13d-cases.mts
# 2) formal 渲染 8 个工程
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json
# 3) WAV 对照分析
node work/batch2-20261206/tools/analyze-m2r13d.mts
# 4) 真实编辑器 UI：打开/另存/干净页面重开（需要完全访问 shell，5193/9356 端口）
node work/batch2-20261206/tools/probe-m2r13d-session.mjs
# 5) Tech Leader 原探针（修复后）
node work/batch2-20261206/tools/tl-probe-embedded-alias.mjs
# 6) 13c 冷/热缺素材一致性（13d 保持该规则）
node work/batch2-20261206/tools/probe-m2r13c-session.mjs
```

## 1. 修复

`resolveFormalProjectSampleUsage` 先按声明 ID 从 `loadProjectAssets().resolved` 取素材，再把子图槽 remap 成内容 ID；随后用内容 ID 查同一映射时漏掉已解码素材。修复：用 resolved 值再建一个内容 ID 索引，解析顺序为“声明 ID → 本文件素材内容 ID”，不读取会话素材缓存（13c 规则保持）。

涉及文件：`apps/anae-editor/src/formal-project.ts`（解析纯函数）、`tests/anae-editor/formal-project-samples.test.ts`（新增 5 项：旧标识、同内容多标识、嵌套+旧宿主绑定、内容槽+别名文件、真正缺素材 warm 不补）。

## 2. 实际读数

| 项目 | 读数 |
| --- | --- |
| formal WAV 对照（4 组：普通/嵌套/旧宿主绑定/同内容多标识） | `wav-analysis.json` 5/5 检查、4 组 byte-identical；源文件 sha256 不变 |
| 普通打开 + 另存 + 干净页面重开（真实 UI） | `ui-session.json` 13/13：冷/热旧标识工程均渲染内容标识对照同 sha256（`32af584f…`）；另存 v4 素材数 1 且定义槽已归一到内容 ID；重开同 sha256；原文件不变 |
| Tech Leader 原探针（修复后） | `tl-embedded-alias-after.json`：aliasCold/aliasWarm 渲染成功且 sha256 = canonical `32af584f…`；loadedIds/slotIds 均为内容 ID；不再有缺素材提示 |
| 真正缺素材冷/热（13c 规则） | [missing-cold-warm.json](missing-cold-warm.json)：冷/热 status 与 `INVALID_GRAPH` 定位逐字段相同（13c 探针重跑 allPassed） |
| 同内容多标识 | alias-multi 两个声明 ID 的素材只登记一个内容 ID，槽全部归一；WAV 与单内容 canonical 工程 byte-identical |
| 嵌套采样槽/旧 v4 宿主绑定 | 均与内容标识对照 byte-identical；宿主绑定 resolvedBindings.assetId 为内容 ID |

## 3. 未覆盖

- UI 点击级只覆盖普通（单层）旧标识工程的打开/另存/重开；嵌套与同内容多标识的另存由 formal 渲染与 Node 测试覆盖。
- 真实可听试听、多素材/立体声的旧标识组合未额外跑浏览器（与 13b/13c 未覆盖项一致）。
- 解析纯函数保持编辑器内部；M2-R-14 再讨论公开能力。

## 4. 文件

```
evidence/m2r13d/
├── README.md
├── inputs/                 # 4 组旧标识/内容标识 v4 + manifest
├── render/                 # 8 份 WAV + results.json
├── wav-analysis.json       # formal 对照 5/5
├── ui-session.json         # 普通打开/另存/重开 13/13
├── tl-embedded-alias-after.json   # TL 原探针修复后读数
└── missing-cold-warm.json  # 13c 缺素材冷/热一致性重跑
```