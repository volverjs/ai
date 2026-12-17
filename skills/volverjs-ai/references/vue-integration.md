# Vue integration

Import from `@volverjs/ai/vue`. Run composables synchronously inside a Vue setup or effect scope, in a client-only component. Do not initialize a worker during server rendering or create a composable on every keypress.

```typescript
import { useSemanticSearch } from '@volverjs/ai/vue'

type Article = { id: string, title: string }
const {
    index,
    search,
    results,
    isIndexing,
    isSearching,
    indexProgress,
    indexError,
    searchError,
    cancelIndex,
    cancelSearch,
    clear
} = useSemanticSearch<Article>({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    global: true
})

async function buildAfterConsent(rows: Article[]) {
    const count = await index(rows, { id: 'id', fields: ['title'] })
    if (count === undefined) {
        return
    }
    await search('refund', { mode: 'hybrid', topK: 5 })
}
```

- Bind returned refs directly. Destructure refs, not their current `.value`. Use `indexProgress` for processed records, `progress` for model downloads and `indexStats` for encoded/reused counts.
- `index`, `update` and `importIndex` share the latest index operation. Await deltas in order. `search` and `compare` share the latest query. `comparison` contains all three rankings; `results` shows the hybrid list after `compare`.
- Those operations resolve to `undefined` on failure or cancellation. Check `indexError` or `searchError`. Zero records is a valid result. Catch `exportIndex()` and `clearCache()` rejections separately. An explicit `init()` returns an object containing a `promise`.
- `useEmbedding({ model }).embed(texts)` resolves to the vector array, not the core event wrapper. Translation and image prediction helpers return reactive operations with `execute`, `cancel`, `result`, `error` and `isLoading`.
- `global: true` allows scopes with matching model/runtime settings to share a worker. Indexes and current results remain independent. Do not terminate a pooled worker manually. A shared worker being ready is not consent for another feature to start processing data.
- When the user changes account or tenant, reset results and selection, discard the old collection and delete any persisted snapshot as appropriate. Scope disposal alone does not delete IndexedDB.
