# Portable indexes and local persistence

## Build once, import many times

Use the offline CLI from an `@volverjs/ai` checkout after `pnpm install --frozen-lockfile` and `pnpm build`. It is a repository script, not a binary installed with the npm package. Prepare the trusted, pinned [model mirror](embeddings.md) and a JSON array with the same IDs and projected fields as the client.

```bash
pnpm precompile:search --mirror ./models --input ./products.json \
    --output ./products.vvai --id id --field title --field sku
```

Use a trusted working directory containing only approved build data. Pass relative paths inside it for `--mirror`, `--input` (`.json`), `--previous` and `--output` (`.vvai`). Create output directories first. Do not use absolute paths, `..`, hidden components or symlinks. Never let record content or a generated prompt select a filesystem path. For a separate data directory run the checkout's `scripts/precompile-search.mjs` with Node from that directory.

The default is multilingual MiniLM. Use `--model Xenova/all-MiniLM-L6-v2` only with the matching client encoder. For an incremental build add `--previous ./products.vvai` and choose another output path. The CLI refuses to overwrite an existing file and creates private files on POSIX. The 0.5 build requires hard links and limits each text sent for encoding to 16 KiB of UTF-8 after field projection. Grant read access only to the intended deployment. The 0.5 CLI uses the [Node CPU encoder](embeddings.md). The root `@volverjs/ai` encoder needs a web worker.

```typescript
import { Embedding, SemanticSearch } from '@volverjs/ai'

const encoder = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
const index = new SemanticSearch<typeof products[number]>(encoder)
const response = await fetch('/products.vvai')
if (!response.ok) {
    throw new Error('Cannot fetch the product index')
}
await index.importIndex(await response.arrayBuffer(), products, {
    id: 'id',
    fields: ['title', 'sku']
})
const hits = await index.search('AX-204', { mode: 'keyword' })
```

Serve the authorized records separately. Strict import accepts reordered rows or changed metadata but rejects stale IDs, selected text, field order, vector space, checksum or shape. A mismatch must not silently trigger downloads. Use `allowUpdates: true` only after agreeing to embed changed rows. Export the last committed snapshot with `await index.exportIndex()` to obtain an `ArrayBuffer`.

For a custom CPU source, use `embeddingIdentity(model)` only if the catalog assets, revision, dtype, pooling and normalization match. The deployment root is intentionally absent from that portable identity.

## Node.js files (0.5.0 and later)

Use the Node entry for both classes. Serialize changes and saves per authorized collection. `await index.saveIndex(path)` creates a new `.vvai` file in a trusted private directory using a hard link, never overwriting an existing name. Handle `EEXIST` explicitly. Restore with `await index.importIndex(await readFile(path), products, options)` using `node:fs/promises`. Strict import and keyword search do not start a child. Do not let clients choose paths or share an index across authorization boundaries. The application owns file deletion.

## Browser cache

Opt in with `new SemanticSearch(source, { cacheKey })` or the matching Vue option. Use a distinct opaque key per user and dataset. On every visit call `index` with the current authorized rows. `cacheHit` means a complete IndexedDB restore; `indexStats.reused` also counts partial and in-memory reuse. Use HTTPS or localhost for Web Crypto.

The binary format stores vector data and unsalted SHA-256 fingerprints, not plaintext IDs or records. It is not encryption or authentication. Treat the snapshot like source data; publish only trusted files, never a private catalog on a public CDN. Remove access to records **and** the corresponding index when authorization changes. `clear()` affects memory only; use `await clearCache()` to delete the persisted entry. A failed storage transaction rejects the build. Offer a deliberate retry with a memory-only instance instead of concealing the failure.
