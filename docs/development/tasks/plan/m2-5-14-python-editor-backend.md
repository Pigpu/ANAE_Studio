# M2.5-14 · Python 代码编辑器后端（HTTP）

2026-12-11。用户问「可以在前端直接编辑 Python SDK 吗」，并确认先做后端、暴露接口给
前端（编辑器、补全、代码转可视化节点）。本卡交付 **代码编辑器后端 P0**：同一
`ProjectSession` 上的生成/校验/补全/预览/应用五组 HTTP 接口。

## 执行交接

- **目标**：在 `anae` 门面上增加 `anae.editor`，并由 FastAPI 服务暴露：
  1. `GET /projects/{sid}/code`：生成可读 Python + 模块元数据（编辑器初次加载）。
  2. `POST /code/validate`：语法、受限作者子集、`graph.add` 模块/参数/范围静态诊断，带行列号（不执行用户代码）。
  3. `POST /code/complete`：模块、参数、端口、方法、变量、snippet 的上下文补全（offset 为 code point）。
  4. `POST /code/preview`：在临时工程执行候选脚本，返回 graph/definitions/samples 元数据（Python → 可视化节点），不改当前会话。
  5. `POST /code/apply`：预览后对当前图做差量 diff，提交一个原子 `graph.apply`；支持 `expectedRevision`/`commandId`，画布只看到一次图修订。
- **允许修改**：`packages/anae-core/python/anae/{editor.py,project.py,code.py}`、`services/anae-api/app.py`、`tests/anae-api/test_code_editor.py`、`services/anae-api/README.md`、`docs/contracts/anae-http-api.md`、任务索引、`docs/PROGRESS.md`、`docs/STATUS.md`、本卡。不修改 `anae_core/`、`anae_sdk/` 源码、SoundGraph/v4 格式、公共 Schema/错误码、C ABI。
- **依赖**：M2.5-11/12/13 门面与代码视图；FastAPI 服务（M2.5-08/08a）。
- **验收**：
  1. 新 HTTP 用例覆盖生成、诊断（语法/未知模块/越界/禁止执行）、模块/项目/节点补全、preview 不改会话、apply 一次图修订、冲突 409、noop 0 操作、采样路径限制、文档段变化 422；
  2. 现有 API 套件、Python SDK、Core 回归通过；
  3. 契约文档与 service README 记录接口、方言与 P0 边界。

## 交付记录 · Programmer，2026-12-11

**状态**：后端 P0 自测通过；新增 HTTP 接口是**候选公共契约**，待 Developer A 评审。未合并 `main`。

**改动**

- `packages/anae-core/python/anae/editor.py`（新增）：生成/诊断/补全/预览/应用、模块元数据、上下文补全、图 diff、资产临时物化与采样路径白名单、执行步数/时间限制。
- `packages/anae-core/python/anae/project.py`：`Project.from_session`（不拥有会话的包装，HTTP 服务用）；`close()` 只关闭自己拥有的 session。
- `packages/anae-core/python/anae/code.py`：`from_code(..., max_steps, timeout_seconds)` 用户代码行数/时间限制（只统计 `<anae-code>` 行）。
- `services/anae-api/app.py`：5 个 code editor 路由、错误 envelope、revision 头、会话锁、apply 的 `expectedRevision`/`commandId`。
- `tests/anae-api/test_code_editor.py`（新增 10 项）。
- `services/anae-api/README.md`、`docs/contracts/anae-http-api.md`、本卡、任务索引、PROGRESS/STATUS。

**复跑命令（迁移根目录）**

```powershell
$env:PYTHONIOENCODING="utf-8"
python -B -m unittest discover -s tests/anae-api -p "test_code_editor.py" -v
python -B -m unittest discover -s tests/anae-api
python -B -m unittest discover -s tests/python-sdk
python -B -m unittest discover -s tests/python-core
```

**实际读数**

| 验收项 | 读数 |
| --- | --- |
| 新编辑器 HTTP 用例 | **10/10**（生成/诊断/补全/preview/apply/conflict/noop/采样路径/文档段变化） |
| 回归 | FastAPI API **61/61**；Python SDK **124/124**；Python Core **301/301** |
| 生成 | `GET /code` 返回 `anae-python/1` 源码 + 28 模块元数据 + revision |
| 诊断 | `import os` 行 1；未知模块 `noise.purple` 行 5；`filter.lowpass cutoff=999999` 报越界；`project.render` 被拒绝 |
| 补全 | `graph.add("` 返回模块；`project.` 返回 edit/subgraph/add_sample；节点 `gain.` 返回参数/端口/方法 |
| 预览 | 候选代码 3 节点图，preview 后当前会话 revision/图不变 |
| 应用 | 一次 `graph.apply`，图修订 +1，节点/输出变化进入画布；`expectedRevision=0` → 409；相同代码 0 操作 |
| 安全边界 | 采样只允许当前工程生成的 `assets/<name>.wav`；展示/应用含子图/采样/布局变化的代码返回 422 `UNSUPPORTED_CAPABILITY`（P0 只应用图差量） |

**P0 边界（未覆盖）**

- `apply` 只支持图差量（节点/连接/参数/包络/图层新增/output/timeline）；子图定义、采样、布局/名称变更在 preview 可见但 apply 明确拒绝，后续接口再扩展。
- 执行器是**有界执行**（用户行数/时间/节点数/源大小上限），不是 OS 沙箱；Agent 直接执行仍必须走 M3 的隔离进程与 draft/确认。
- 补全为规则/静态上下文，不含类型推断或跨文件分析；诊断不执行代码，连接语义错误需 `preview` 才会发现。
- 前端 TS 客户端（`packages/anae-api-client`）尚未加这 5 个方法/类型；前端可直接按 REST 契约接入，客户端补齐列入后续小任务。
- 服务仍是单进程、单会话权威；代码编辑器不新增持久化/协作能力。

**证据**：`tests/anae-api/test_code_editor.py`、服务日志、`docs/contracts/anae-http-api.md#candidate-http-additions-needing-developer-a-review`。
