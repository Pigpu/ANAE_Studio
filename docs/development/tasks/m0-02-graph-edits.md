# M0-02 · SoundGraph 编辑与保存

- **负责人** A。**依赖** [M0-01](m0-01-preview.md) 和 0.1.0 契约草案。
- **范围** `packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、实验页编辑入口和引擎测试。
- **交付** SDK 从当前修订提交 SoundGraph 补丁。界面和有限的本地短指令复用此入口。
- **验收** 保存 880 Hz 后播放新修订。用旧修订发出修改应返回 `REVISION_CONFLICT`，保存 9000 Hz 应失败，两种请求均保留已保存状态。自动测试另覆盖原子回滚、锁定和同 ID 请求重试。
- **记录** SoundGraph `e2b4b08`、Core `dde8ec3`、SDK 到实验页的集成 `01aaa51`。[详细验收](sk-010-core.md#anae-core-独立验收)
