# ANAE 当前状态

## 当前阶段

**M2-R-14d、14e 技术复验通过。** 696 项 Node、11 项 Python 契约、类型检查、构建和前两批回归通过。Developer A 已批准第三批公共契约。M2-R-06 正式验收待完成。 [收尾独立复验](development/m2-r-third-batch-closeout-review.md)

## 第三批返修结果

- **M2-R-14b**：`definition.edit`/`definition.put` 的结构保护改为按精确版本计算主图可达闭包（直接 + 嵌套定义递归），Outer→Inner 场景不再能同版改输出；失败原子、状态不变；显式新版本 + `call.upgrade` 可用。撤销改为修订单调推进并作废被撤销的 editId/commandId：旧定义请求、旧修订请求与旧图命令均不能重新写入，基于新修订的新编辑正常提交；覆盖图/定义操作、重放、冲突、原子回滚。TL 原探针的四组 guard 与撤销组合在适配探针 11/11 通过。
- **M2-R-14c**：公共读取仍返回归一视图，同时以 in-memory provenance 保留原始定义形状；默认 v4 另存对未迁移定义按原 schemaVersion/形状写出（0.1.0 顶层 `output`、无 `source`；0.2/0.3 原样），显式 `migrateDocumentDefinitions()` 才归一。固定旧读者矩阵 12/12 `allOk`：0.1.0 原文与默认另存均被 published `50cc31d7`、previous `2a0de26` 接受；0.2/0.3/13e/13c/13d 的展开图、素材/采样槽/handle 与源文件 sha 保持；Chrome formal 8/8 对 WAV 逐字节相同。
- **M2-R-10a**：SDK 新增可选 v4 字段 `definitionLayouts`（严格校验、仅非空写出、无字段文件不新增、其它未知字段仍拒）；画布内部编辑按定义版本保存/恢复内部节点坐标，退出保存写新版本 key、旧版本 key 不变、主图 layout 不变；TL 布局探针修复后 82/82，当前版本 0.1.3 干净重开恢复 (341,147)（旧版本 0.1.0 保持 (220,60)），画布补充探针 12/12。旧读者接受含字段文件但自身另存丢弃该字段，已列为兼容提案边界。

## 回归读数

- Node 695/695、Python 契约 11/11、契约 TypeScript 0、`vue-tsc --noEmit` 0、`npm run build:editor` 0。
- M2-R-14：消费者 21/21 WAV、180/180 检查；14a 兼容矩阵 8/8、Chrome 原文/往返 sha 相同；14c 固定读者 12/12、Chrome 8/8 对 sha 相同；14b 适配 TL 探针 11/11、专项 4 项。
- M2-R-10：原 82/82 点击检查与历史失声/双版本/内部编辑/v4 另存回归通过；10a TL 布局探针 82/82 + 补充 12/12；页面 WAV 与离线 formal 逐字节一致。
- 首批 21 组 WAV 对照 allPassed、差异样本 0（48 请求/45 WAV、3 个预期拒绝）；第二批 M1-06、M2-R-11、12a、13a、13b、13c、13d、13e 与固定旧读取器矩阵全部 allPassed。

## 当前卡点与风险

- 14b：多步撤销/重做、同批删除父/子定义的完整事务矩阵未做；撤销后修订单调推进与作废 id 的错误码待 A 评审。
- 14c：显式迁移的触发/提示、`definitionFormats` provenance 公共形态待 A 评审；0.1.0 端口文本编辑需新版本。
- 10a：旧读者接受含 `definitionLayouts` 文件但自身另存会丢弃该布局（additive“可读不可保留”）；内部布局不进主图撤销历史；新字段是否冻结待 A 评审。
- 既有未覆盖项保持：实时可听试听/释放、SDK 立体声与非 PCM16 解码、封装内混响逐字节一致、定义权限/锁、内部编辑撤销边界、界面视觉定稿随 M5。
- Developer A 已批准第三批公共契约。旧版 Studio 另存会丢掉内部布局，纳入已批准的兼容边界。

## 下一份交付

Tech Leader 从第三批提交的干净副本按 A–L 矩阵完成 M2-R-06。正式通过后恢复 M3。

[证据和历史变更](PROGRESS.md) · [任务索引](development/tasks/README.md)
