# M1-02 · CLAP 短音评分

CLAP 分别把声音和描述编码成向量。本实验计算两者的余弦相似度，矩阵每行对应一个 WAV，每列对应一条描述。分数可用于比较同一描述下的候选排序。

## 实测结论

0.2 秒的扫频在两种填充下均排名第一。真实的 Engine Lab WAV 也能区分下降扫频和纯音。两次独立进程的矩阵最大差为 0。在这台机器上，短音组三个 WAV 的预处理与音频嵌入约用 0.19 秒。后续小规模搜索先用模型默认的 `repeatpad`。[四张矩阵、浏览器对照及输入哈希](results.json)

## 复现

实测使用项目内的 Python 3.12 和 PyTorch 2.8.0 CPU 版，使用 4 个线程。本机 Conda `pytorch` 的 CUDA 版在导入时卡在 Windows DLL 加载，因此本轮用隔离环境完成。若已有 PyTorch 2.6 或更新版本且可以正常导入，可直接用对应解释器。以下命令用于复现实测环境。

```powershell
python -m venv .venv/clap
$clapPython = '.\.venv\clap\Scripts\python.exe'
& $clapPython -m pip install torch==2.8.0+cpu --index-url https://download.pytorch.org/whl/cpu
& $clapPython -m pip install --target .venv/clap-runtime -r benchmarks/clap/requirements.txt
$env:PYTHONPATH = (Resolve-Path .venv/clap-runtime).Path
& $clapPython -c "from huggingface_hub import snapshot_download; snapshot_download('laion/clap-htsat-unfused', revision='8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a', local_dir='.venv/clap-model', allow_patterns=['*.json', 'merges.txt', 'pytorch_model.bin'])"
& $clapPython benchmarks/clap/score.py baseline
& $clapPython -m unittest discover -s benchmarks/clap -p "test_*.py"
```

模型为 LAION 发布的 `clap-htsat-unfused`，模型卡标注 Apache-2.0。评分时校验权重的 SHA-256，然后在本地加载。本轮官方域名连接超时，使用镜像获取固定修订文件，权重与发布者的 SHA-256 一致。 [模型卡](https://huggingface.co/laion/clap-htsat-unfused) · [固定修订的权重](https://huggingface.co/laion/clap-htsat-unfused/blob/8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a/pytorch_model.bin)

## 输入与输出

- `baseline` 生成 1.0 秒和 0.2 秒两组受控 WAV。三类声音为线性下降扫频、440 Hz 纯音和 42 号种子的白噪声。相同组统一每端 8 毫秒淡化和 RMS 0.08。文件在 `runs/baseline/wav`，加 `--prepare-only` 可以只生成和试听样本。
- `repeatpad` 将短音重复填充，`pad` 只补零。每组分别用两种方式评分，结果写到 `runs/baseline/scores.json`，其中包含模型版本、输入哈希、矩阵、排名、重复推理误差、文本重排误差和耗时。 [CLAP 预处理配置](https://huggingface.co/laion/clap-htsat-unfused/blob/8fa0f1c6d0433df6e97c127f64b2a1d6c0dcda8a/preprocessor_config.json)
- `score` 支持直接测编辑器或实验入口下载的文件。输入为 48 kHz、16 位、单声道 PCM WAV，最多 10 秒。多个 `--wav` 或 `--text` 依序生成矩阵的行与列。

```powershell
& $clapPython benchmarks/clap/score.py score --wav .\tone.wav --text "An electronic tone that sweeps from a high pitch to a low pitch." --text "A steady pure sine tone at a constant pitch."
```

## M1-04 · 激光音参数搜索

`index.html` 是独立的 CLAP 渲染页。它只加载 Core、SDK、Web Audio 渲染器和 `laser-sound.ts`，在页面里暴露 `renderLaserCandidate`，不包含编辑器画布。Chromium 调用 `render-laser.mjs`，后者逐行接收参数并把 WAV 写回 Python 调用端。

在已运行的 CLAP 渲染页上，用 Chromium 无界面运行实际 SoundGraph 编辑及 Web Audio 渲染。Python 检查 WAV 格式、时长、峰值和 RMS，再用已加载的 CLAP 评分。搜索固定增益为 0.2，从当前最高分的配置附近提出下一组。种子 42 的两次测试均在 24 次评分内，从 0.430240 到 0.529440。随附最优音频、分数和复跑记录。[结果摘要](m1-04-result/summary.json) · [逐轮日志](m1-04-result/iterations.jsonl) · [初始 WAV](m1-04-result/initial.wav) · [最优 WAV](m1-04-result/best.wav)

复用上面的 Python 环境。先启动渲染页：

```powershell
npm run dev:clap
```

编辑器和 CLAP 使用不同的 Vite 依赖缓存（`node_modules/.vite-editor` 与 `node_modules/.vite-clap`）。两个开发服务器同时运行时，后启动的进程需要 `--bypass-lock`，例如：

```powershell
npm run dev
npm run dev:clap -- --bypass-lock
```

把 `--playwright-module` 指向可用的 Playwright 或 Playwright Core 模块路径，`--chrome` 指向本地 Chrome 或 Chromium。实测使用 Playwright 1.62.1 和 Chrome 158.0.8127.88，以独立浏览器会话运行。默认 `--lab-url` 是 `http://127.0.0.1:5174/`。

```powershell
& $clapPython benchmarks/clap/laser_search.py --output benchmarks/clap/runs/replay --seed 42 --budget 24 --playwright-module $playwrightModule --chrome $chromePath
```

输出目录须为新路径。每次保存候选 WAV、`initial.wav`、`best.wav`、`iterations.jsonl` 和 `summary.json`。搜索完成后另做一次独立渲染和评分核对，记在 `verification`，不参与候选选择。

## M1-05 · 初始化对照与盲听

使用三条新提示、三个种子。LLM 起点来自本次 Codex 会话，每条提示采集一份参数并跨种子复用。随机法评分一次，LLM 起点评分一次，CLAP 搜索预算 24 次且包含该 LLM 起点。每组实际调用 25 次，LLM 分数与搜索首轮共享。[冻结的提示及 LLM 参数](m1-05-input.json)

三种方案在九组中的平均相似度分别为 0.4134、0.4495、0.5234。LLM 起点高于随机起点 7 组、低于 2 组。搜索相对 LLM 起点提高 7 组、持平 2 组。经 Web Audio 重渲染，抽查的三份最优 WAV 逐字节一致，复算差值为 0。[汇总](m1-05-result/analysis/summary.json) · [参数与产物清单](m1-05-result/analysis/manifest.json) · [指标](m1-05-result/analysis/metrics.csv) · [搜索日志](m1-05-result/analysis/search.jsonl)

试听时只暴露 `listen` 目录。该目录有 9 组与 27 个匿名样本，试听副本的 RMS 统一为 0.055。页面导出的选票只带组号、匿名样本和备注。`analysis` 保存匿名映射和分数，听评完成后可解码。

```powershell
python -m http.server 5175 --bind 127.0.0.1 --directory benchmarks/clap/m1-05-result/listen
```

在浏览器打开 `http://127.0.0.1:5175/`。若需复跑实验，在已启动 CLAP 渲染页和上一节准备的 Python 环境中，以新的输出目录运行：

```powershell
& $clapPython benchmarks/clap/compare_initialization.py --output benchmarks/clap/runs/comparison-replay --playwright-module $playwrightModule --chrome $chromePath
& $clapPython benchmarks/clap/reveal_listening.py .\m1-05-listening-votes.json
```

解码时，如选票来自不同实验结果目录，可用 `--key` 指定同一轮的 `analysis/listening-key.json`。完整的临时候选 WAV 位于各次运行的 `candidates`，正式试听交付保留各组的原始评分 WAV 及对应的匿名副本。
