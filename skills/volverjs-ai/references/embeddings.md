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

Call only on the client after consent. `embed` always returns an event with an array in `output`, including a one-element array for a string. Send 1 to 16 nonblank texts at a time. Use `signal` and `onProgress` in the second argument. Keep the instance alive while a search index borrows it.

For self-hosting mirror the catalog revision, tokenizer assets, `config.json` and `onnx/model_quantized.onnx` under `modelBaseUrl/<model>/resolve/<revision>/`. Serve the exact matching `onnxruntime-web` WASM and `.mjs` variants under `wasmBaseUrl`. Verify hosts and version pins in the consuming build.

A custom source implements `embed(texts, { signal, onProgress })` and returns a promise of `{ output: Float32Array[] }`. Preserve order and produce one finite nonzero vector per text. Set `dimensions`, `cacheIdentity` for persistence and `indexIdentity` for portable files. Rebuild when changing vector spaces. An anonymous source must keep its model and preprocessing fixed.
