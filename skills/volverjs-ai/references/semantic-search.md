# Search and updates

Use `SemanticSearch` with an [encoder](embeddings.md) owned by the caller. For an existing catalog, prefer a [precompiled file](precompiled-indexes.md) to embedding every record on each device. If a form needs only word matching before consent, use [the combobox adapter](ui-vue-integration.md), not a full vector build.

```typescript
import { Embedding, SemanticSearch } from '@volverjs/ai'

type Product = { id: string, title: string, sku: string, price: number }
const encoder = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
const index = new SemanticSearch<Product>(encoder)
const fields = { id: 'id', fields: ['title', 'sku'] } as const
const products: Product[] = [{ id: '1', title: 'Casco', sku: 'VR-88', price: 39 }]
await index.index(products, fields)
const hits = await index.search('bike helmet VR-88', {
    mode: 'hybrid',
    topK: 5,
    semanticWeight: 0.65
})
```

Use a stable unique nonblank string or finite number ID. `0` and `'0'` are distinct. Select own string and finite numeric fields. Preprocess arrays, nested values, booleans or dates explicitly. Missing and null fields are skipped; every record needs searchable text. Include the ID in `fields` only if it should be searched. Treat records as immutable; hits contain the original object.

- Default `semantic`: exact cosine ranking using a query embedding.
- `keyword`: case-insensitive whole terms with Latin accent folding and higher weight for rare terms. Compound codes such as `VR-88` stay intact. Only matching rows are returned. This is not a substring or typo-tolerant search.
- `hybrid`: weighted cosine and lexical coverage across the entire collection before `topK`. `semanticWeight` ranges from 0 to 1, default 0.65. Use `compare` for three rankings with one query embedding.

`queryNormalization` defaults to `auto`: normalize Unicode and spacing and lowercase ordinary words, keeping codes such as `AX-204` and internal capitals such as `iPhone`. Choose `preserve` for proper names or case-sensitive encoders, or `lowercase` to fold all tokens. This affects query input, not stored records or index compatibility. Keyword matching folds case and Latin accents independently of the encoder. Keep vowel signs in other scripts intact.

`topK` defaults to 5. `minScore` filters final scores between -1 and 1. Scores are not probabilities. Check labeled examples, including exact codes, similar products, paraphrases and queries that should not match. Avoid reporting a single blend as universally best.

For a complete replacement use `await index.index(nextProducts, fields)`. Missing IDs disappear. For a delta use `await index.update({ upsert: changedProducts, remove: removedIds })`. Upsert whole objects, not partial fields. Do not remove and upsert the same ID in one call. Await each delta: a newer build supersedes a pending one. Inspect `index.indexStats.encoded` and `.reused`; pass `rebuild: true` to bypass reuse.

Check cancellation and partial failures. Failed builds leave the old in-memory index searchable. Clear on sign-out, then terminate the encoder if this is its last owner. `vectorBytes` counts only float vectors.
