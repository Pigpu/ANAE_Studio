# ANAE M2-R 第三批独立复验

2026-12-06 · Tech Leader · M2-R-14、M2-R-14a、M2-R-10

第三批既有用例复跑通过。独立补测发现嵌套定义绕过版本保护、撤销后旧写请求重新生效，以及已发布旧读取器无法打开 SDK 另存后的 v4 工程。普通画布补测确认子图内部节点布局在 v4 重开后丢失。第三批等待返修复验和 Developer A 评审，M2-R-06 未启动，M3 暂停。本批未提交或推送。

## 工作区

Programmer 副本的 Git 根目录为 `work/anae-batch3-20261206`，origin 为 `https://github.com/cks-aoba/ANAE_Studio`，分支 `soundgraph`，HEAD、跟踪引用和 GitHub 当前 `soundgraph` 均为 `faf624b9d0ac444f3c67ce5439b4658a795643cd`。暂存区为空，14 个跟踪文件改动与清单一致。GitHub `main` 在 `7b23fc2a`。验收用 `git archive` 从已核对的提交生成 `work/anae-batch3-tl-20261206`，只覆盖清单内 66 个源码、测试、脚本和必要夹具文件，在验收副本重建生成物。原 Programmer 工作树、暂存区与远端引用保持原状态。本记录和任务更新位于验收副本。

## 独立读数

| 范围 | 结果 |
| --- | --- |
| 项目测试 | `npm test` 678/678，Python 契约 11/11，契约类型检查、`vue-tsc` 和 `npm run build:editor` 均退出 0。目录枚举与实测对账通过，28 个注册定义、27 个模块 ID。 |
| M2-R-14 公共消费者 | Chrome 158 离线 48 kHz 单声道，21 份 WAV、180/180 项通过，事件调度探针通过。公开消费者仅从公共包导入。 |
| M2-R-14a 兼容矩阵 | 当前读者 8/8，2 对 Chrome 原文/往返 WAV 哈希各自相同。独立增加的已发布读取器另存测试失败，见下。 |
| M2-R-10 普通画布 | 82/82 点击、21 份页面 WAV。普通打开、编辑和另存、干净重开、历史宿主采样失声回归通过。P10 页面重开和离线 formal 的 SHA-256 同为 `a7e9327276faa772a87551f4c2be9959774a9f64d48d099fcdd84d6a0c10c8e2`。 |
| 首批、第二批 | 首批 21 组指定等价对照差异为 0，48 请求得到 45 WAV 和 3 个预期 `INVALID_GRAPH`。两批渲染各按预期退出 1，逐例诊断与分析均通过。第二批事件、嵌套深度与顺序、采样、13e 两素材别名、固定旧读取器矩阵全通过。 |

提供的复跑命令和确定性重建顺序见 [第三批交付包](../../work/batch3-20261206/README.md)。读数见 [SDK WAV](../../work/batch3-20261206/evidence/m2r14/wav-analysis.json)、[当前读者矩阵](../../work/batch3-20261206/evidence/m2r14/compat/compat-matrix.json)、[普通画布](../../work/batch3-20261206/evidence/m2r10/ui-session.json)。第一批差异 0 指要求等价的对照，自然节点 ID 的混响尾音按既定容差判定。

## 复现与返修

### M2-R-14b 嵌套版本保护与撤销后的重放

用 `node work/batch3-20261206/tools/tl-third-batch-contract-probes.mjs`。旧读者夹具先按交付包运行 `m2r14a-compat.mts` 和 `legacy-reader-m2r13.mjs`。直接调用 `Inner@0.1.0` 时，`definition.edit` 和 `definition.put` 改同版输出均得到 `LOCKED_SCOPE`。主图改为调 `Outer@0.1.0`、由 Outer 调同一 Inner 后，两入口均成功，展开输出从 220 Hz 变为 440 Hz，实例引用版本不变。要覆盖精确版本的直接、嵌套引用和显式升级；检查两入口失败时状态不变，并保留纯展示元数据可编辑。

提交一次定义编辑、立即重放，再用旧修订提交不同请求，依次得到成功、`replayed:true` 和 `REVISION_CONFLICT`。一次撤销将定义修订从 1 恢复为 0、清空回执，重投原请求得到 `replayed:false` 且再次写入；再次撤销后，之前的冲突请求也成功写入。候选提案描述了撤销清回执，但现行验收矩阵 L 要覆盖修订冲突、幂等与撤销的组合。返修须保证撤销后旧请求无法重新写入，验证图侧命令与定义侧命令、原子回滚、重放和随后基于当前修订的新编辑。

### M2-R-14c 普通另存保留旧定义格式

同一探针中，`v4-pilot-original.json` 的内嵌定义是 0.1.0，发布读者 `50cc31d7` 和固定读者 `2a0de26` 均接受。公共 SDK 普通重写后内嵌定义变为 0.2.0，`50cc31d7` 返回 `INVALID_SCHEMA`（`subgraphDefinitions[0].schemaVersion must be 0.1.0`），`2a0de26` 和当前读者可读。当前读者发声等价的结论成立。普通另存按已批准兼容规则保留未迁移定义的文件形状与 schema 版本；统一运行视图可继续归一。涉及显式转换的契约提案需要 Developer A 评审。复验原文件与默认另存都经过固定读取器，比较展开图、素材及 WAV；连带验证 0.2.0/0.3.0 与 13e。

### M2-R-10a 子图内部布局的 v4 往返

矩阵 J 要求保留布局。交付探针 P10 验定义数量、素材和 WAV。独立 Chrome 补测把 Gain 从 (220, 60) 拖到 (341, 147)，原会话再次进入同版保留新位置。另存后在干净页面重开，同版和后续版均显示 (220, 60)。导出对象中只有主图 layout。定义内部布局目前由 `App.vue` 的 `definitionLayouts` 暂存，v4 打开重置此状态。返修须从普通界面拖动子图内部节点，退出、另存并在干净页面重开，检查版本对应的坐标、已有外部画布坐标和 WAV。格式若需增加可选字段，提供旧读者的实跑结果和变更建议。

[公共契约探针读数](../../work/batch3-20261206/evidence/tl-contract-probes.json) · [Chrome 布局探针](../../work/batch3-20261206/tools/tl-probe-m2r10-layout.mjs) · [布局读数](../../work/batch3-20261206/evidence/tl-layout-reopen.json) · [验收矩阵 J/L](m2-r-subgraph-implementation.md#独立验收矩阵)

## 评审与覆盖范围

- 离线音频读数通过。浏览器试听按钮状态和离线渲染均有覆盖，真实实时音频启动、停止、复播及释放单列到正式验收。SDK 立体声、宿主非 PCM16 解码、实时或其他采样率的目录声明按实际覆盖登记。混响 IR 的有效节点 ID 与自然节点 ID 需分别记录；既有有容差用例继续通过。
- Developer A 第三批评审待确认。评审项包括 SDK 导出与类型归属、定义锁和撤销/幂等及错误码、v4 版本/布局与严格字段策略、素材解析和只读目录的数据来源、渲染后端及证据范围。评审针对返修后的具体提案。定义权限接线与内部/主图历史边界单列验证，界面视觉定稿随 M5。
- Programmer 按 14b → 14c → 10a 分卡留证、统一交付。Tech Leader 独立复验通过且 Developer A 评审通过后，按授权一次提交并推送 `soundgraph`，随后从干净副本完成 M2-R-06。正式通过后恢复 M3。
