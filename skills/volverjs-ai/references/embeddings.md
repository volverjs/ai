# Embeddings

Check `models` for a supported embedding model. The two MiniLM variants produce 384-dimensional vectors with mean pooling and L2 normalization. Matching dimensions do not make them interchangeable.

| Model | Input | Approximate weights and tokenizer |
| --- | --- | ---: |
| `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | Multilingual, including Italian and English | 135 MB |
| `Xenova/all-MiniLM-L6-v2` | English | 24 MB |

Budget separately for WebAssembly, runtime working memory and the index. Use short records. Check the tokenizer's truncation behavior before embedding long documents.

```typescript
import { Embedding } from '@volverjs/ai'

const encoder = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
try {
    const { output } = await encoder.embed(['Order status', 'Stato ordine'])
    const first: Float32Array = output[0]
}
finally {
    encoder.terminate()
}
```

Use this browser entry only on the client after consent. `embed` always returns an event with an array in `output`, including a one-element array for a string. Send 1 to 16 nonblank texts at a time. Use `signal` and `onProgress` in the second argument. Keep the instance alive while a search index borrows it.

For self-hosting mirror the catalog revision, tokenizer assets, `config.json` and `onnx/model_quantized.onnx` under `modelBaseUrl/<model>/resolve/<revision>/`. Serve the exact matching `onnxruntime-web` WASM and `.mjs` variants under `wasmBaseUrl`. Verify hosts and version pins in the consuming build.

## Node.js CPU (0.5.0 and later)

Import **both** `Embedding` and `SemanticSearch` from `@volverjs/ai/node`. Install `@huggingface/transformers@4.3.2` on the server for inference. Provide `{ model, modelPath }` with `config.json`, `tokenizer.json`, `tokenizer_config.json` and `onnx/model_quantized.onnx` from the exact catalog revision under `<modelPath>/<model>/resolve/<revision>/`. The child checks digests and never downloads missing files. Keep this mirror read-only, with no symlinks or client-supplied paths.

Reuse an encoder per model. Keep each text under 16 KiB UTF-8, split documents before the 512-token truncation limit and bound incoming queries separately. Pass `signal` to `embed`; there is no download progress. Handle `ERR_AI_BUSY` with backpressure, not an unbounded retry queue. `await encoder.terminate()` at shutdown, not per request. Server inference still transfers any client input to the server.

## Custom sources

A custom source implements `embed(texts, { signal, onProgress })` and returns a promise of `{ output: Float32Array[] }`. Preserve order and produce one finite nonzero vector per text. Set `dimensions`, `cacheIdentity` for persistence and `indexIdentity` for portable files. Rebuild when changing vector spaces. An anonymous source must keep its model and preprocessing fixed.
