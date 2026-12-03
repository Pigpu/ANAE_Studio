# M2-28b · 防止排队中的旧声音变体覆盖较新的编辑

- **负责人** Developer A。
- **前置** [M2-28](m2-28-seeded-variants.md)。
- **状态** Tech Leader 独立复验通过。 [浏览器结果](../../../work/tech-leader-m2-31/variant/result.json)

## 复现与影响

打开双实例试用工程，在修订 7 生成三个候选。在浏览器中连续触发候选 1 和候选 2 的采纳，中间不等待第一个提交完成。当前两次都通过前置检查，画布变为修订 9；一次撤销留下候选 1 的参数，无法回到原图。采纳时检查的修订与真正执行时取得的修订不同。 [浏览器独立复现](../../../work/tech-leader-m2-28-48/edges/duplicate-adoption.json)

## 执行交接

- 范围为编辑器的变体流程、现有提交队列的内部接线、相关测试和任务记录。沿用命令系统和历史记录，在排队操作真正执行时比较项目会话与生成时的修订，确保候选只对生成它的工程生效。采纳处理中禁止重复触发。成功切换工程时清理旧候选，即使另一个文件使用相同工程 ID 和修订号。
- 验收双触发只提交一次、候选遇到排在它前面的手工修改时被拒绝、切换到同 ID 同修订文件时旧候选失效、第一次采纳后一次撤销恢复原工程。既有试听、锁定、保存及重开保持可用，采纳重开后的 WAV 一致。
- 运行变体定向测试、`npm.cmd test` 和 `npm.cmd run build:editor`，在浏览器重复上述场景。保存修订、参数和实际 WAV 对照。公共命令、SDK 和文件版本沿用现状。回退仅撤本卡的队列防护。

## 2026-12-03 · 实施与验证记录

### 队列防护

- `adoptVariant` 在入口设置 `variantAdoptionInFlight`，采纳期间禁用按钮并拒绝重复点击。
- 生成候选时记录 `projectSession` 和候选 `parentGraphId`／`parentRevision`；`commit` 增加可选 guard，在队列真正执行时再次校验项目会话和图修订。
- 成功打开新工程（含相同 graph ID／revision 的另一文件）时调用 `clearVariantState`，清空候选、错误、父会话和进行中标记；打开失败不清空当前工程。
- 排在候选前面的手工编辑会先执行；随后采纳 guard 发现修订变化，拒绝旧候选并保留手工值。

### 自动检查

```powershell
node --test tests/anae-editor/variants.test.ts
npm.cmd test
npm.cmd run build:editor
```

- 变体测试 3 项通过，新增 `variantAdoptionBlocker` 的工程切换和父修订检查。
- 全套 326 项、契约 11 项、类型检查和编辑器构建通过。

### 浏览器复验

脚本 [`work/m2-28b/adoption-queue.mjs`](../../../work/m2-28b/adoption-queue.mjs)：

1. 在修订 7 生成候选，于同一浏览器回调连续触发候选 1、候选 2 采纳：只提交一次，修订 7→8，A 为 `1602／0.21`；一次 Ctrl+Z 回到 660／0.4，WAV 与基线逐字节一致。
2. 生成候选后立即把 A 改为 700，再触发采纳：手工编辑提交成功，采纳被拒（“候选已过期”），A 保留 700；撤销手工编辑后回到 660。
3. 生成候选后打开同 graph ID、同修订 7 的另一个文件：候选窗口关闭、候选清空，A 回到 660。
4. 重新生成并采纳一次，保存候选；一次撤销恢复基线，新浏览器会话重开 A 1602／0.21，导出 WAV 与保存前逐字节相同。

| 文件 | 左声道 | 右声道 | SHA-256 |
| --- | --- | --- | --- |
| 父工程基线 | 663.2 Hz | 326.3 Hz | `865f0e28…` |
| 重复采纳／单次采纳 | 1600.0 Hz | 168.4 Hz | `dbfaa817…` |
| 撤销后 | 663.2 Hz | 326.3 Hz | `865f0e28…` |
| 重开后 | 1600.0 Hz | 168.4 Hz | `dbfaa817…` |

- 结果：[`work/m2-28b/result.json`](../../../work/m2-28b/result.json) · [`measurements.json`](../../../work/m2-28b/measurements.json) · 样例 [`m2-28b-adopted.soundgraph.json`](../../../work/m2-28b/m2-28b-adopted.soundgraph.json)

### 已知问题

- 采纳 guard 只比较项目会话、graph ID 和 revision；同一修订内绕过 SDK 的外部改写不在保护范围。
- 成功切换工程会清空候选；打开失败保留当前工程和候选，避免用户丢失未采纳工作。
- 候选只覆盖公开数值参数；锁定在 Core 仍有最终保护。
