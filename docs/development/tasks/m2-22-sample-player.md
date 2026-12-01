# M2-22 · WAV、MP3 导入与采样播放器

- **负责人** A。
- **前置** [M2-21](m2-21-stereo-routing.md)、[M2-16](m2-16-reverb.md)。
- **状态** 已规划。

## 执行交接

- **交付。** 从编辑器导入 WAV 或 MP3，生成 SamplePlayer 节点，并接入现有增益和混响。
- **改动范围。** `apps/anae-editor/src/`、`packages/contracts/`、`packages/soundgraph/`、`packages/anae-core/`、`packages/sdk/`、`packages/renderer-webaudio/` 和对应测试。
- **实现顺序。** 先评审资源 ID、解析能力和文件大小范围，再实现本地导入、解码、播放器注册与试听、导出。
- **边界与回归。** 测试无法解码、资源丢失、空文件、不同采样率或声道和停止重播。用许可可追溯的回归样本。

## 验收

各导入一段 WAV 和 MP3，接入同一个混响节点试听并导出，在工程中保留源素材的原始内容。

开工时核对路径、基线和实际测试命令。按[共用验收规则](README.md#规划卡与验收)运行对应检查，把结果写回本卡。
