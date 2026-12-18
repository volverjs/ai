<script setup lang="ts">
import type { SearchRow } from '@/utils/searchData'
import { VvButton, VvCheckboxGroup, VvInputRange, VvInputText, VvProgress, VvSelect } from '@volverjs/ui-vue/components'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import catalog from '@/assets/search-catalog.json'
import sample from '@/assets/search-sample.json'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjProgress from '@/components/PjProgress.vue'
import PjSemanticComboboxExample from '@/components/PjSemanticComboboxExample.vue'
import { fieldValues, maxFileSize, parseSearchData } from '@/utils/searchData'
import { DEFAULT_SEMANTIC_WEIGHT } from '~/SemanticSearch'
import { useSemanticSearch } from '~/vue'

const model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const sampleRows = [...sample.items, ...catalog.items]
const examples = [...sample.queries, ...catalog.queries]
const {
    index,
    indexStats,
    importIndex,
    exportIndex,
    compare,
    clear,
    cancelIndex,
    cancelSearch,
    isReady,
    isIndexing,
    isSearching,
    progress,
    indexProgress,
    size,
    vectorBytes,
    indexError,
    searchError,
    comparison,
} = useSemanticSearch<SearchRow>({ model, global: true })
const fileInput = ref<HTMLInputElement>()
const updateInput = ref<HTMLInputElement>()
const indexInput = ref<HTMLInputElement>()
const fileName = ref('')
const fileError = ref('')
const reading = ref(false)
const rows = shallowRef<SearchRow[]>(sampleRows)
const columns = computed(() => [...new Set(rows.value.flatMap(row => Object.keys(row)))])
const id = ref('id')
const fields = ref(['title', 'description'])
const query = ref(examples[0])
const topK = ref(3)
const semanticPercent = ref(DEFAULT_SEMANTIC_WEIGHT * 100)
const searched = ref('')
const indexTime = ref(0)
const queryTime = ref(0)
const error = computed(() => fileError.value || indexError.value?.message || searchError.value?.message)
const busy = computed(() => reading.value || isIndexing.value)
const groups = computed(() => comparison.value
    ? [
            { name: 'Hybrid', metric: `${semanticPercent.value}% meaning · ${100 - semanticPercent.value}% words`, hits: comparison.value.hybrid },
            { name: 'Semantic', metric: 'Cosine similarity', hits: comparison.value.semantic },
            { name: 'Keyword', metric: 'Weighted term coverage', hits: comparison.value.keyword },
        ]
    : [])
let readId = 0
onScopeDispose(() => readId++)

const resetIndex = () => {
    clear()
    searched.value = ''
    indexTime.value = 0
}
watch([id, fields], resetIndex, { deep: true, flush: 'sync' })
watch([query, topK, semanticPercent], () => {
    cancelSearch()
    searched.value = ''
}, { flush: 'sync' })

const selectData = (data: SearchRow[], name = '') => {
    readId++
    reading.value = false
    fileError.value = ''
    resetIndex()
    rows.value = data
    fileName.value = name
    id.value = columns.value.find(field => field.toLowerCase() === 'id') ?? columns.value[0]
    fields.value = columns.value.filter(field => field !== id.value).slice(0, 2)
    query.value = name ? '' : examples[0]
}
const openSnapshot = async (file: File, current: number) => {
    if (!file.name.toLowerCase().endsWith('.vvai') || file.size > 2 * maxFileSize) {
        throw new TypeError('Choose a .vvai index up to 2 MiB.')
    }
    const bytes = await file.arrayBuffer()
    if (current !== readId) {
        return
    }
    const start = performance.now()
    const count = await importIndex(bytes, rows.value, { id: id.value, fields: fields.value })
    if (count && current === readId) {
        indexTime.value = performance.now() - start
    }
}
const openFile = async (event: Event) => {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file || busy.value) {
        return
    }
    const current = ++readId
    fileError.value = ''
    reading.value = true
    const config = { id: id.value, fields: fields.value }
    try {
        if (input === indexInput.value) {
            await openSnapshot(file, current)
            return
        }
        if (file.size > maxFileSize || !/\.(?:json|csv)$/i.test(file.name)) {
            throw new TypeError('Choose a JSON or CSV file up to 1 MiB.')
        }
        const source = await file.text()
        if (current !== readId) {
            return
        }
        const data = parseSearchData(source, file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'json')
        if (input === fileInput.value) {
            selectData(data, file.name)
            return
        }
        if (![config.id, ...config.fields].every(key => data.some(row => Object.hasOwn(row, key)))) {
            throw new TypeError('The updated data must contain the same ID and selected fields.')
        }
        const start = performance.now()
        if (await index(data, config)) {
            indexTime.value = performance.now() - start
            rows.value = data
            fileName.value = file.name
            searched.value = ''
        }
    }
    catch (cause) {
        if (current === readId) {
            fileError.value = cause instanceof SyntaxError ? 'Check the JSON syntax.' : String(cause)
        }
    }
    finally {
        if (current === readId) {
            reading.value = false
        }
    }
}
const downloadIndex = async () => {
    fileError.value = ''
    try {
        const bytes = await exportIndex()
        const link = document.createElement('a')
        link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
        link.download = 'search.vvai'
        try {
            link.click()
        }
        finally {
            setTimeout(() => URL.revokeObjectURL(link.href), 1000)
        }
    }
    catch (cause) {
        fileError.value = String(cause)
    }
}
const runSearch = async () => {
    const text = query.value?.trim()
    if (!size.value || !text || busy.value) {
        return
    }
    const start = performance.now()
    const hits = await compare(text, {
        topK: Number(topK.value),
        semanticWeight: semanticPercent.value / 100,
    })
    if (hits && comparison.value === hits) {
        queryTime.value = performance.now() - start
        searched.value = text
    }
}
const buildIndex = async () => {
    fileError.value = ''
    const start = performance.now()
    const count = await index(rows.value, { id: id.value, fields: fields.value })
    if (count) {
        indexTime.value = performance.now() - start
        await runSearch()
    }
}
const exampleQuery = (text: string) => {
    query.value = text
    return runSearch()
}
</script>

<template>
    <div class="w-full max-w-screen-lg mx-auto p-md search-demo">
        <PjHeader section="Examples" title="Semantic search" description="Compare meaning, exact words and a weighted blend on the same records." />
        <section class="search-demo__source flex flex-col gap-md" aria-labelledby="dataset-heading">
            <div class="flex flex-wrap gap-sm items-center justify-between">
                <div class="min-w-0">
                    <h2 id="dataset-heading" class="font-semibold text-18">
                        {{ fileName || 'Sample: support and products' }}
                    </h2>
                    <p class="text-word-2 text-14">
                        {{ rows.length }} records · {{ columns.length }} columns
                    </p>
                </div>
                <div class="flex items-center flex-wrap gap-sm">
                    <label class="none" for="search-file">Local JSON or CSV file</label>
                    <input id="search-file" ref="fileInput" class="none" type="file" name="dataset" accept=".json,.csv" @change="openFile">
                    <VvButton v-if="fileName" label="Use sample" modifiers="action-quiet" :disabled="busy" @click="selectData(sampleRows)" />
                    <VvButton label="Open JSON or CSV" icon="upload" modifiers="secondary" :disabled="busy" @click="fileInput?.click()" />
                </div>
            </div>
            <p class="text-14 text-word-2">
                Files stay in this tab. Choose a flat JSON array or a CSV with headers, up to 1 MiB and 1,000 records.
            </p>
            <div class="search-demo__fields">
                <VvSelect v-model="id" name="record-id" label="Unique ID" :options="columns" :disabled="busy" />
                <VvCheckboxGroup v-model="fields" name="fields" label="Search these fields" :options="columns" :disabled="busy" />
            </div>
            <p v-if="!isReady" class="text-14 leading-relaxed">
                Building, updating changed text or searching loads multilingual MiniLM (about 135 MB) and WebAssembly on first use. Importing an index does not load the model.
            </p>
            <div class="flex flex-wrap items-center gap-sm">
                <label class="none" for="index-file">Precompiled index for the current records</label>
                <input id="index-file" ref="indexInput" class="none" type="file" name="index" accept=".vvai" @change="openFile">
                <label class="none" for="updated-file">Updated JSON or CSV collection</label>
                <input id="updated-file" ref="updateInput" class="none" type="file" name="updated-dataset" accept=".json,.csv" @change="openFile">
                <VvButton v-if="isIndexing" label="Cancel indexing" modifiers="secondary" @click="cancelIndex" />
                <template v-else-if="size">
                    <VvButton label="Update data" icon="reload" modifiers="secondary" :disabled="busy" @click="updateInput?.click()" />
                    <VvButton label="Export index" icon="download" modifiers="secondary" :disabled="busy" @click="downloadIndex" />
                    <VvButton label="Clear index" icon="trash" modifiers="action-quiet" :disabled="busy" @click="resetIndex" />
                </template>
                <template v-else>
                    <VvButton label="Build index" :disabled="busy || !fields.length" @click="buildIndex" />
                    <VvButton label="Import index" icon="upload" modifiers="secondary" :disabled="busy || !fields.length" @click="indexInput?.click()" />
                </template>
            </div>
            <output v-if="isIndexing">{{ indexProgress.processed }} records ready</output>
            <template v-else-if="size">
                <output class="text-14">{{ size }} records in {{ indexTime.toFixed(0) }} ms · {{ indexStats.encoded }} encoded · {{ indexStats.reused }} reused · {{ (vectorBytes / 1024).toFixed(1) }} KiB of vectors</output>
                <p class="text-14 text-word-2">
                    Update with a complete JSON or CSV file. Missing IDs are removed. Exports contain vectors and fingerprints, not the original records. Treat these files as sensitive.
                </p>
            </template>
            <p v-else class="text-14 text-word-2">
                Import a trusted .vvai file for these records, ID and fields in the same field order.
            </p>
            <VvProgress v-if="isIndexing && isReady" label="Records indexed" :value="indexProgress.processed" :max="indexProgress.total" />
            <PjProgress v-if="Object.keys(progress).length" :progress />
        </section>
        <p v-if="error" class="text-danger-readable mt-md" role="alert">
            {{ error }}
        </p>
        <div class="search-demo__blend mt-lg">
            <VvInputRange
                v-model="semanticPercent" name="semantic-weight" label="Semantic weight in hybrid search"
                :min="0" :max="100" :step="5" unit="%"
            />
            <p class="text-word-2 text-14">
                {{ 100 - semanticPercent }}% keywords. Lower the semantic weight for exact names or codes. Search again to apply the change.
            </p>
        </div>
        <form class="search-demo__form" @submit.prevent="runSearch">
            <VvInputText v-model="query" class="mb-0" label="Search query" name="query" type="search" placeholder="Enter a question" />
            <VvSelect v-model="topK" class="mb-0" name="top-k" label="Results" :options="[1, 3, 5, 10].map(value => ({ value, label: `Top ${value}` }))" />
            <VvButton type="submit" label="Search" icon="search" :disabled="busy || !size || !query?.trim() || isSearching" />
        </form>
        <div v-if="!fileName" class="flex flex-wrap gap-sm mt-sm">
            <VvButton v-for="example in examples" :key="example" :label="example" modifiers="action-quiet" :disabled="busy" @click="exampleQuery(example)" />
        </div>
        <output v-if="isSearching" class="block mt-lg">Searching…</output>
        <section v-else-if="searched" class="mt-lg" aria-label="Search comparison">
            <output class="text-14 text-word-2">“{{ searched }}” · {{ queryTime.toFixed(1) }} ms for all three rankings</output>
            <div class="search-demo__comparison mt-md">
                <div v-for="group in groups" :key="group.name" class="min-w-0">
                    <h2 class="text-18 font-semibold">
                        {{ group.name }}
                    </h2>
                    <p class="text-14 text-word-2 mb-sm">
                        {{ group.metric }}
                    </p>
                    <ol>
                        <li v-for="hit in group.hits" :key="hit.id" class="border-t border-solid border-surface-3 py-md">
                            <div class="flex items-center justify-between gap-sm text-14 text-word-2">
                                <span class="truncate">{{ hit.id }}</span>
                                <span class="font-mono">{{ hit.score.toFixed(3) }}</span>
                            </div>
                            <p v-for="(line, i) in fieldValues(hit.item, fields)" :key="i" :class="i === 0 ? 'font-semibold mt-xs' : 'text-14 text-word-2 mt-xs'">
                                {{ line }}
                            </p>
                        </li>
                    </ol>
                    <p v-if="!group.hits.length" class="py-md text-word-2">
                        No matching words in these fields.
                    </p>
                </div>
            </div>
        </section>
        <PjSemanticComboboxExample />
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped lang="scss">
.search-demo {
    container-type: inline-size;
    overflow-wrap: anywhere;

    &__source {
        padding: var(--spacing-md);
        border: var(--border) solid var(--color-surface-3);
        border-radius: var(--rounded-md);
        background: var(--color-surface);
    }

    &__fields, &__form, &__comparison {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--spacing-md);
    }

    &__form {
        margin-top: var(--spacing-lg);
        align-items: end;

        > button {
            min-height: var(--input-min-height);
        }
    }

    @container (width >= 36rem) {
        &__fields { grid-template-columns: minmax(8rem, 25%) minmax(0, 1fr); }
        &__form { grid-template-columns: minmax(0, 1fr) 8rem auto; }
        &__blend { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-lg); align-items: center; }
    }

    @container (width >= 44rem) {
        &__comparison { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--spacing-lg); }
    }
}
</style>
