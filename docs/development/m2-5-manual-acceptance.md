# M2.5 人工验收清单

2026-12-13 · Programmer 整理 · 供项目负责人执行

本清单覆盖自动化无法完成的部分：系统“另存为/打开工程”对话框与真实声卡听感。自动化证据见
[10f 事务返修](m2-5-10f-transaction-repair.md) 与 [10g 最终验收](m2-5-10g-final-verification.md)。

## 1. 准备

1. 打开 PowerShell，进入开发仓库：

   ```powershell
   cd D:\Intern\ANAE\sonic-kiln-starter\work\anae-integration
   ```

2. 启动服务（使用本轮专用会话目录，避免动到已有工程）：

   ```powershell
   $env:PYTHONPATH = "packages/anae-core/python"
   $env:ANAE_SESSIONS_DIR = "work/m2-5-closeout/10g/manual-sessions"
   $env:ANAE_API_UI_DIR = "apps/anae-editor/dist"
   $env:ANAE_NATIVE_LIBRARY = (Resolve-Path work/m2-5-native-engine/build/anae-native.dll).Path
   .venv/Scripts/python.exe -B -m uvicorn app:create_app --factory --app-dir services/anae-api --host 127.0.0.1 --port 25211
   ```

   第一次运行前先建目录：`New-Item -ItemType Directory -Force work/m2-5-closeout/10g/manual-sessions`。

3. 用 Chrome 打开 `http://127.0.0.1:25211/`。页面加载后应当看到一个带正弦振荡器的工程。

4. 音量：默认试听音量已调低。第一次点击“试听”前把系统音量放到 20% 以内，不要戴耳机贴近耳朵。

5. 测试工程：本轮自动化已生成 7 组参考工程，位于
   `work/m2-5-closeout/10g/three-entry-ui/sessions/projects/`。人工验收用其中的
   `A-plain.soundgraph.json`（最简单）与 `G-subgraph-sample.soundgraph.json`（含子图与素材）。
   为了在“最近打开”里出现，先在浏览器控制台执行一次（按 F12 → Console）：

   ```js
   localStorage.setItem("anae.recentPaths",
     JSON.stringify(["projects/A-plain.soundgraph.json", "projects/G-subgraph-sample.soundgraph.json"]));
   location.reload();
   ```

   如果换了 `ANAE_SESSIONS_DIR`，把这两个路径换成该目录下的工程文件名。

## 2. 系统“另存为”对话框

1. 点“文件 → 另存为…”。
2. 输入中文文件名，例如 `返修验收 一.soundgraph.json`，保存到
   `work/m2-5-closeout/10g/manual-sessions/`。
3. 预期：对话框正常出现，保存后状态栏显示“已保存”，目录里出现该文件，大小在 KB 级。
4. 再用同样名字保存一次：预期直接覆盖，不报错。
5. 点“另存为…”，在弹出的对话框里直接取消：预期状态回到原工程，原工程仍可编辑、试听。
6. 把目标路径改成不可写位置（例如 `C:\Windows\System32\anae-test.soundgraph.json`）：预期出现
   可读的错误提示，原工程不受影响，随后仍能正常保存到可写位置。
7. 检查刚保存的文件：用文本编辑器打开，第一行应包含 `"format": "anae-project"` 与
   `"fileVersion": 4`，并且含 `definitionLayouts`（若工程有子图布局）。

## 3. 系统“打开工程”对话框

1. 点“文件 → 打开工程…”，选择第 2 步保存的中文文件名工程。
2. 预期：节点、连线、布局与保存前一致，状态栏显示“已打开”，输出节点仍指向原来的节点。
3. 再打开 `G-subgraph-sample.soundgraph.json`：预期能看到子图实例卡与素材，不报错。
4. 打开一个非法文件（用记事本新建 `bad.soundgraph.json`，内容写 `not a project`）：
   预期弹出错误提示，当前工程保持可用，可以继续编辑与试听。
5. 打开不存在的路径（在对话框路径栏输入 `work/m2-5-closeout/10g/manual-sessions/none.soundgraph.json`）：
   预期错误提示，当前工程不受影响。
6. 打开对话框里直接取消：预期当前工程保持原样。

## 4. 撤销/重做（真实键盘与菜单）

1. 在画布上选中振荡器，拖动改变位置，再从左侧“模块”面板点一个增益节点加入画布。
2. 点“编辑 → 撤销”一次：预期刚加入的增益节点消失，画布位置回到拖动前。
3. 点“编辑 → 重做”一次：预期增益节点回来。
4. 用 Ctrl+Z 连按三次：预期逐步回退（删除节点、参数修改、连线），状态栏每次显示修订号变大。
5. 用 Ctrl+Shift+Z 连按三次：预期按原顺序恢复。
6. 焦点放进参数输入框后按 Ctrl+Z：预期只影响输入框文本，不改工程（画布撤销快捷键在输入框内不触发）。
7. 关掉工程再打开另一个工程，按 Ctrl+Z：预期提示“没有可撤销的操作”，不会把上一个工程的内容带过来。
8. 新建工程后，从“模块”面板连续点 25 次增益节点，再按 Ctrl+Z 25 次：预期每按一次撤销一个节点，
   第 25 次后回到初始的振荡器；再按一次提示“没有可撤销的操作”，状态栏修订号不再变化。
9. 继续添加 26 个节点后按 Ctrl+Z 25 次：预期还剩 1 步可撤销（菜单“撤销”仍可用），再撤销一次才
   回到初始工程。
10. 在同一个工程里先撤销一次，再添加一个节点：预期“重做”变灰，Ctrl+Shift+Z 不再恢复被撤销的
    内容。
11. 用“文件 → 保存”保存后关闭并重新打开：预期“撤销/重做”都不可用，历史不跨会话保留。

## 4b. 异常恢复与重新同步（M2.5-10j）

1. 打开 A-plain，添加一个增益节点，确认状态栏修订号前进。
2. 打开浏览器开发者工具的 Network 面板，切换到 Offline，再从“模块”面板添加一个增益节点：
   预期状态栏先显示“正在确认工程状态”，随后显示“操作结果未能确认，已同步到服务端最新状态”，
   不出现“操作失败”，也不出现两个相同节点。
3. 恢复网络，等待两秒：预期状态栏修订号与撤销深度继续可用，撤销一次只撤销一个操作。
4. 再次切到 Offline 后按 Ctrl+Z：预期进入“工程状态尚未同步，写入已暂停”，状态栏出现“重新同步”
   按钮；此时再按 Ctrl+Z 不会发出请求（Network 面板没有新的 `/undo` 请求）。
5. 恢复网络后点“重新同步”：预期提示“已同步最新工程状态”，修订号与服务端一致，撤销/重做可用。
6. 在“正在确认工程状态”期间用“文件 → 最近打开”打开另一个工程：预期最终停留在新打开的工程，
   旧工程的状态不会覆盖它。

## 4c. 三入口验收与音频检查（M2.5-10k）

1. 运行 `scripts/verify-three-entry-ui.py --out work/m2-5-closeout/10k/three-entry`：预期八组工程
   全部 PASS，命令退出码为 0。
2. 用记事本打开 `work/m2-5-closeout/10k/three-entry/A-plain.record.json`，删掉
   `studioEdited.sessionRevision.definitionRevision` 一行后另存到临时目录，运行
   `scripts/verify-three-entry-ui.py --records-only <临时目录>`：预期退出码为 1，输出指出
   `definitionRevision missing or invalid`。
3. 打开 `H-definition-change.record.json`：预期 `studioEdited.sessionRevision.definitionRevision`
   为 1，`studioReopened.sessionRevision.definitionRevision` 为 0，图修订三入口与文件一致。
4. 打开 `work/m2-5-closeout/10k/audio/quality.json`：预期 C 的旧口径满幅样本为 4326、D 为 27、
   E 为 1285，帧数 A–F/H 为 12000、G 为 24000，所有工程 `validation.ok` 为 true。
5. 试听 C、E：预期能听到明显的满刻度削波感；试听 D：预期是正常满刻度正弦，没有持续失真平台。
   听感结论单独记录，不用程序化指标代替。

## 5. 真实声卡试听

1. 打开 `A-plain.soundgraph.json`，点击“试听”。
2. 预期听到约 0.5 秒的稳定正弦音，音量明显低于满刻度，没有爆音或咔哒声。
3. 点“停止”：预期声音立即停止，没有残留尾音。
4. 选中振荡器，把频率从 220 改成 440 后回车，再点“试听”：预期音高明显升高。
5. 打开 `G-subgraph-sample.soundgraph.json` 试听：预期听到子图与素材混合的声音，切换工程后旧
   声音不会继续播放。
6. 底部“音频监测”面板点“分析当前工程”：预期左右峰值与波形出现在面板内。

## 6. 失败时如何收集证据

1. 服务窗口会持续打印日志；把最后 100 行复制到文本文件：
   `work/m2-5-closeout/10g/logs/manual-service.log`。
2. 浏览器按 F12 → Console，把红色错误文本与 Network 面板里失败的请求（URL 与状态码）复制出来。
3. 导出当前工程：文件 → 另存为，保存到 `work/m2-5-closeout/10g/manual-sessions/`，文件名加
   `-failed` 前缀。
4. 截图：完整窗口一张，错误提示一张。
5. 记录时间、操作序号（例如“第 3 节第 4 步”）与预期/实际结果。

## 7. 恢复初始状态

1. 关闭 Studio 页面与 Chrome。
2. 在 PowerShell 里按 Ctrl+C 停止服务。
3. 本轮人工测试写入的文件都在 `work/m2-5-closeout/10g/manual-sessions/`，可按需整体删除：
   `Remove-Item work/m2-5-closeout/10g/manual-sessions -Recurse`。
4. 不要删除 `work/m2-5-closeout/10g/three-entry-ui/` 与 `10g/browser/`：它们是本轮自动化证据。

## 8. 判定标准

- 全部步骤符合预期：人工项通过，可在技术验收记录里记为通过。
- 任何一步出现错误提示后原工程不可用、保存丢失内容、试听无声或爆音：记录为缺陷，附第 6 节证据，
  暂停验收。
- 没有实际执行听感测试时，不得宣称声音质量通过。
