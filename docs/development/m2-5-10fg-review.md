# 2026-12-13 · M2.5-10f / 10g 独立复验

基于 fix/m2-5-studio-closeout 的 fb7ece4 加 Programmer 未提交改动。暂缓合并和 M3 开工。以下两项由 Programmer 负责。

## M2.5-10h · P1 · 分组撤销会部分生效

真实 Studio 控制器连接独立 FastAPI。新建默认工程，连续 25 次 addModuleAt('anae.gain',{x:300+i,y:400})，再 commitNodeParameter('sine-1','frequency',500)。撤销 25 次后双方剩余深度均为 1。再次撤销时第一次请求成功，第二次返回 NOT_FOUND。界面提示没有可撤销的操作，图与定义修订号仍为 76/75，重新读取服务端为 77/76。仅添加 26 次再撤销 25 次，界面剩余 1 组，服务端已无历史。

apps/anae-editor/src/studio/store/projectStore.ts 第 365、2292 行按用户操作保留 50 组，分多次请求撤销。packages/anae-core/python/anae_core/workspace.py 第 76、334 行按写入保留 50 步。添加节点与布局占两步，最早一组可能被截断。

返修要求统一历史保留单位，整组撤销和重做原子生效，校验预期修订号，冲突或失败后同步权威工程及历史。补充上述两例、重做、并发插入编辑及中途失败回归，逐次核对图、布局、定义、修订号和历史深度。见 work/tl-1213/history2.log、history3.log。

## M2.5-10i · 三入口证据缺口

scripts/verify-three-entry-ui.py 第 231–253 行的 revisionEqual 只核对图。definitionRevisionSemantic.studioSession 取自 graph.revision。A–F 报 2/0/0，G 报 9/0/0，均标成功。重开后会话计数可重置，现有结果无法证明定义修订语义正确，也不能据此断言工程损坏。

在 scripts/browser-verify.mjs 第 3738–3757 行附近捕获真实 definitionRevision，分别按契约断言会话内变化和 HTTP、SDK 重开行为。补充错误值必须失败的反例。asset_view 目前仅比对 id、name、mimeType，补充资产内容摘要及替换内容反例。重跑七组并保留可定位的相对路径。

## 已验证范围

- 编辑器 736、契约 11、Core 333、SDK 160、API 77，共 1317 项通过。前端构建和版本检查通过。
- 正负无穷、NaN、10 的 400 次方及 5000 次方坐标均返回 INVALID_SCHEMA，修订号不变，原工程可保存。普通子图删除、撤销、重做与嵌套布局通过。
- 浏览器 1920×1080 共 159 项，功能通过 146、失败 0、环境 1、未自动化 4、人工 8。见 work/tl-1213/browser/results-ui.json。
- 七组真实 UI 编辑保存、下载与 HTTP、SDK 对照跑通。独立重渲染保存工程，七组 WAV 与下载逐字节一致。C、D、E 绝对峰值达到 32768，需试听确认是否削波。未验证物理出声、系统对话框或远程 CI。
- 本地证据在 work/tl-1213。首次运行输出路径变量有误，已移回本轮生成的目录与日志。报告中的 D:\three 对应 work/tl-1213/three。
