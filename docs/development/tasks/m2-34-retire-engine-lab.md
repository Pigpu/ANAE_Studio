# M2-34 · 退役 Engine Lab

- **负责人** A。
- **前置** [M2-24](m2-24-audio-monitoring.md) 验收并形成基线。
- **状态** Tech Leader 复验默认入口与独立 CLAP 渲染通过，并行开发缓存待 [M2-34b](m2-34b-isolate-vite-dev-cache.md)。

## 执行交接

### 交付与基线

删除 `apps/engine-lab/` 和它的独立构建配置。仓库的默认开发和构建命令都使用 ANAE 编辑器。引擎回归用例直接调用公共包，CLAP 实验通过自己的浏览器入口渲染 WAV。

开工时核对 `cks-aoba/AudioForge` 的 `feat/m2-editor-checkpoints`，从 M2-24 实际验收的提交继续。本机规划在 `work/github-m2-22c-publish`。原项目目录的 `benchmarks/clap/` 有未提交改动，其中 `render-laser.mjs` 和测试样例 `m1-05-input.json` 目前只有本地版本。发布克隆的 `laser_search.py` 已经会调用该脚本，11 项 CLAP 测试也有 2 项因缺少该样例而报错。原目录 11 项通过。迁移时逐项比对本地文件和克隆基线，保留原目录里现有的工作。

### 允许修改的路径

- `apps/engine-lab/`、根目录 `vite.config.ts`、`package.json` 和 `tsconfig.json` 涵盖待删除的应用、默认命令和类型检查入口。沿用 `vite.anae-editor.config.ts`，保留现有 `dev:editor` 与 `build:editor` 命令供使用中的脚本调用。
- `tests/engine-lab/`、`tests/anae-editor/wiring.test.ts` 及迁入的测试和样例目录。`benchmarks/clap/` 涵盖渲染入口、必要的测试样例和使用说明。临时 WAV、评分记录和模型缓存留在本地验收目录。
- `README.md`、`docs/STATUS.md`、`docs/development/tasks/README.md`、本卡和 `docs/PROGRESS.md` 更新现用命令和验收结果。已经完成的历史任务保留当时的记录。

### 实施顺序

1. 迁出测试。把 `example.ts` 中仍被测试引用的示例图移到测试样例，接线测试改用同一份样例。用公开的 Core、SDK、插件注册表和渲染器组装回归用例，保留图校验、插件发现、WAV 编码和激光音参数覆盖。旧页面的规则短指令随页面退役，在交付中列出随它移除的专用测试。
2. 迁出 CLAP 渲染。把激光音配方和最小浏览器入口放到 `benchmarks/clap/`。浏览器沿用 Core、SDK 和 Web Audio 渲染器，把生成的 WAV 交回现有 Python 调用端。保留已有命令参数和评分输出格式，补齐新克隆运行测试所需的样例，更新启动命令及示例。入口供 Chromium 自动化调用，页面只需满足装载和渲染。
3. 确认测试和 CLAP 都能独立运行后，删除 Engine Lab 目录和旧 Vite 配置。把 `npm run dev`、`npm run build` 指向 ANAE 编辑器，把 `npm test` 设为 TypeScript 全量回归入口。更新现用文档和编译配置，并搜索残留的路径引用。

本任务只迁移入口、测试和实验依赖。公共 SDK、Runtime、SoundGraph Schema 和 `.soundgraph` 文件版本沿用现状。若迁移确实需要公共接口扩展，先交 Tech Leader 说明影响和审批范围。

### 测试与人工验收

```powershell
npm.cmd test
python -m unittest discover -s tests/contracts -p 'test_*.py'
.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
npm.cmd run build
npm.cmd run build:editor
npm.cmd run dev
```

1. 在开工基线记录测试覆盖，和迁移结果逐项对照。用 `rg` 搜索生产源码、脚本和测试，确认已清除对旧目录、旧 Vite 配置和旧页面模块地址的依赖。
2. 用默认命令启动编辑器。添加增益并接到输出，调参、试听和停止。导出 48 kHz、0.5 秒的 WAV，核对 24,000 帧、主频和声道。用同一浏览器与设置比较迁移前后的确定性工程 WAV。再打开一个带素材的版本 2 工程并试听。
3. 跑 `python -m unittest discover -s benchmarks/clap -p 'test_*.py'`，再按更新后的 CLAP 说明运行一次浏览器渲染。核对实际生成的 48 kHz、16 位 PCM 单声道 WAV、时长和扫频方向，并用已有 CLAP 环境取得一次分数。记录复跑命令与样例路径。

Tech Leader 独立复验编辑器和真实 WAV，用户确认后按编号单独提交。

## 2026-12-02 · 实施与验证记录

### 起点与改动范围

M2-24 完成后的本地状态是：224 项 TypeScript 测试、10 项契约测试和两套构建通过，监测样例与 WAV 已写入 `work/m2-24/`。M2-24 的改动范围是 `packages/renderer-webaudio/src/index.ts`、`apps/anae-editor/src/App.vue`、`engine.ts`、`style.css`、新增的 `AudioMonitor.vue`、`audio-monitor.ts` 和 `tests/anae-editor/monitor.test.ts`。M2-34 以此为起点，Git 基线仍为 `f9d2db3`。

- 测试样例迁到 `tests/fixtures/tone-graph.ts`，包含正弦、增益、三角波图和三角波插件。`tests/engine-lab/core.test.ts`、`tests/anae-editor/wiring.test.ts` 和 `tests/engine-lab/module-discovery.test.ts` 改用这份样例，模块发现测试直接在测试里组装公共 Core、SDK、插件注册表和渲染器。
- 激光音配方迁到 `benchmarks/clap/laser-sound.ts`，对应测试改为引用新路径。
- 删除 `apps/engine-lab/` 和根目录 `vite.config.ts`，包括实验页 App、图视图、本地规则指令、验证示例、三角波页面、接线检查页和独立构建配置。
- `package.json` 的 `dev`、`build` 和 `test` 指向 ANAE 编辑器和全量 TypeScript 回归；保留现有 `dev:editor`、`build:editor`，新增 `dev:clap`、`build:clap`。`tsconfig.json` 移除旧页面入口，加入测试样例和 CLAP 目录。
- CLAP 新增 `benchmarks/clap/index.html`、`render.ts`、`tone-graph.ts`、`vite.config.ts` 和 `render-laser.mjs`。页面只装载公共 Core、SDK、Web Audio 渲染器和激光音配方，暴露 `renderLaserCandidate` 给 Playwright。`laser_search.py` 默认地址改为 `http://127.0.0.1:5174/`，命令参数与评分输出格式保持原样。
- 从原项目目录补齐 `m1-05-input.json`、`listening.html`、`results.json` 和 `.gitignore`。`laser_search.py` 与 `README.md` 逐行比对只有换行差异，保留发布克隆版本后更新了说明。
- 更新根 README、STATUS、ARCHITECTURE 和任务索引中的默认入口、命令和 Engine Lab 状态。

### 随页面移除的专用测试

删除 `tests/engine-lab/local-command.test.ts` 的 3 项测试：文本改频率/音量、越界拒绝、复合或未知指令拒绝。旧页面的本地规则指令、验证示例页面、三角波页面和接线检查页随 `apps/engine-lab/` 一起删除，公共 Core、SDK、插件注册表和渲染器的回归保留。

### 自动检查

```powershell
npm.cmd test
# tests 221, pass 221, fail 0

python -m unittest discover -s tests/contracts -p 'test_*.py'
# Ran 10 tests, OK

.\node_modules\.bin\tsc.cmd --project packages/contracts/tsconfig.json
# exit 0

npm.cmd run build
npm.cmd run build:editor
# 两条命令都构建 ANAE 编辑器并通过

npm.cmd run build:clap
# CLAP 页面构建通过

python -m unittest discover -s benchmarks/clap -p 'test_*.py'
# Ran 11 tests, OK
```

`npm test` 从基线的 219 项增至 224 项（M2-24 新增 5 项），再减去退役页面的 3 项，最终 221 项。公共契约测试仍为 10 项，CLAP 从发布克隆原来的 9 项通过、2 项缺少样例报错恢复为 11 项通过。

### 默认编辑器复验

用 `npm run dev` 启动，实际访问 `http://127.0.0.1:5173/`。在空图上从模块列表添加增益，连接正弦波到增益、增益到输出，把增益设为 0.5。试听时监测显示左右 −28.0 dBFS、主频 445 Hz，停止后回到空闲。导出 0.5 秒 WAV 为 48 kHz、单声道、24,000 帧，峰值 0.5、主频 440 Hz。该 WAV 与 M2-24 同工程导出的 `tone-05.wav` SHA-256 相同（`107f7ad4…`）。

接着打开 `work/m2-24/portable.soundgraph`，监测显示左 445 Hz、右 656 Hz，带素材工程仍能跨会话装载和试听。用同一浏览器和设置比较迁移前后，默认命令的导出字节一致。

### M2-24 回归

在默认 5173 端口重跑 M2-24 的完整浏览器脚本，峰值、波形、对数频谱、硬左/硬右、静音、停止、自然结束、连续重播、同图切换、清空撤销和素材锁定 WAV 全部通过。关键读数仍为增益 0.5/0.25 的 −28.0/−34.0 dBFS，立体声素材左 445 Hz、右 656 Hz。

### CLAP 浏览器渲染与评分

用 `npm run dev:clap` 启动 `http://127.0.0.1:5174/`。Chrome 158.0.8127.88 经 `render-laser.mjs` 渲染，Python 加载固定修订的 `laion/clap-htsat-unfused` 评分：

```powershell
& $clapPython benchmarks/clap/laser_search.py --output work/m2-34/clap-run --budget 1 --seed 42 --lab-url http://127.0.0.1:5174/ --model-dir <repo>\.venv\clap-model --playwright-module <playwright-core> --chrome <chrome.exe>
```

结果：1 次候选评分，初始与最优均为 0.430240；独立重渲染的 WAV 与最优文件字节一致，复算分差 0。`best.wav` 为 48 kHz、16 位 PCM、单声道、9,600 帧（0.2 秒），峰值 0.200012，前 40 ms 主频约 950 Hz、后 40 ms 约 150 Hz，呈下降扫频。输出在 [clap-run](../../../work/m2-34/clap-run/)，默认编辑器导出在 [editor-downloads](../../../work/m2-34/editor-downloads/)，数值见 [measurements.json](../../../work/m2-34/measurements.json)。

### 人工验收

1. 运行 `npm run dev`，确认打开的是 ANAE 编辑器；从模块列表添加增益并接到输出，试听、停止和导出 0.5 秒 WAV。
2. 核对 WAV 的 24,000 帧、约 440 Hz 和单声道；打开带素材工程确认监测与试听。
3. 运行 `npm test`、契约测试、契约类型检查和两条构建。
4. 运行 `npm run dev:clap`，按 `benchmarks/clap/README.md` 用 Chromium 渲染一次并取得分数。
5. 检查仓库中不再引用 `apps/engine-lab`、根 `vite.config.ts` 或旧页面模块地址。

### 已知问题

- 编辑器与 CLAP 页共用同一个 Vite 项目锁。两个开发服务器同时运行时，第二个需要 `--bypass-lock`；正常验收可先停编辑器再启动 CLAP。
- 本轮 CLAP 评分只跑预算 1 的确定性初始候选，没有重跑预算 24 的搜索。历史结果目录和模型缓存仍留在原项目目录。
- `tests/engine-lab/` 目录名保留为公共包回归测试目录，页面代码已删除。
- `work/` 中的截图、WAV、Playwright 配置和本地 Chrome 配置不提交，验收后按需清理。
- 默认编辑器仍沿用现有的浏览器内存工程；刷新后未保存的工程会重置。

## 2026-12-02 · Tech Leader 统一复验

- 独立运行 `npm test`、Python 契约和 CLAP 测试，221、10 和 11 项通过。契约类型检查、`npm run build` 和 `npm run build:clap` 通过。生产、测试和研究入口没有对旧页面路径的依赖。
- 用默认编辑器添加增益、拖线、试听、停止，导出 48 kHz 单声道、24,000 帧的 440 Hz WAV。文件与基线同一工程的导出逐字节一致。带素材工程也可重开并试听。[默认入口复验](../../../work/tech-leader-m2-24-34/editor-default.json)
- 在 CLAP 渲染入口通过 Chromium 连续渲染两次，WAV 与 Programmer 的交付逐字节一致。PCM 为 48 kHz、16 位单声道、9,600 帧，首尾各 40 ms 的主频从 950 Hz 降到 150 Hz。用 `score.py` 复算相似度为 0.430240，本次未重复整轮参数搜索。[扫频 WAV](../../../work/tech-leader-m2-24-34/clap.wav)
- 并行启动时复现编辑器请求优化后的 Vue 模块返回 HTTP 504。两份 Vite 配置解析到同一个缓存目录，另开 [M2-34b](m2-34b-isolate-vite-dev-cache.md) 返修。
