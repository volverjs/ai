---
index: 3
section: Get Started
title: Semantic search
description: 'Find related records in a local collection even when a query uses different words or another language.'
---

### Choose an embedding model

`Xenova/paraphrase-multilingual-MiniLM-L12-v2` supports Italian and English. Its quantized weights and tokenizer total about 135 MB. For English-only collections, `Xenova/all-MiniLM-L6-v2` needs about 24 MB. Both run in a WebAssembly worker and produce 384-dimensional vectors using mean pooling and L2 normalization. Vectors from different models are not interchangeable.

In the browser, creating an `Embedding` starts a worker. The first call to `init`, `embed`, or a non-empty `index` starts loading model assets. Ask before downloading. Input text is processed locally. Set `modelBaseUrl` and `wasmBaseUrl` to serve the assets yourself. For local CPU inference in an application backend, see [Run on a Node server](./#/semantic-search#run-on-a-node-server).

### Index and search

```typescript
import { Embedding, SemanticSearch } from '@volverjs/ai'

const encoder = new Embedding({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
})
const records = [
    { id: 1, title: 'Rimborso di un ordine' },
    { id: 2, title: 'Cambiare la password' }
]
const index = new SemanticSearch<typeof records[number]>(encoder)
const controller = new AbortController()

try {
    await index.index(records, {
        id: 'id',
        fields: ['title'],
        signal: controller.signal,
        onIndexProgress: ({ processed, total }) => {
            console.log(processed, total)
        }
    })
    const results = await index.search('How do I get my money back?', {
        topK: 1
    })
    console.log(results[0]?.item.title)
}
finally {
    index.clear()
    encoder.terminate()
}
```

IDs must be unique, finite numbers or non-empty strings. The index sends only the selected text and number fields to the encoder, joined with newlines in the specified order. A record without searchable text fails validation before downloading anything. Use short records: the model truncates long input. Treat records as immutable until the next successful update.

`search` returns `{ id, item, score }` hits in descending score order. Ties follow input order. `topK` defaults to 5. Use `minScore` between -1 and 1 to filter the final score in each mode. Scores are not probabilities. An empty index or blank query returns an empty list without running inference.

### Hybrid and keyword search

```typescript
const hits = await index.search('bike helmet VR-88', {
    mode: 'hybrid',
    semanticWeight: 0.65,
    topK: 3
})
const { hybrid, semantic, keyword } = await index.compare('VR-88')
```

- `semantic` (default): cosine similarity between normalized embeddings.
- `keyword`: exact whole terms, ignoring case and Latin accents. Only matching items are returned. This mode does not encode the query. The shared index still requires document embeddings when built without a cache hit.
- `hybrid`: `semanticWeight * cosine + (1 - semanticWeight) * keywordScore`. The default weight is 0.65. Set it to 0 for keyword-only results or 1 for semantic-only results. Intermediate weights can return a semantic match without word overlap. Fusion runs on the full collection before selecting the best results.

The keyword score is the fraction of distinct query terms present, weighted by `1 + log((N + 1) / (df + 1))`. `N` is the record count and `df` is the number of records containing the term. Missing words count in the denominator. Identifiers such as `VR-88`, `AC/771`, `USB_H42` and `2.1` stay whole. The ID is only searchable if you also include it in `fields`. Keyword postings are rebuilt from those fields in memory, never persisted.

`compare` returns all three lists using a single query embedding. In Vue, `compare` populates `comparison` and sets `results` to the hybrid list. It shares cancellation and latest-query handling with `search`.

### Query normalization

`search` and `compare` accept `queryNormalization`. The same option is available in `useSemanticSearch` calls and in the `useSemanticCombobox` configuration.

- `auto` (default) trims the query, normalizes Unicode to NFC, collapses whitespace and lowercases ordinary words. It preserves the case of tokens containing digits, `_`, `@`, `/`, `-` or a lowercase letter followed by an uppercase letter. Examples include `AX-204`, `USB_H42` and `iPhone`.
- `preserve` only trims the ends. Use it when the encoder needs the original spelling, for example for proper names, acronyms or case-sensitive identifiers.
- `lowercase` normalizes spacing and Unicode as above, then lowercases the entire query, including codes.

```typescript
const names = await index.search('Orion Vale', { queryNormalization: 'preserve' })
```

Keyword matching folds case and Latin accents independently of the query policy. For example, `STRASSE` matches `Straße` and `caffe` matches `caffè`, but vowel signs in `दिन` and `दान` keep those words distinct. Normalization affects neither displayed text nor document embeddings. You can switch policies without rebuilding an index. The combobox reuses the last search when different spellings normalize to the same query.

### Incremental indexing

After `index` or `importIndex`, choose the form that matches your data source:

```typescript
// Full collection: omitted IDs disappear, ties follow this order.
await index.index(records, { id: 'id', fields: ['title'] })

// Change set: upserts are full records, not partial field patches.
await index.update({
    upsert: [{ id: 1, title: 'Rimborso e resi' }],
    remove: [2]
})
console.log(index.indexStats) // { encoded: 1, reused: 0 }
```

Both paths reuse vectors when the ID (including its type), projected text, field selection and encoder are unchanged. Metadata-only edits and reordering do not require inference. Term postings update when text changes. A full collection still requires a scan. `update` preserves existing positions, appends new IDs and ignores absent removals. Duplicate upserts or an ID present in both lists reject the operation. Pass `rebuild: true` to `index` to bypass reuse.

`indexStats` describes the last completed operation. `onIndexProgress` counts reused records as processed. Await consecutive changes: a new operation supersedes any pending one and starts from the last committed collection. A failed or cancelled operation keeps the previous index, including its keyword matches.

### Run on a Node server

Use the separate `@volverjs/ai/node` entry in 0.5.0 or later. It requires ESM, Node 22.13+ in the 22 line or Node 24+, and a supported native CPU platform. In the server application, install the optional peer for inference:

```bash
ONNXRUNTIME_NODE_INSTALL=skip pnpm add @huggingface/transformers@4.3.2
```

`skip` avoids extra GPU downloads on platforms with bundled CPU binaries. The Node entry does not require Vue. OCR, background removal and image encoding for [visual search](./#/visual-search) need a direct Sharp peer. Text queries do not, although Transformers.js may install Sharp transitively.

Provision one of these revisions under `modelPath/<model>/resolve/<revision>/` (default root: `./models`, resolved at construction):

| Model | Revision |
| --- | --- |
| `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | [2c4055b12046f11709e9df2c122e59ffbdc2f900](https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2/tree/2c4055b12046f11709e9df2c122e59ffbdc2f900) |
| `Xenova/all-MiniLM-L6-v2` | [751bff37182d3f1213fa05d7196b954e230abad9](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9) |

Copy `config.json`, `tokenizer.json`, `tokenizer_config.json` and `onnx/model_quantized.onnx` byte for byte. Use regular files, not Git LFS pointers or symlinks. The child checks the four SHA-256 digests before loading. Keep the mirror read-only and immutable while in use. No remote fallback, client-selected paths or request-specific model IDs.

```typescript
import { readFile } from 'node:fs/promises'
import { Embedding, SemanticSearch } from '@volverjs/ai/node'

const encoder = new Embedding({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    modelPath: './models',
    maxPending: 4,
    timeoutMs: 120000
})
const rows = [{ id: 1, title: 'Reset a password' }, { id: 2, title: 'Request a refund' }]
const options = { id: 'id', fields: ['title'] } as const
const index = new SemanticSearch<typeof rows[number]>(encoder)
try {
    await index.index(rows, options)
    const path = './help-v1.vvai'
    await index.saveIndex(path)

    const restored = new SemanticSearch<typeof rows[number]>(encoder)
    await restored.importIndex(await readFile(path), rows, options)
    const hits = await restored.search('ho dimenticato la password', { mode: 'hybrid', topK: 1 })
    const vectors = (await encoder.embed(['Password', 'Rimborso'])).output
}
finally {
    await encoder.terminate()
}
```

- **Serving requests:** keep one encoder per model alive until shutdown. `init()` optionally warms the process. Otherwise the first `embed()` starts it. Each call accepts 1 to 16 nonblank strings, at most 16 KiB of UTF-8 per string, and returns one normalized `Float32Array` per string in input order. Both tokenizers truncate at 512 tokens, including special tokens. Split long documents before indexing. Limit request and query sizes before search, including keyword queries.
- **Load:** each instance runs one batch at a time in its own child. `maxPending` (1 to 16, default 4) includes active work. Queries and indexing batches compete for the same slots. `ERR_AI_BUSY` rejects the request or build without retrying. The previous index stays searchable. Schedule builds outside peak traffic or retry the full change later with bounded backoff. An aborted active request stops waiting but retains its slot until the native call finishes or times out. `timeoutMs` applies separately to startup and each active batch, not queue time. A stopped process rejects unsent work with `ERR_AI_NOT_STARTED` if another batch was active. A new request can restart it. Use `signal` for client disconnects and `onIndexProgress` for indexing; local weights have no download progress.
- **Isolation:** sending text from a browser to your server transfers that text. Do not silently switch runtimes. Filter records by authorization **before** indexing, isolate tenants and return only permitted properties. `hit.item` contains the original object, not just `fields`. Do not log queries, vectors or results. Ranking is exact and runs in memory in the parent, so size the collection for its event loop and memory budget.
- **Writes:** use one writer per index. Serialize each update and its save together. Concurrent builds supersede one another, they do not merge. `saveIndex(path, { signal })` returns the byte count and publishes a complete file under a new name using a hard link. Use a private, pre-existing directory on a filesystem that supports hard links. Files request mode `0600` on POSIX. An existing name fails with `EEXIST`. Publication is atomic, but the parent directory is not synced: after a power loss the new name may be missing. Keep the previous snapshot until the replacement has been verified. A killed writer or a cleanup failure can leave a private `.tmp` file. The `AI_INDEX_CLEANUP` warning does not change the result of publication. `clear()` and `clearCache()` do not delete files. Manage retention and access in the application.
- **Restore:** `importIndex` reads bytes, not a path. Use only a trusted snapshot paired with the matching authorized records. A strict restore and a keyword query need no model. Semantic and hybrid queries with positive semantic weight use the encoder. CPU and browser WASM share the model identity and file format, not a guarantee of bit-identical floating-point scores or tie order for near matches.

### Precompile and export

To avoid document inference on every client, export a built index once. With Web Crypto available, `await index.exportIndex()` returns an `ArrayBuffer` suitable for a `Blob` or a file. An export captures the last complete snapshot and rejects if that snapshot is cleared or replaced during serialization.

The repository also includes an offline Node build script. From a checkout, run `pnpm install --frozen-lockfile` and `pnpm build`. Prepare a local model mirror as described in `test/SEMANTIC_SEARCH.md`. Use a JSON array with the same IDs and projected content as the client.

```bash
pnpm precompile:search --mirror ./models --input ./products.json \
    --output ./products.vvai --id id --field title --field description
```

Run the CLI in a trusted build directory. Use relative paths inside it for the model mirror, `.json` input and `.vvai` files. Create the output directory first. Absolute paths, parent traversal and symbolic links are not supported. To keep data outside the checkout, run `node /path/to/ai/scripts/precompile-search.mjs` from your build directory with the same relative arguments.

The script defaults to multilingual MiniLM. Use `--model Xenova/all-MiniLM-L6-v2` for the English model. For incremental builds, add `--previous ./products.vvai` and choose a new output path. The script refuses to overwrite an existing file. In 0.5 the output directory must support hard links. The script now shares the Node encoder, including its 16 KiB UTF-8 limit per newly encoded record after field selection, trimming and joining with newlines. Oversized inputs fail the build rather than being silently cut or skipped. The encoder uses local assets only and loads lazily when embeddings are missing. It is not a browser dependency.

On the client, load the matching records separately. Metadata can differ, and records can arrive in a different order. The current record order breaks ties.

```typescript
import { Embedding, SemanticSearch } from '@volverjs/ai'

const encoder = new Embedding({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
})
const index = new SemanticSearch<typeof products[number]>(encoder)
const response = await fetch('/products.vvai')
if (!response.ok) {
    throw new Error('Cannot load the product index')
}
await index.importIndex(await response.arrayBuffer(), products, {
    id: 'id',
    fields: ['title', 'description']
})
const exact = await index.search('AX-204', { mode: 'keyword' })
```

Import accepts an `ArrayBuffer` or `Uint8Array` (including Node buffers). By default it rejects stale records, mismatched encoders or fields, invalid vectors and corrupted files with `InvalidIndexError`, without invoking the encoder. Use `allowUpdates: true` only if you explicitly want to reconcile a changed collection and allow inference for missing records. The model and fields must still match. Both import and export accept an `AbortSignal` through `signal`.

For a custom `EmbeddingSource`, provide a stable `indexIdentity` (defaults to `cacheIdentity`) and the expected `dimensions`. An anonymous in-memory source must keep the same encoder throughout its lifetime. If the model or preprocessing changes, change the identity and reindex, or create a new instance. To pair a Node embedding pipeline with the built-in browser worker, use `embeddingIdentity(model)` from `@volverjs/ai` only with the same catalog model, pinned revision, dtype, pooling and normalization. The portable identity intentionally does not depend on the deployment URL or device.

Files contain per-record SHA-256 fingerprints and float vectors, not record IDs, raw text, query history or model weights. They are **not encrypted**. Embeddings can disclose information and guessed records can be checked against fingerprints. The checksum detects corruption, not malicious replacements. Serve trusted files with the same access controls as the data. Import and export require Web Crypto (HTTPS or localhost in a browser).

### Cancellation and ownership

Indexing uses batches of 8 records by default. Choose `batchSize` between 1 and 16. If `onIndexProgress` returns a promise, the build waits for it, including when all rows are reused. Call `controller.abort()` to stop waiting for the encoder, a progress callback or a queued IndexedDB open and prevent subsequent batches. Cancellation also stops a pending query or comparison from waiting for a custom encoder. Work already started by the encoder or callback can still finish, but its result is discarded. A newer build supersedes an older build. Failed or cancelled builds never replace the last complete index. A successful replacement or `clear()` cancels searches on the old snapshot.

The index holds the original records and vectors in memory. `vectorBytes` counts the vector buffers, not the model or the browser's total memory. `clear()` releases the records and vectors, not the worker or browser model cache. The encoder can serve multiple independent indexes. Call `terminate()` when its last owner is done.

### Vue

```markup
<script setup lang="ts">
import { useSemanticSearch } from '@volverjs/ai/vue'

const records = [
    { id: 1, title: 'Rimborso di un ordine' },
    { id: 2, title: 'Cambiare la password' }
]
const { index, search, results, isIndexing, size, clear } =
    useSemanticSearch<typeof records[number]>({
        model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
    })
</script>

<template>
    <button :disabled="isIndexing"
        @click="index(records, { id: 'id', fields: ['title'] })">
        Build local index (135 MB on first use)
    </button>
    <button :disabled="!size" @click="search('refund')">Search</button>
    <button @click="clear()">Clear</button>
    <p v-for="hit in results" :key="hit.id">{{ hit.item.title }}</p>
</template>
```

`useSemanticSearch` exposes `index`, `update`, `importIndex`, `exportIndex` and a reactive `indexStats`. Index builds, imports and updates share `cancelIndex`, `indexProgress` and `indexError`. Queries share `cancelSearch` and `searchError`. The latest operation in each group wins. Failed or cancelled operations in those groups resolve to `undefined`. `exportIndex` returns a separate promise that rejects on failure. With `global: true`, matching scopes share the model worker but never the indexed records. Leaving the last scope terminates the worker.

### Searchable combobox

`useSemanticCombobox` works with the async filter of `VvCombobox` without importing `@volverjs/ui-vue` into the AI library. Start with a flat list of products. Use the same ID ref for `selected` and `v-model` so that matching labels survive a new search. For `multiple`, supply an array of IDs.

```markup
<script setup lang="ts">
import { useSemanticCombobox } from '@volverjs/ai/vue'
import { VvButton, VvCombobox } from '@volverjs/ui-vue/components'
import { ref } from 'vue'

const products = [{ id: 'p1', title: 'Casco da bici', sku: 'VR-88' }]
const productId = ref<string>()
const {
    options, searchFunction, setItems, enableSemantic, disableSemantic,
    semanticEnabled, isIndexing, isSearching, indexError, searchError
} = useSemanticCombobox<typeof products[number]>({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    id: 'id',
    fields: ['title', 'sku'],
    selected: productId,
    topK: 10,
    minLength: 3
})
setItems(products)
</script>

<template>
    <VvCombobox
        v-model="productId" name="product" label="Product" searchable
        value-key="id" label-key="title" :debounce-search="250"
        :options="options" :search-function="searchFunction" :loading="isSearching"
    />
    <VvButton v-if="semanticEnabled || isIndexing" label="Use keywords only" @click="disableSemantic" />
    <VvButton v-else label="Enable hybrid search (135 MB plus runtime)" @click="enableSemantic" />
    <p v-if="indexError || searchError" role="alert">Using keywords only.</p>
</template>
```

`setItems` prepares keyword results without requesting the model. Alternatively, `await importIndex(bytes, products)` loads a matching precompiled index in keyword mode. In `semantic` or `hybrid` mode, `enableSemantic()` builds missing vectors or enables the imported vectors. Only an eligible query then needs the query encoder. `index(products)` builds and enables the index for a complete collection, including incremental replacements. In `keyword` mode, `enableSemantic()` has no effect and `index(products)` can build vectors but never enables semantic queries. Use `setItems` instead. Use the component's debounce rather than a second query watcher.

The default is hybrid after opt-in. Empty input shows the first `topK` records, short queries use whole terms and selected labels stay available outside the result page. On inference failure the adapter exposes `searchError` and switches to keywords until explicitly enabled again. `clear()` discards the catalog, not the parent's selection. Clear both when changing users or tenants. The examples page includes a product combobox with a separate sample catalog.

### Optional persistence

Pass a non-empty `cacheKey` to store one snapshot in IndexedDB. This is off by default, including in the playground. Use a distinct key for each user and dataset. Do not put personal information in the key.

```typescript
const index = new SemanticSearch<typeof records[number]>(encoder, {
    cacheKey: 'help-articles'
})
await index.index(records, { id: 'id', fields: ['title'] })
console.log(index.cacheHit)
await index.clearCache()
```

Call `index` with the current records on each visit. A schema fingerprint covers the encoder (including the model root and device preference), ID field and ordered search fields. Per-row fingerprints cover typed IDs and projected text. A compatible snapshot can be partially reused after additions, edits or removals. `cacheHit` is true only for a complete restore from IndexedDB. Use `indexStats.reused` for partial or in-memory reuse. When the collection changes, the cache writes a complete binary snapshot, not individual rows. Old or corrupt cache formats are treated as misses.

Keyword-only queries can run without loading the model after a restore. Semantic queries, hybrid queries with a positive semantic weight and comparisons still need the query encoder. A custom embedding source needs a stable `cacheIdentity` covering every setting that affects its vectors.

Only vectors, fingerprints and format metadata are stored under the key. Vectors can disclose information and the unsalted hashes can confirm guesses about a record. `clear()` or scope disposal clears memory; neither cancellation nor clearing memory rolls back an already committed IndexedDB write. Call `await clearCache()` to also delete the persisted entry, for example on sign-out. The same options and methods are available on `useSemanticSearch`, where `cacheHit` is a ref. Explicit persistence needs IndexedDB and Web Crypto. If a transaction fails, the operation rejects and the previous index stays active. Retry with a memory-only instance if storage is unavailable.

### Raw vectors

Pass one text or up to 16 texts. The core `Embedding.embed()` returns a worker result object. Its `output` property is an array of vectors, even for one text:

```typescript
const { output } = await encoder.embed('hello')
console.log(output[0].length)
```

The Vue `useEmbedding` composable extracts `output` for you. On success, `embed()` resolves to the vector array and `result.value` contains that array. The composable also exposes `error`, `isLoading` and `cancel`.

```typescript
import { useEmbedding } from '@volverjs/ai/vue'

const { embed, result } = useEmbedding({
    model: 'Xenova/all-MiniLM-L6-v2'
})
await embed(['Return an order', 'Request a refund'])
console.log(result.value[0].length)
```
