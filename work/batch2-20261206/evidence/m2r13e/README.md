# M2-R-13e 文件内别名与内容标识重叠

2026-12-06 · Programmer 交付 · 基线 `2a0de26`，在 13d 候选上修复。独立工作副本 `work/anae-batch2-13e-programmer-20261206`。源码补丁已在原 Programmer 副本通过 `git apply --check`。独立复验与契约评审见 [第二批验收记录](../../../../docs/development/m2-r-second-batch-closeout-review.md)。

## 修复

原探针的 A 使用旧声明标识，B 的声明标识与 A 的内容标识相同。修复前，已归一的槽被再次当作文件声明查询，运行时表把 B 当成 A 的依赖。修复后，宿主绑定由原始引用解析。每个子图槽也从原始引用解析一次，同一个素材对象用于归一槽和构造按内容标识寻址的运行时表。所有素材来自本文件已核对的素材映射。无工程格式或公共 SDK 变更。 [修复前读数](tl-alias-overlap-before.json) · [应用源文件](../../../../apps/anae-editor/src/formal-project.ts) · [回归测试](../../../../tests/anae-editor/formal-project-samples.test.ts)

## 实测

| 检查 | 结果 |
| --- | --- |
| 原反例 | 修复前运行时表只收录 B。修复后收录 A，原探针两份 WAV 字节相同，SHA-256 均为 `32af584f6bf20385a32dc66c1c0cb0540cf366711b663eb2c8258e54db2543f4`。 |
| 两份素材 | 嵌套槽使用 A，宿主绑定使用 B。内容标识对照、别名重叠及反转声明顺序均产生相同的 48 kHz 双声道 WAV，已比较实际文件字节，SHA-256 为 `9dbd60fffa576b706e223e1dfb33144881601e1e4cb51251dadadc5b9dfc0efc`。 |
| 普通画布 | 冷打开、热打开、反转声明顺序、使用目录另存与新页面重开均得到相同 WAV 哈希。下载的 v4 工程嵌入两份素材，定义槽、宿主绑定和素材表使用正确的内容标识。三个原始输入文件 SHA-256 均保持一致。 |
| 13c／13d 回归 | 13c 缺素材的冷／热普通界面探针 9 项通过。13d 的 8 份 formal WAV、四组逐字节对照通过。 |
| 第一批音频回归 | 48 个请求生成 45 份 WAV，三个拒绝按预期发生。两批渲染命令退出 1，两个分析脚本退出 0。21 组对照差异样本均为 0。 |
| 项目 | 622 项 Node、11 项 Python 契约、契约类型检查和编辑器构建通过。专项 11 项，其中新增的回归在修复前失败，修复后通过。 |

普通画布的测试从用户打开和另存入口发起，在浏览器中读取实际离线 WAV。真实可听的实时试听沿用上一轮证据范围。 [浏览器读数](result.json) · [修复后原探针](../m2r13d/tl-alias-overlap-probe.json) · [缺素材回归](../m2r13c/ui-session.json)

## 复跑

在本副本根目录执行。浏览器驱动从独立无头 Chrome 启动 Vite，默认端口为 5193 和 9356。

```text
node work/batch2-20261206/tools/tl-probe-alias-overlap.mjs
node work/batch2-20261206/tools/probe-m2r13e.mjs
node work/batch2-20261206/tools/probe-m2r13c-session.mjs
node work/m2-r-07-09/tools/render.mjs work/batch2-20261206/evidence/m2r13d/render-input.json
node work/batch2-20261206/tools/analyze-m2r13d.mts
npm test
python -m unittest discover -s tests/contracts -p "test_*.py"
node node_modules/typescript/bin/tsc -p packages/contracts/tsconfig.json
npm run build:editor
```

首批音频按交付包第 4 节的 build → render → analyze 命令复跑。五份 13e WAV 和另存文件由复跑生成，原始副本保留在本地。 [交付包](../../README.md#4-复跑命令)

13e 的改动集中在 `apps/anae-editor/src/formal-project.ts`、`tests/anae-editor/formal-project-samples.test.ts`、上述证据与两个探针，以及任务卡、任务索引、STATUS 和 PROGRESS。原候选 `work/anae-batch2-20261206` 与 Tech Leader 复验副本均保留原状。本交付未提交或推送。
