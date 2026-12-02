# M2-34b · 隔离编辑器与 CLAP 的开发缓存

- **负责人** A。
- **前置** [M2-34](m2-34-retire-engine-lab.md)。
- **状态** Tech Leader 独立复验通过。

## 复现与影响

在同一个发布克隆中启动编辑器和 CLAP，第二个 Vite 进程按现有说明加 `--bypass-lock`。两个配置解析到同一个 `node_modules/.vite`。后启动的服务会重新优化依赖。复验时新开的编辑器页面请求 `vue.js` 返回 HTTP 504，错误为 `Outdated Optimize Dep`，页面没有挂载。单独使用编辑器或 CLAP 时，两个入口均可工作。[浏览器日志](../../../work/tech-leader-m2-24-34/editor-dev-cache.log)

Vite 的项目锁原本会挡住第二个进程。绕过锁之后，两个服务仍能改写同一缓存，所以切到研究任务会使正在运行的编辑器在刷新时白屏。

## 执行交接

- 改动限于 Vite 配置、必要的启动命令、使用说明和对应复验。给两条入口各自的依赖缓存。若仍须遵守同一个项目锁，文档和命令要给出能实际复跑的并行启动方式。无需调整公共 SDK、DSP 或模型。
- 在同一克隆启动两个服务，分别测试两种启动顺序。每次用新的浏览器页面打开或刷新编辑器，检查 Vue 和入口模块返回成功。操作编辑器试听并导出 WAV，同时从 CLAP 入口渲染一份扫频 WAV。
- 运行 `npm test`、`npm run build`、`npm run build:clap` 和 CLAP Python 测试。记录实际端口、缓存路径及浏览器结果。

## 2026-12-02 · 实施与验证记录

Tech Leader 独立按编辑器先启动和 CLAP 先启动两种顺序复跑。两端同时监听 5192 和 5193，编辑器刷新后 Vue 均从独立缓存返回 HTTP 200。两轮均导出实际编辑器 WAV，并从 CLAP 入口重渲染出与交付逐字节相同的扫频。用本地模型复算得分 0.430240。[编辑器先启动](../../../work/tech-leader-m2-25/m2-34b/order-editor-first.json) · [CLAP 先启动](../../../work/tech-leader-m2-25/m2-34b/order-clap-first.json)

### 变更

- `vite.anae-editor.config.ts` 设置 `cacheDir` 为 `node_modules/.vite-editor`。
- `benchmarks/clap/vite.config.ts` 设置 `cacheDir` 为 `node_modules/.vite-clap`。
- 新增 `tests/anae-editor/vite-cache.test.ts`，检查两个入口的 `cacheDir` 不同、根目录不同、路径分别以 `.vite-editor` 和 `.vite-clap` 结尾。
- README 和 CLAP 说明补充并行启动方式：第一个服务正常启动，第二个加 `--bypass-lock`；缓存目录分开后不再共用依赖产物。

### 自动检查

```powershell
npm.cmd test
# tests 225, pass 225, fail 0

npm.cmd run build
npm.cmd run build:clap
# 两套构建通过

python -m unittest discover -s benchmarks/clap -p 'test_*.py'
# Ran 11 tests, OK
```

### 两种启动顺序

删除旧的 `node_modules/.vite`、`.vite-editor` 和 `.vite-clap` 后重新启动。

顺序 A：

```powershell
npm.cmd run dev -- --port 5173 --strictPort
npm.cmd run dev:clap -- --bypass-lock
```

顺序 B：

```powershell
npm.cmd run dev:clap
npm.cmd run dev -- --bypass-lock --port 5173 --strictPort
```

两次都保持 5173 和 5174 同时监听。用新的 Chrome 页面打开编辑器并刷新两次，共检查 3 次：页面标题挂载、`#app` 有内容、Vue 模块来自 `node_modules/.vite-editor/deps/vue.js` 且返回 HTTP 200、无 4xx/5xx 和加载失败。结果在 [order-a.json](../../../work/m2-34b/order-a.json) 和 [order-b.json](../../../work/m2-34b/order-b.json)。

### 缓存与产物

| 入口 | 端口 | 缓存路径 | 结果 |
| --- | --- | --- | --- |
| ANAE 编辑器 | 5173 | `node_modules/.vite-editor` | `deps/vue.js` 和 `deps/_metadata.json` 存在 |
| CLAP 渲染页 | 5174 | `node_modules/.vite-clap` | `deps/_metadata.json` 存在；页面没有 npm 依赖，未生成 JS 依赖文件 |
| 旧共享缓存 | — | `node_modules/.vite` | 不存在 |

并行运行时从编辑器导出的 WAV 为 48 kHz、单声道、24,000 帧、峰值 0.5，两种顺序 SHA-256 相同。从 CLAP 入口渲染的扫频 WAV 为 48 kHz、16 位、单声道、9,600 帧、峰值 0.200012，两种顺序字节相同，评分均为 0.430240。

完整数值见 [measurements.json](../../../work/m2-34b/measurements.json)。WAV 在 `work/m2-34b/editor-a.wav`、`editor-b.wav`、`clap-a/best.wav`、`clap-b/best.wav`。

### 人工验收

1. 按顺序 A 启动两个服务，新开或刷新编辑器页面，确认不白屏、Vue 模块返回 200。
2. 保持两个服务运行，试听并导出 WAV。
3. 停止两个服务，按顺序 B 启动，重复打开和刷新。
4. 检查 `node_modules/.vite-editor`、`.vite-clap` 和旧 `.vite` 的情况。
5. 从 CLAP 入口渲染一份扫频 WAV 并核对格式。

### 已知问题

- Vite 的项目锁仍会阻止同项目的第二个开发服务器，所以第二个进程必须加 `--bypass-lock`。缓存隔离解决的是共用依赖产物导致的 504，不解除项目锁。
- CLAP 页没有外部 npm 依赖，`.vite-clap` 目录只有元数据文件；这是正常结果。
- 两套开发服务并行会占用两个端口和两套缓存，CI 和生产构建仍分别执行。
- 缓存目录位于 `node_modules`，不进入版本库。
