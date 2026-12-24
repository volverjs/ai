<script setup lang="ts">
import type { DocumentPage } from '~/documents'
import { VvAlert, VvButton, VvSelect } from '@volverjs/ui-vue/components'
import { computed, ref, shallowRef } from 'vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjPdfPreview from '@/components/PjPdfPreview.vue'
import PjReviewedText from '@/components/PjReviewedText.vue'
import { useReviewedText } from '@/composables/useReviewedText'
import { MAX_PDF_BYTES, pdfAsset } from '~/documents'
import { ocrAssets } from '~/index'
import { useDocumentReader } from '~/vue'

const { read, isLoading, error, cancel, reset } = useDocumentReader()
const file = shallowRef<File>()
const input = ref<HTMLInputElement>()
const current = shallowRef<DocumentPage>()
const invalid = ref('')
const mode = ref<'never' | 'auto' | 'always'>('never')
const language = ref<'it' | 'en'>('it')
const sourceLabels = { native: 'PDF text', ocr: 'OCR', none: 'No text found' }
const modes = [{ label: 'Text layer only', value: 'never' }, { label: 'OCR if no text', value: 'auto' }, { label: 'Always use OCR', value: 'always' }]
const languages = [{ label: 'Italian', value: 'it' }, { label: 'English', value: 'en' }]
const size = computed(() => (ocrAssets.core.bytes + ocrAssets[language.value].bytes) / 1e6)
const { draft, clipboard, exportUrl, approve, copy, invalidate } = useReviewedText(computed(() => !!current.value && !isLoading.value))
const drafts = new Map<number, string>()
const clear = () => {
    void reset()
    drafts.clear()
    current.value = undefined
    file.value = undefined
    draft.value = ''
    invalidate()
    invalid.value = ''
}
const select = () => {
    const selected = input.value?.files?.[0]
    if (!selected || !input.value) {
        return
    }
    input.value.value = ''
    if (!selected.size || selected.size > MAX_PDF_BYTES) {
        invalid.value = 'Choose a PDF up to 25 MiB.'
        return
    }
    clear()
    file.value = selected
}
const show = async (page: number) => {
    if (!file.value || isLoading.value) {
        return
    }
    invalid.value = ''
    const result = await read(file.value, { page, preview: true, language: language.value, ocr: mode.value })
    if (!result) {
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
    draft.value = drafts.get(page) ?? result.text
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
                <VvSelect v-model="mode" name="pdf-mode" label="Reading mode" :options="modes" :disabled="isLoading" class="mb-0" />
                <VvSelect v-if="mode !== 'never'" v-model="language" name="pdf-language" label="Printed language" :options="languages" :disabled="isLoading" class="mb-0" />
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
                <VvButton v-else :label="current ? 'Read again' : 'Read first page'" :disabled="!file" @click="show(current?.number ?? 1)" />
                <output class="text-14">
                    <template v-if="isLoading">Reading page…</template>
                    <template v-else-if="current">Page {{ current.number }} of {{ current.pageCount }} · {{ sourceLabels[current.source] }}</template>
                </output>
            </div>
            <VvAlert v-if="invalid || error" modifiers="danger" :title="invalid || error?.message" />
            <div v-if="current" class="grid md:grid-cols-2 gap-lg">
                <PjPdfPreview :page="current" :busy="isLoading" :error="error?.message" @navigate="show" @cancel="cancel" />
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
        </div>
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped>
.pdf-name {
    overflow-wrap: anywhere;
}

.pdf-review {
    --vv-textarea-element-wrapper-align-items: stretch;
}
</style>
