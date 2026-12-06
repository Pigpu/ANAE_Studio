# M2-R-02b 模块行为目录 · 验证范围返修

2026-12-05 · Programmer 工作目录。本目录是隔离提案与验证材料，公共包、图 Schema、工程格式和渲染算法都没有改动。

范围是两个声源：`anae.white-noise@0.1.0` 与 `anae.noise-burst@0.1.0`。提案正文见 [proposal/module-behavior-catalog.md](proposal/module-behavior-catalog.md)。

## 本轮改了什么

- **证据绑定后端与条件。** 实测证据记录 `backendId`、`mode`、`sampleRateHz`、`channels` 与稳定 `id`。查询接受可选条件，只认同一后端、同一运行模式、且覆盖请求条件的测量。未测后端不能借用 Web Audio 证据，离线证据不能认证实时模式，44.1 kHz 与立体声返回 `scope-not-covered`。
- **订正记录。** 种子输入改为 `graph.seed`、`node.id`、`noise.color`，两种声源都用 `white`。输出拆成载波分布与包络：短脉冲是均匀随机波形乘二次衰减包络。`duration` 标为必须有值、渲染器无回退，`suggestedDefault` 为 0.018 秒。
- **分开三种电平。** `output.range` 写模块界限（0.25／0.7），后端限制写渲染器 8 ms 淡入淡出，证据写实测峰值（3 秒白噪声 0.25，60 ms 短脉冲 0.518）。

## 文件

| 路径 | 内容 |
| --- | --- |
| `proposal/module-behavior-catalog.md` | 字段提案、范围化查询、五种状态、兼容方案、D1–D6 状态 |
| `proposal/behavior-record.schema.json` | 行为记录的 JSON Schema 草案 |
| `proposal/example-records.json` | 由原型导出的两条记录 |
| `prototype/behavior-catalog.ts` | 类型、注册与范围化查询实现 |
| `prototype/descriptions.ts` | 两个声源的行为记录 |
| `tests/behavior-catalog.test.ts` | 17 项兼容、范围与确定性用例 |
| `tests/test_behavior_records.py` | 8 项 Schema、证据与运行条件检查 |
| `verify/run.mjs` | Chrome 实测脚本，重写 `results/` |
| `verify/failures.mjs` | 失败样例脚本，重写 `failures/` |
| `results/` | 8 份 WAV、`results.json` 与基线复跑记录 |
| `failures/` | 3 份失败图与 `failure-cases.json` |
| [review.md](review.md)、[review-02b.md](review-02b.md) | Tech Leader 首轮与返修的独立验收 |

## 复跑

```text
npm run dev:editor -- --port 5191 --strictPort
# 隔离 Chrome：--headless=new --remote-debugging-port=9354 --user-data-dir=<独立目录>
node work/m2-r-catalog/verify/run.mjs
node work/m2-r-catalog/verify/failures.mjs
node work/m2-r-catalog-review/check-backend-evidence.mjs
node --test work/m2-r-catalog/tests/behavior-catalog.test.ts
python -m unittest discover -s work/m2-r-catalog/tests -p "test_*.py"
node node_modules/typescript/bin/tsc -p work/m2-r-catalog/tsconfig.json
node work/m2-r-catalog/tools/export-records.mjs   # 修改记录后重新导出
```

## 结果摘要

Chrome 158.0.8127.108，48 kHz 单声道离线渲染。`verify/run.mjs` 的 8 个用例全部通过，8 份 WAV 与独立验收保存的副本逐字节相同。白噪声在 0.15、1.0、2.0、2.85 秒四个窗口持续有声，同图重渲逐样本相同，图种子加 1 后 143,988 帧改变，接 0.2 增益的 1 秒 WAV 与 M2-R-01 记录的 `work/m2-r-baseline/continuous-noise.wav` 逐样本相同。18／60／80 ms 的短噪声都在参数时长内结束，其后全零。

17 项 TypeScript 用例、8 项 Python 记录测试、原型类型检查通过。项目回归 494 项 Node 测试、11 项契约测试、契约类型检查与编辑器构建通过。独立验收的返修复现脚本现在返回 `unverified`（返修前为 `verified`）。

## 未验证

实时预览、44.1 kHz、立体声和两个声源以外的模块不在本轮。公共接口接入等 A、B 评审与 M2-R-01 的独立复核。
