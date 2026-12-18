<script setup lang="ts">
import { VvButton, VvCombobox } from '@volverjs/ui-vue/components'
import { computed, ref } from 'vue'
import catalog from '@/assets/search-catalog.json'
import PjProgress from '@/components/PjProgress.vue'
import { useSemanticCombobox } from '~/vue'

const selected = ref<string>()
const {
    options,
    setItems,
    searchFunction,
    enableSemantic,
    disableSemantic,
    semanticEnabled,
    indexError,
    searchError,
    isIndexing,
    isSearching,
    isReady,
    progress,
} = useSemanticCombobox<typeof catalog.items[number]>({
    model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
    global: true,
    id: 'id',
    fields: ['title', 'description'],
    selected,
    topK: 5,
})
setItems(catalog.items)
const error = computed(() => indexError.value ?? searchError.value)
</script>

<template>
    <section class="flex flex-col gap-md mt-xl" aria-labelledby="combobox-heading">
        <h2 id="combobox-heading" class="font-semibold text-18">
            Product combobox
        </h2>
        <p class="text-word-2 text-14">
            Try “AX-204” in the sample catalog. Enable hybrid search and try “lampada per leggere”. The selected product stays visible when the results change.
        </p>
        <VvCombobox
            v-model="selected"
            name="catalog-product"
            label="Product"
            label-key="title"
            description-key="description"
            value-key="id"
            placeholder="Choose a product"
            searchable
            :debounce-search="250"
            :options
            :search-function
            :loading="isSearching"
        />
        <div class="flex items-center flex-wrap gap-sm">
            <VvButton v-if="isIndexing" label="Cancel indexing" modifiers="secondary" @click="disableSemantic" />
            <VvButton v-else-if="semanticEnabled" label="Use keywords only" modifiers="secondary" @click="disableSemantic" />
            <VvButton v-else label="Enable hybrid search" modifiers="secondary" @click="enableSemantic" />
            <output class="text-14">{{ semanticEnabled ? 'Hybrid' : 'Keyword' }} · {{ selected ? `Selected ID: ${selected}` : 'No selection' }}</output>
        </div>
        <p v-if="!isReady" class="text-14 text-word-2">
            Only hybrid search needs MiniLM (about 135 MB plus WebAssembly on first use). This example uses the sample products, not your uploaded file.
        </p>
        <PjProgress v-if="isIndexing && Object.keys(progress).length" :progress />
        <p v-if="error" role="alert" class="text-danger-readable text-14">
            {{ error.message }} Keyword search is still available.
        </p>
    </section>
</template>

<style scoped>
section {
    --vv-dropdown-option-element-title-white-space: normal;
    --vv-dropdown-option-element-description-white-space: normal;
}

@container (width < 36rem) {
    section {
        --vv-select-element-value-title-white-space: normal;
    }

    :deep(.vv-dropdown-option__hint),
    :deep(.vv-select__value-description) {
        display: none;
    }
}
</style>
