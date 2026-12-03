# `.soundgraph` 工程文件格式

ANAE 编辑器的本地工程封装。它是编辑器文件格式，不是公共 SoundGraph 契约的一部分；内层 `graph` 仍按当时的公共 Schema 校验和迁移。

## 结构

```json
{
  "fileVersion": 2,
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
  },
  "nodeNames": { "osc": "主振荡器" },
  "sampleBindings": {
    "sample-1": {
      "assetId": "9d8b5de44942901a30cec0d810e4620af0ca840843ba430c48d22b3f7386a9e7",
      "name": "mono-440.wav",
      "sampleRate": 44100,
      "durationSeconds": 0.3,
      "channels": 1
    }
  },
  "assets": [
    {
      "assetId": "9d8b5de44942901a30cec0d810e4620af0ca840843ba430c48d22b3f7386a9e7",
      "name": "mono-440.wav",
      "mimeType": "audio/wav",
      "bytes": "UklGRi..."
    }
  ]
}
```

- `fileVersion`：封装版本。当前为 `2`，读取时兼容 `1`。未知版本直接拒绝。
- `graph`：完整 SoundGraph，保留模块版本、参数、包络、连线、输出、声层和时间线。节点仍用数值 `sampleId` 引用会话内素材。
- `layout`：以节点 ID 为键的画布坐标，`$output` 是输出卡片。坐标必须是有限数字；画布可无限平移，不限制正负范围。
- `nodeNames`：可选，节点自定义名称。保存时省略空名称，读取时忽略不在图中的 ID。
- `sampleBindings`：可选，以节点 ID 为键的素材身份。`assetId` 是原始字节的 SHA-256。读取时忽略陈旧节点 ID，并校验采样率、时长和声道数。
- `assets`：可选，工程实际引用的原始音频字节，按 `assetId` 去重。`bytes` 是 Base64。所有素材解码后的总大小上限为 16 MB。只有存在嵌入素材时文件才写 `fileVersion: 2`；没有素材的工程仍写版本 1。

## 打开顺序

1. 读取 JSON，检查对象、`fileVersion`、`graph`、`layout`、`nodeNames`、`sampleBindings` 和 `assets` 的结构与上限。
2. 用当前模块定义验证 SoundGraph；旧 0.1.0 图按现有迁移路径处理。
3. 校验布局坐标，过滤已经不在图中的 ID，为缺少位置的节点补默认位置。
4. 先解码所有嵌入素材并核对 `assetId`。任一素材损坏、哈希不符或解码失败时整体中止，当前工程、素材绑定和音频注册表保持不变。
5. 按 `sampleBindings.assetId` 在会话素材表中定位素材，重映射节点 `sampleId`。没有可验证绑定的节点保持缺失，等待用户显式绑定。
6. 通过 SDK 创建新的 Core 和引擎；成功后停止旧试听、切换工程、替换当前素材绑定并清空撤销历史。
7. 任意一步失败都保留当前工程和当前绑定，只显示原因。

## 兼容

M2-35 固定的读取基线：图 0.1.0 和 0.2.0 都可进入编辑器；文件版本 1 表示无嵌入素材，版本 2 表示带嵌入素材；未知图版本、未知文件版本、坏连接、缺少模块和坏素材都被拒绝。坏连接的诊断带节点和端口，例如 `Invalid connection bad at osc.missingIn.`。无素材版本 1 的样例是 `work/m2-25/layers-saved.soundgraph`，带素材版本 2 的样例是 `work/m2-24/portable.soundgraph`，对应的固定 WAV 在 `work/m2-35/baseline/`。

- 封装版本与 SoundGraph 版本独立。版本 1 没有嵌入素材，按 `sampleBindings` 中的 `assetId` 在当前会话查找；同会话重开可以恢复，换会话后显示缺失。
- 版本 2 才能跨会话恢复素材。读取时同时接受版本 1 和 2；保存含素材的工程写版本 2，没有嵌入素材时写版本 1。
- 素材按内容哈希去重。多个节点引用同一素材时只保存一份字节，读取后共用一个会话句柄。
- 打开带嵌入素材的工程前先完成全部校验和解码。失败时不会切换工程，也不会覆盖当前素材绑定。
- 工程文件不保存试听会话或撤销历史。
- 工程文件的下载与打开入口在 ANAE 编辑器工具栏；文件扩展名 `.soundgraph`，JSON 文本。