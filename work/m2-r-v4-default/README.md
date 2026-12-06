# v4 普通入口验收

2026-12-06，项目负责人确认让 Studio 的普通「打开」支持 v4。页面入口使用现有 v4 读写实现。已打开的 v4 工程另存仍为 v4，v1／v2 工程沿用现有读写路径。

| 浏览器场景 | 独立结果 |
| --- | --- |
| 普通按钮打开 v4 双实例，改一路、另存及重开 | 12 项通过。另一实例参数保持原样，右路 0 个样本变化，编辑后与重开 WAV 相同。 [读数](results-subgraphs/ui.json) |
| 普通按钮打开含采样素材及两个旧标识的 v4 | 15 项通过。冷、热会话分别另存，两条绑定均指向同一份正确素材，重开 WAV 逐字节一致。 [读数](results-assets/ui.json) |
| 普通按钮打开 v1／v2，另测 v3 文件分流 | 5 项通过。v1／v2 能打开。v3 从普通按钮得到试用入口提示，当前工程保持原样，再用「子图试用」可打开。 [读数](results-compatibility/ui.json) |

实际浏览器使用 `http://127.0.0.1:5173/` 和独立 Chrome。519 项 Node、11 项 Python 契约、契约类型检查及编辑器构建通过。

从工作区启动 Studio，以独立 Chrome 的调试地址设置 `ANAE_CHROME`，将 `ANAE_EDITOR` 设为 `http://127.0.0.1:5173`。依次运行 `node work/m2-r-v4-default/probe/subgraphs.mjs`、`node work/m2-r-v4-default/probe/assets.mjs` 和 `node work/m2-r-v4-default/probe/compatibility.mjs`。每次复跑自动生成新的结果目录。

主分支进度快照独立复跑了上述 32 项浏览器检查。该快照另通过 480 项 Node 测试、11 项 Python 契约、契约类型检查和编辑器构建。公共 SDK、素材迁移的完整验收和通用子图开发由 M2-R-06 汇总。
