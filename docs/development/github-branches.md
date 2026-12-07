# GitHub 分支与开发计划

协作仓库为 [ANAE_Studio](https://github.com/cks-aoba/ANAE_Studio)。GitHub 的默认入口是 `main`，当前开发从 `soundgraph` 开始。 [开发路线](../ROADMAP.md) · [任务索引](tasks/README.md)

## 现有分支

| GitHub 分支 | 用途与当前状态 |
| --- | --- |
| [`main`](https://github.com/cks-aoba/ANAE_Studio/tree/main) | 默认分支。本轮整理时位于 `7b23fc2`，包含 v4 进度、项目 README 和标志。M2-R 合并由项目负责人另行确认。 |
| [`soundgraph`](https://github.com/cks-aoba/ANAE_Studio/tree/soundgraph) | M2-R 开发分支，承接首批 `2a0de26` 和已批准的第二批。后续 M2-R-14 → M2-R-10 → M2-R-06 都在这条线上交付。 |
| [`agent-real-model-validation`](https://github.com/cks-aoba/ANAE_Studio/tree/agent-real-model-validation) | 早期真实模型验证和 M2-R 分线前的历史引用，停在 `2a0de26`。从这笔提交可以追溯首批验收和更早的 Agent 试验。 |
| [`chore/sk-000-baseline`](https://github.com/cks-aoba/ANAE_Studio/tree/chore/sk-000-baseline) | 项目初始基线 `11f2e58`，已包含在 `main` 历史。 |
| [`codex/readme-logo`](https://github.com/cks-aoba/ANAE_Studio/tree/codex/readme-logo) | 标志和 README 修改 `cb44d22`，已包含在 `main` 历史。 |
| [`feat/m2-editor-checkpoints`](https://github.com/cks-aoba/ANAE_Studio/tree/feat/m2-editor-checkpoints) | 普通编辑器的旧检查点 `a01ece5`，已包含在 `main` 历史。 |

`soundgraph` 的两条起始历史在 `d5ee641` 汇合。分线时沿用原首批提交，并将当时 `main` 独有的 README 与标志同步到 `soundgraph`。 [M2-R 第二批验收](m2-r-second-batch-closeout-review.md)

## 后续开发与验收基线

| 顺序 | 从哪里继续 |
| --- | --- |
| M2-R 最终验收 | 在 `soundgraph` 逐卡记录公共 SDK、普通画布和最终验收。工程验收基线为 `26e61be8834be46704d2d88c702a81e20d2d9e99`。 [M2-R-06 验收记录](m2-r-06-final-acceptance.md) |
| M3 文本 Agent | 从已验收的 M2-R 提交开始新分支。建议命名 `text-agent`，在 M3 开工时建立。 |
| M4 多模态 Agent | 从已验收的 M3 提交开始。建议命名 `multimodal-agent`，保留现有试验证据供对照。 |
| M5 Studio | 从开发者确认的交接提交开始。建议命名 `studio`，在 M5 开工时建立。 |
| M6 宿主与生态 | 按已排期的宿主各自建立分支，任务编号与验收记录都回链到开发计划。 |

版本交接时记录任务号、分支、完整提交号和验收记录，便于从 GitHub 重建对应状态。这次核对时远端尚无版本标签。需要标记正式版本时，以获准发布的验收提交作为标签位置。

如需缩短 GitHub 分支列表，可以先检查三个已进入 `main` 的旧分支是否还有开放 PR、外部链接或使用者。实际清理另行确认。
