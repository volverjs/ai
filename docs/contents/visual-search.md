---
index: 9
section: Get Started
title: Visual search
description: 'Find pictures in a local collection using another image or a short English description.'
---

### Try visual search

This experiment is part of 0.9.0. Open the [playground](./#/examples/visual-search) and compare **Cover** and **Contain** on the first image. Expand **Model downloads** to see what the browser loads. Choose a framing mode and select **Build index**.

In **Contain**, use the color picker, enter six hex digits with or without `#`, or choose white, neutral gray or black. **Reset** restores white. An incomplete code keeps the last valid color and results. Choose **Keep** beside the current color or press Escape to discard the edit. Changing the mode or applying a different color clears the index and results but keeps your images. Rebuilding is always explicit.

The playground shows elapsed time while the model starts. A percentage refers to the model file, not the whole job. Once the first image is ready, the bar tracks completed images. The playground releases the image worker after indexing and reuses the saved vectors for **Find similar**. Only one model is kept active: switching between an external image and text can take a few seconds or require another download if the browser did not cache the files. This is a playground policy, not the default behavior of `ImageEmbedding`.

Try **Find similar** on one of the sample shapes, **Search by image** with another file, or **Search by text** with a short English description. The results show the submitted description or reference image. Editing a description clears its old ranking. **Open images** replaces the collection only after all new previews are ready. If a file is unreadable, remove it and try again. Canceling a selection preserves the existing index. **Clear all** drops previews, the in-memory index and the workers. It does not erase the browser's model cache.

The first image operation loads about 89 MB of weights. The first text query loads about 65 MB plus a tokenizer (2.2 MB). Both use WebAssembly. Ask for consent before each download. Images, filenames and queries are not sent to the model host. Use `modelBaseUrl` and `wasmBaseUrl` to serve pinned assets yourself. A model host still sees requests for public assets.

### Search local files

```typescript
import { ImageEmbedding, ImageSearch } from '@volverjs/ai'

async function rank(files: File[], query: Blob | string, signal: AbortSignal) {
    const encoder = new ImageEmbedding()
    const catalog = files.map((photo, id) => ({ id, photo }))
    const index = new ImageSearch<typeof catalog[number]>(encoder)
    try {
        await index.index(catalog, { id: 'id', image: 'photo', signal })
        return await index.search(query, { topK: 5, signal })
    }
    finally {
        index.clear()
        encoder.terminate()
    }
}
```

Keep the index and encoder alive across queries in an interactive app. `search()` treats every string as text, never as a path or URL. Use a `File` or `Blob` for a reference image. `embedImage(image)` and `embedText(description)` return `{ output }` with one L2-normalized `Float32Array` of 512 values. `visionReady` and `textReady` indicate which model has loaded. Text is limited to 1,024 UTF-16 units and 77 tokens including special tokens. Shorten the query on `ERR_AI_TOKEN_LIMIT`; it was not silently truncated.

`index()` processes one image at a time. Use unique, nonblank string IDs or finite numbers. The `image` option accepts a field name or a loader `(item, signal) => image` that can be asynchronous. The index retains each item. For large inputs, keep only metadata on items and load bytes on demand. Do not mutate the items or their bytes during indexing. Pass `onIndexProgress` to receive `{ processed, total }`, or `onProgress` for browser model downloads. A failed build leaves the old index usable. A new build supersedes the pending one. `clear()` cancels builds and searches without terminating the borrowed encoder. Terminate it separately to stop workers and release model memory.

Scores are cosine similarities, not probabilities. Higher is closer. `topK` defaults to 5 and `minScore` to -1. Ties follow catalog order. Calibrate thresholds separately for image and text queries. A reference image can match itself. Use still PNG, JPEG or WebP up to 25 MiB, 8,192 pixels per side and 16,777,216 pixels overall. Decoder behavior and scores can vary by platform.

### Choose image framing

- `fit: 'cover'` is the default. It crops the center square, so details near the edges can disappear. Existing neutral-gray center-crop indexes still work.
- `fit: 'contain'` keeps the full oriented image and centers it in a square. Set `background` to a six-digit `#RRGGBB` color (default `#ffffff`) for the margins. An odd spare pixel goes on the right or bottom. Cover does not accept a padding color.

Both modes resample to 224 × 224 in the worker. Contain computes the margins directly without creating a full-size square bitmap. The preview and encoder composite transparent source pixels onto neutral gray (RGB 128, 128, 128), independently of the margin color. This keeps white and black details visible. Older experimental white-matte snapshots must be rebuilt.

The encoder uses the same framing for indexing and reference images. Its `fit` and `background` are fixed at construction. Changing either requires a new encoder and a rebuilt image index. Text embeddings do not change, but a text query against a portable image index must still use that index's framing. Text-search indexes are unaffected.

### Build a portable index on Node

Install the optional Node inference peers and provision only the necessary assets in a trusted, private directory. Node does not download them during inference. Building indexes or comparing images needs `clip-vision` and both peers, not `clip-text`. Text queries on an imported index need `clip-text` and Transformers.js, without a direct Sharp peer. Transformers.js can still install Sharp transitively.

```bash
pnpm add @huggingface/transformers@4.3.2 sharp@^0.35.6
pnpm exec volver-ai models install clip-vision --model-path ./models
pnpm exec volver-ai models install clip-text --model-path ./models
pnpm exec volver-ai models verify --model-path ./models
```

```typescript
import { createHash } from 'node:crypto'
import { ImageEmbedding, ImageSearch } from '@volverjs/ai/node'

async function precompute(items: { id: string, image: Uint8Array }[]) {
    const rows = items.map(({ id, image }) => ({
        id,
        image,
        hash: createHash('sha256').update(image).digest('hex')
    }))
    const encoder = new ImageEmbedding({ modelPath: './models', fit: 'contain', background: '#ffffff' })
    const index = new ImageSearch<typeof rows[number]>(encoder)
    try {
        await index.index(rows, { id: 'id', image: 'image', fingerprint: 'hash' })
        const data = await index.exportIndex()
        const catalog = rows.map(({ id, hash }) => ({ id, hash }))
        return { data, catalog }
    }
    finally {
        await encoder.terminate()
    }
}
```

Keep the model directory read-only during inference. Neither `modelPath` nor the files inside it should be symbolic links. Never take the directory from a request. `models verify` checks every detected installation, including an incomplete text encoder beside a working vision encoder. Use `models verify clip-vision` or `models verify clip-text` to check just one. Each encoder uses its own lazy CPU process with the Node queue limits and timeout. Use `onIndexProgress` to track images. Download progress (`onProgress`) is browser-only. Pass encoded `Uint8Array` or `Buffer` images, never a path. Apply your own upload, concurrency and process memory limits.

### Query from metadata in the browser

```typescript
import { ImageEmbedding, ImageSearch } from '@volverjs/ai'

async function lookup(data: ArrayBuffer, catalog: { id: string, hash: string }[]) {
    const encoder = new ImageEmbedding({ fit: 'contain', background: '#ffffff' })
    const index = new ImageSearch<typeof catalog[number]>(encoder)
    try {
        await index.importIndex(data, catalog, { id: 'id', fingerprint: 'hash' })
        return await index.search('a blue triangle on a white background')
    }
    finally {
        encoder.terminate()
    }
}
```

Import needs neither images nor models. The first text search loads only the text encoder. Use the same ID and fingerprint field names in both runtimes. Supply an immutable image revision or content hash of 1 to 256 UTF-16 units, not a filename. Recompute it whenever the image changes. If you reuse a stale fingerprint the old vector still matches. Missing, extra or changed records and incompatible `.vvai` snapshots are rejected without inference. Ordering may change. The binary layout is shared with text search, but the vector spaces are separate.

A `.vvai` file contains vectors and fingerprints, not images. It is not encrypted or authenticated. Isolate catalogs by tenant, check access before indexing and distribute only trusted snapshots to authorized readers. `vectorBytes` counts the vector buffers only, not the retained catalog or model memory.

### Research limitations

The [ONNX conversion](https://huggingface.co/Xenova/clip-vit-base-patch32/tree/6b7c523703ae26e39be4b03774966f8571c7f523) lists MIT. Read the [original CLIP model card](https://huggingface.co/openai/clip-vit-base-patch32) before evaluation. It describes a research model, restricts evaluation to English, and identifies deployment, surveillance and facial recognition as out of scope. Use a fixed, authorized collection and measure relevance, bias and resource use on representative examples. The sample shapes do not establish accuracy on real products or photos. This experimental API may change before 1.0.
