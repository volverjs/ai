# Semantic VvCombobox

Use this recipe for flat, authorized records with stable string or numeric IDs. For ordinary substring filtering without a model, prefer the built-in `VvCombobox` filter. Check the installed `@volverjs/ui-vue` component signature and load the `volverjs-ui-vue` and `volverjs-style` skills for UI changes.

```vue
<script setup lang="ts">
import { useSemanticCombobox } from '@volverjs/ai/vue'
import { VvButton, VvCombobox } from '@volverjs/ui-vue/components'
import { ref } from 'vue'

type Product = { id: string, title: string, sku: string }
const selected = ref<string>()
const {
    options,
    searchFunction,
    setItems,
    enableSemantic,
    disableSemantic,
    isIndexing,
    isSearching,
    semanticEnabled,
    indexError,
    searchError
} = useSemanticCombobox<Product>({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    id: 'id',
    fields: ['title', 'sku'],
    selected,
    topK: 10,
    minLength: 3
})
setItems([{ id: 'p1', title: 'Casco da bici', sku: 'VR-88' }])
</script>

<template>
    <VvCombobox
        v-model="selected"
        name="product"
        label="Product"
        label-key="title"
        value-key="id"
        searchable
        :options="options"
        :search-function="searchFunction"
        :debounce-search="250"
        :loading="isSearching"
    />
    <VvButton v-if="semanticEnabled || isIndexing" label="Use keywords only" @click="disableSemantic" />
    <VvButton v-else label="Enable hybrid search (135 MB plus runtime)" @click="enableSemantic" />
    <p v-if="indexError || searchError" role="alert">
        Semantic search unavailable. Try a product code.
    </p>
</template>
```

1. Pass the same ref to `selected` and `v-model`. Use an array of IDs with `multiple`. The adapter preserves selected labels outside the current page; `options` can therefore exceed `topK`. Clear removed or unauthorized IDs in the parent model.
2. Call `setItems` for local keywords with no embedding requests. For a trusted snapshot call `await importIndex(bytes, products)` on the adapter instead. It uses the configured fields and does not opt into query inference. A failed operation leaves the previous catalog active, so `clear()` first on an access change.
3. In `semantic` or `hybrid` mode, call `enableSemantic()` from an explicit action. With raw rows this builds vectors; with an import it enables model queries on demand. Calling `index(products)` directly also builds and enables semantic queries in these modes. Use it for incremental full replacements after consent. In `keyword` mode `enableSemantic()` does nothing and `index(products)` can build vectors but never enables semantic queries. Prefer `setItems` to avoid that work. `disableSemantic()` cancels the current operation and reverts to keywords without evicting the model.
4. An empty query shows the first page. Short queries use whole terms, not prefixes. `minLength` gates inference. The default mode is hybrid. An inference error leaves `searchError` available and reverts to keywords until another explicit opt-in.
5. Bind `searchFunction` directly. Do not also run `search` in an `update:search` listener or debounce twice. The component already debounces its query. It must not re-filter a semantic result using literal text.

Set `queryNormalization` on the adapter, not on `VvCombobox`. The default `auto` shares the last search across keyboard case variants of ordinary words. Use `preserve` for case-sensitive names. Test a code with punctuation, a cross-language paraphrase with and without automatic capitalization, a selected product outside the top results, a cleared input and a failed model load. Check the network on mount and after a strict import. Do not use grouped, addable or native select modes with this flat-record example.
