# `.soundgraph` 工程文件格式

M2-09 使用的编辑器工程文件。它是编辑器本地封装，不是公共 SoundGraph 契约的一部分；内层 `graph` 仍按当时的公共 Schema 校验和迁移。

## 结构

```json
{
  "fileVersion": 1,
  "graph": {
    "schemaVersion": "0.2.0",
    "graphId": "anae-editor",
    "revision": 6,
    "seed": 42,
    "layers": [{ "id": "main", "name": "Main", "locked": false }],
    "nodes": [],
    "connections": [],
    "timeline": [],
    "output": null
  },
  "layout": {
    "$output": { "x": 1010, "y": 110 },
    "osc": { "x": 45, "y": 110 }
  }
}
```

- `fileVersion`：封装版本，当前为 `1`。未知版本直接拒绝。
- `graph`：完整 SoundGraph，保留模块版本、参数、连线、输出、声层和节点锁状态。
- `layout`：以节点 ID 为键的画布坐标，`$output` 是输出卡片。坐标必须是有限数字；画布可无限平移，不限制正负范围。

## 打开顺序

1. 读取 JSON，检查对象、`fileVersion`、`graph` 和 `layout`。
2. 用当前模块定义验证 SoundGraph；旧 0.1.0 图按现有迁移路径处理。
3. 校验布局坐标，过滤已经不在图中的 ID，为缺少位置的节点补默认位置。
4. 通过 SDK 创建新的 Core 和引擎；成功后停止旧试听、切换工程并清空撤销历史。
5. 任意一步失败都保留当前工程和当前历史，只显示原因。

## 兼容

- 封装版本与 SoundGraph 版本独立。新增封装字段时提升 `fileVersion`，并保留旧版本读取分支。
- 工程文件不保存音频素材、试听会话或撤销历史。
- 工程文件的下载与打开入口在 ANAE 编辑器工具栏；文件扩展名 `.soundgraph`，JSON 文本。