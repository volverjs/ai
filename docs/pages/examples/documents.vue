<script setup lang="ts">
import type { DocumentField, DocumentPage, DocumentPassage } from '~/documents'
import { VvAlert, VvButton, VvInputText, VvSelect } from '@volverjs/ui-vue/components'
import { computed, ref, shallowRef, watch } from 'vue'
import PjDocumentFields from '@/components/PjDocumentFields.vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjPdfPreview from '@/components/PjPdfPreview.vue'
import PjReviewedText from '@/components/PjReviewedText.vue'
import { usePdfSearch } from '@/composables/usePdfSearch'
import { useReviewedText } from '@/composables/useReviewedText'
import { DocumentError, MAX_PDF_BYTES, pdfAsset } from '~/documents'
import { ocrAssets } from '~/index'
import { useDocumentReader } from '~/vue'

const { read, isLoading, error, cancel, reset } = useDocumentReader()
const file = shallowRef<File>()
const input = ref<HTMLInputElement>()
const current = shallowRef<DocumentPage>()
const documentId = ref('')
const inspected = shallowRef<DocumentField>()
const preview = ref<InstanceType<typeof PjPdfPreview>>()
const message = ref('')
const mode = ref<'never' | 'auto' | 'always'>('never')
const language = ref<'it' | 'en'>('it')
const sourceLabels = { native: 'PDF text', ocr: 'OCR', none: 'No text found' }
const modes = [{ label: 'Text layer only', value: 'never' }, { label: 'OCR if no text', value: 'auto' }, { label: 'Always use OCR', value: 'always' }]
const languages = [{ label: 'Italian', value: 'it' }, { label: 'English', value: 'en' }]
const size = computed(() => (ocrAssets.core.bytes + ocrAssets[language.value].bytes) / 1e6)
const settings = computed(() => ({ language: language.value, ocr: mode.value }))
const rankings = [{ label: 'Keywords', value: 'keyword' }, { label: 'Hybrid', value: 'hybrid' }, { label: 'Semantic', value: 'semantic' }]
const { query, ranking, status, selected, locate, search, cancelSearch, emptyMessage, searching, hits, searchError } = usePdfSearch(file, settings)
const busy = computed(() => isLoading.value || searching.value)
const lastSettings = shallowRef<typeof settings.value>()
const inspect = (field?: DocumentField) => {
    if (field && field === inspected.value) {
        preview.value?.revealSelection()
        return
    }
    if (field) {
        selected.value = undefined
    }
    inspected.value = field
}
watch([settings, query, ranking, file], () => {
    message.value = ''
    inspected.value = undefined
})
const submit = async () => {
    if (!busy.value) {
        message.value = ''
        await search()
        message.value = searchError.value ?? ''
    }
}
const { draft, clipboard, exportUrl, approve, copy, invalidate } = useReviewedText(computed(() => !!current.value && !isLoading.value))
const drafts = new Map<number, string>()
const clear = () => {
    void reset()
    drafts.clear()
    current.value = undefined
    file.value = undefined
    draft.value = ''
    invalidate()
    message.value = ''
}
const select = () => {
    const selected = input.value?.files?.[0]
    if (!selected || !input.value) {
        return
    }
    input.value.value = ''
    if (!selected.size || selected.size > MAX_PDF_BYTES) {
        message.value = 'Choose a PDF up to 25 MiB.'
        return
    }
    clear()
    documentId.value = crypto.getRandomValues(new Uint32Array(4)).join('-')
    file.value = selected
}
const show = async (page: number, hit?: DocumentPassage) => {
    if (!file.value || busy.value) {
        return
    }
    message.value = ''
    selected.value = undefined
    inspected.value = undefined
    if (hit && current.value?.number === page && lastSettings.value === settings.value && locate(hit, current.value)) {
        return
    }
    const result = await read(file.value, { page, preview: true, ...settings.value })
    if (!result) {
        if (error.value) {
            message.value = error.value instanceof DocumentError ? error.value.message : 'Could not read this PDF page.'
        }
        return
    }
    const previous = current.value
    if (previous && draft.value !== previous.text) {
        drafts.set(previous.number, draft.value)
    }
    else if (previous) {
        drafts.delete(previous.number)
    }
    invalidate()
    current.value = result
    lastSettings.value = settings.value
    draft.value = drafts.get(page) ?? result.text
    if (hit && !locate(hit, result)) {
        message.value = 'This reading does not match the selected passage. Clear and reopen the document.'
    }
}
</script>

<template>
    <div class="w-full max-w-screen-md mx-auto p-16">
        <PjHeader section="Examples" title="Read a PDF" description="Compare the extracted text with the original page. Your PDF stays on this device." />
        <div class="flex flex-col gap-md">
            <div class="flex flex-wrap gap-sm items-center">
                <label for="pdf-file" hidden>Local PDF file</label>
                <input id="pdf-file" ref="input" type="file" name="pdf" accept="application/pdf,.pdf" hidden @change="select">
                <VvButton v-if="!file" label="Choose PDF" icon="upload" modifiers="secondary" @click="input?.click()" />
                <template v-else>
                    <strong class="pdf-name">{{ file.name }}</strong>
                    <VvButton label="Clear document and drafts" modifiers="action-quiet" icon="close" @click="clear" />
                </template>
            </div>
            <div class="grid md:grid-cols-2 gap-md">
                <VvSelect v-model="mode" name="pdf-mode" label="Reading mode" :options="modes" :disabled="busy" class="mb-0" />
                <VvSelect v-if="mode !== 'never'" v-model="language" name="pdf-language" label="Printed language" :options="languages" :disabled="busy" class="mb-0" />
            </div>
            <p class="text-word-2 text-14">
                Reading loads PDFium ({{ (pdfAsset.bytes / 1e6).toFixed(1) }} MB) from jsDelivr unless cached.
                <template v-if="mode !== 'never'">
                    OCR may download another {{ size.toFixed(1) }} MB.
                </template>
                Maximum 25 MiB and 100 pages. Settings apply to the next read.
            </p>
            <div class="flex flex-wrap items-center gap-sm">
                <VvButton v-if="isLoading" label="Cancel reading" modifiers="secondary" @click="cancel" />
                <VvButton v-else :label="current ? 'Read again' : 'Read first page'" :disabled="!file || searching" @click="show(current?.number ?? 1)" />
                <output class="text-14">
                    <template v-if="isLoading">Reading page…</template>
                    <template v-else-if="current">Page {{ current.number }} of {{ current.pageCount }} · {{ sourceLabels[current.source] }}</template>
                </output>
            </div>
            <form v-if="file" class="pdf-search flex flex-col gap-sm" autocomplete="off" @submit.prevent="submit">
                <div class="pdf-search-fields grid gap-sm items-end">
                    <VvInputText v-model="query" class="pdf-query mb-0" name="pdf-query" type="search" label="Search all pages" :maxlength="384" :disabled="busy" />
                    <VvSelect v-model="ranking" class="mb-0" name="pdf-ranking" label="Match by" :options="rankings" :disabled="busy" />
                    <VvButton v-if="searching" type="button" label="Cancel search" modifiers="secondary" @click="cancelSearch" />
                    <VvButton v-else type="submit" label="Search" icon="search" :disabled="busy || !query?.trim()" />
                </div>
                <p class="text-word-2 text-14">
                    Searches the original reading, not your drafts. The first search reads every page.
                    <template v-if="ranking !== 'keyword'">
                        This mode loads multilingual MiniLM (about 135 MB) and WebAssembly on first use.
                    </template>
                </p>
                <output class="text-14">
                    <template v-if="searching">{{ status }}</template>
                    <template v-else-if="hits?.length">Showing the top {{ hits.length }} {{ hits.length === 1 ? 'passage' : 'passages' }}. Select one to inspect the page.</template>
                    <template v-else-if="hits">{{ emptyMessage() }}</template>
                </output>
                <ol v-if="hits?.length" class="pdf-hits flex flex-col gap-sm overflow-auto" aria-label="Matching passages">
                    <li v-for="{ item } in hits" :key="item.id" class="flex flex-col items-start gap-xs">
                        <VvButton type="button" :label="`Page ${item.page} · ${sourceLabels[item.source]} · ${item.start + 1} to ${item.end}`" :pressed="selected?.id === item.id" :disabled="busy" modifiers="action-quiet" @click="show(item.page, item)" />
                        <p class="text-14" dir="auto">
                            {{ item.text }}
                        </p>
                    </li>
                </ol>
            </form>
            <VvAlert v-if="message" modifiers="danger" :title="message" />
            <div v-if="current" class="grid md:grid-cols-2 gap-lg">
                <PjPdfPreview ref="preview" :page="current" :busy :passage="inspected ?? selected" :query="inspected ? undefined : query" :error="message" @navigate="show" @cancel="searching ? cancelSearch() : cancel()" />
                <div class="pdf-review flex flex-col gap-md min-w-0">
                    <p v-if="!current.text">
                        If this page contains printed text, choose Always use OCR and read again.
                    </p>
                    <p v-else-if="current.source === 'native'" class="text-word-2 text-14">
                        A page number alone can prevent automatic OCR. If text is missing, choose Always use OCR and read again.
                    </p>
                    <template v-if="draft !== current.text">
                        <p class="text-word-2 text-14">
                            Your draft differs from this reading. Boxes refer to the original extraction.
                        </p>
                        <VvButton label="Replace draft with this reading" modifiers="secondary" :disabled="isLoading" @click="draft = current.text" />
                    </template>
                    <PjReviewedText v-model="draft" name="pdf-draft" label="Review this page" approve-label="Approve page" :download="`page-${current.number}.txt`" :export-url :clipboard :disabled="isLoading" @approve="approve" @copy="copy" />
                </div>
            </div>
            <PjDocumentFields v-if="current?.text && lastSettings === settings" :page="current" :document-id :busy :active="inspected" @inspect="inspect" />
        </div>
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped>
.pdf-name,
.pdf-hits {
    overflow-wrap: anywhere;
}

.pdf-search {
    container-type: inline-size;
}

.pdf-search-fields {
    grid-template-columns: minmax(0, 1fr);
}

.pdf-search-fields > button {
    min-height: 44px;
}

@container (20rem <= width < 36rem) {
    .pdf-search-fields {
        grid-template-columns: minmax(9rem, 1fr) auto;
    }

    .pdf-query {
        grid-column: 1 / -1;
    }
}

@container (width >= 36rem) {
    .pdf-search-fields {
        grid-template-columns: minmax(0, 1fr) 10rem auto;
    }
}

.pdf-hits {
    max-height: 16rem;
}

.pdf-hits :deep(button) {
    min-height: 44px;
}

.pdf-review {
    --vv-textarea-element-wrapper-align-items: stretch;
}
</style>
