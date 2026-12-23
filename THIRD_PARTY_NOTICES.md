# 第三方组件

随仓库附带：

| 组件 | 位置 | 许可 |
| --- | --- | --- |
| three.js（含 OrbitControls、后处理） | `frontend-src/vendor/`、`public/vendor/` | MIT，见 `frontend-src/vendor/three.LICENSE` |
| pdf.js（pdfjs-dist 5.4.149 legacy 构建，在线查看 PDF 用） | `frontend-src/vendor/pdfjs/`、`public/vendor/pdfjs/` | Apache-2.0，见 `frontend-src/vendor/pdfjs/pdfjs.LICENSE` |
| Noto Sans SC（按字切片） | `frontend-src/fonts/noto-sc-*.woff2` | SIL Open Font License 1.1 |
| Rajdhani（按字切片） | `frontend-src/fonts/rajdhani-*.woff2` | SIL Open Font License 1.1 |

`node setup.js` 安装、不随仓库附带：

| 组件 | 来源 | 许可 |
| --- | --- | --- |
| @huggingface/transformers、onnxruntime-node、sharp 等 | npm（`tools/embed`） | Apache-2.0 / MIT 等，见各包 |
| pdfjs-dist | npm（`tools/files`） | Apache-2.0 |
| pdf-lib（PDF 合并/拆分/旋转/图片转 PDF） | npm（`tools/files`） | MIT |
| @napi-rs/canvas（PDF 页面渲染成图片给本机 OCR） | npm（`tools/files`，随 pdfjs-dist 装） | MIT |
| bge-small-zh-v1.5（Xenova ONNX 版） | Hugging Face `Xenova/bge-small-zh-v1.5` | MIT |
| Florence-2-base-ft（ONNX 版） | Hugging Face `onnx-community/Florence-2-base-ft` | MIT |
| PP-OCRv4 检测 / 识别（ONNX 版） | Hugging Face `SWHL/RapidOCR` | Apache-2.0 |
| sherpa-onnx 念字程序（官方发布版，Windows 上加了 UTF-8 manifest） | GitHub `k2-fsa/sherpa-onnx` 发布页（`tools/sherpa-onnx`） | Apache-2.0 |
| resedit（改 Windows 程序的 manifest） | npm（`tools/voice`） | MIT |
| sherpa-onnx 声音模型 | 它在设置里挑了以后从官方 `tts-models` 发布页下载 | 各模型自己的许可 |
| edge-tts | Python 包，用户自己的 Python 里安装 | LGPL-3.0 |
