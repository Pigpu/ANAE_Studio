# @audio/encode-mp3 2.0.1

M2-10 的浏览器本地 MP3 编码依赖。

- 包名：`@audio/encode-mp3`
- 固定版本：`2.0.1`，`package.json` 精确锁定，`package-lock.json` 记录完整依赖树。
- 来源：[audiojs/encode](https://github.com/audiojs/encode/tree/main/packages/encode-mp3) · [npm](https://www.npmjs.com/package/@audio/encode-mp3)
- 实现：ESM 包，内含 WASM 版 libmp3lame（经 wasm-media-encoders），在浏览器和 Node 中运行。
- 浏览器兼容：Chrome 120+ 的 ESM、WebAssembly 和 Blob 环境。2026-11-30 在 headless Chrome 的 ANAE 编辑器里实际编码并解码 128 kbps、192 kbps 的 48 kHz 单声道 MP3。
- 实际使用参数：界面提供 44.1 kHz 和 48 kHz；CBR 码率 128 kbps 和 192 kbps。编码器初始化也接受 32–320 kbps 的 CBR 码率，界面只暴露已验证的两档。
- 许可：MIT。许可证要求在所有副本或实质部分中保留版权声明和许可声明。仓库在本文保留原文，发布构建时随产物附上本文件和依赖包内的 `LICENSE`。
- 版权：Copyright (c) 2026 Dmitry Iv.

```text
MIT License

Copyright (c) 2026 Dmitry Iv.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```