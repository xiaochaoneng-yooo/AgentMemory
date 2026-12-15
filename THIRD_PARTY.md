# Third-party notices

- The bundled `ui/lucide.min.js` is Lucide v0.468.0. Its copyright notice and ISC terms are included in [ui/lucide.LICENSE](ui/lucide.LICENSE).
- npm dependencies are not bundled. See `package-lock.json` and `engine/package-lock.json` for exact versions and metadata. Consult each installed package for its license.
- Model weights and tokenizer files are **not** distributed with the source. Review the upstream model cards and terms before choosing an optional download. The downloader uses ModelScope and checks file digests in `scripts/models.mjs`.

| Source | Revision | Upstream path → local path |
| --- | --- | --- |
| [Xenova/bge-small-zh-v1.5](https://modelscope.cn/models/Xenova/bge-small-zh-v1.5) | `08d7186b7de51be7c12444137221ad96825593d6` | `onnx/model.onnx` → `models/model.onnx`, `tokenizer.json` and `tokenizer_config.json` → `models/` |
| [unsloth/Qwen3-4B-Instruct-2507-GGUF](https://modelscope.cn/models/unsloth/Qwen3-4B-Instruct-2507-GGUF) | `0b0406b39725d752255ffeb48f102c66f98e14aa` | `Qwen3-4B-Instruct-2507-Q4_K_M.gguf` → `models/qwen.gguf` |
