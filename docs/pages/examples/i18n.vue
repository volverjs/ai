<script setup lang="ts">
import type { LocaleFormat, LocaleInput, LocaleReview, LocaleRow } from '@/utils/i18nCatalog'
import { VvButton, VvInputText, VvSelect, VvTextarea } from '@volverjs/ui-vue/components'
import { computed, onScopeDispose, reactive, ref, shallowRef, watch } from 'vue'
import exampleTarget from '@/assets/i18n/it.json?raw'
import exampleSource from '@/assets/yaml/example.yaml?raw'
import PjFooter from '@/components/PjFooter.vue'
import PjGlossary from '@/components/PjGlossary.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjProgress from '@/components/PjProgress.vue'
import LocaleEditor from '@/components/PjTranslatorYamlExample.vue'
import { useI18nSuggestions } from '@/composables/useI18nSuggestions'
import { approveMessage, changed, compareLocales, editable, editMessage, exportLocale, maxLocaleBytes, reviewed } from '@/utils/i18nCatalog'
import { canSuggest } from '@/utils/i18nMessages'

const source = shallowRef<LocaleInput>({ code: 'en', text: '', format: 'yaml' })
const target = shallowRef<LocaleInput>({ code: 'it', text: '', format: 'json' })
const review = shallowRef<LocaleReview>()
const reading = ref(false)
const error = ref('')
const exportError = ref('')
const filter = ref('all')
const search = ref('')
const page = ref(0)
const pageSize = 10
const format = ref<LocaleFormat>('json')
const scope = ref<'changes' | 'merged'>('changes')
const preview = ref('')
const copied = ref(false)
const { prepare, reset, suggest, cancel, eligible, busy, canTranslate, engine, native, model, message, progress, glossary } = useI18nSuggestions()
let readId = 0
const exportHeading = ref<HTMLElement>()
const rows = computed(() => review.value?.rows ?? [])
const approved = computed(() => rows.value.filter(reviewed))
const drafts = computed(() => rows.value.filter(row => changed(row) && !reviewed(row)))
const missing = computed(() => rows.value.filter(row => row.status === 'missing' && eligible(row)))
const engines = computed(() => [
    ...(model.value ? [{ label: 'OPUS (local worker)', value: 'opus' }] : []),
    ...(['ready', 'download'].includes(native.value) ? [{ label: 'Browser translator', value: 'native' }] : []),
])
const labels = {
    missing: 'Missing',
    existing: 'Translated',
    identical: 'Same as source',
    mismatch: 'Syntax mismatch',
    extra: 'Target only',
    conflict: 'Type conflict',
    invalid: 'Invalid source',
}
const filters = computed(() => [
    { label: `All messages (${rows.value.length})`, value: 'all' },
    { label: `Drafts (${drafts.value.length})`, value: 'draft' },
    { label: `Approved (${approved.value.length})`, value: 'approved' },
    ...Object.entries(labels).map(([value, name]) => ({
        value,
        label: `${name} (${rows.value.filter(row => row.status === value).length})`,
    })),
])
const filteredRows = computed(() => {
    if (filter.value === 'draft') {
        return drafts.value
    }
    return filter.value === 'approved' ? approved.value : rows.value
})
const matches = computed(() => {
    const query = search.value?.trim().toLowerCase()
    return filteredRows.value.filter(row => (!Object.hasOwn(labels, filter.value) || row.status === filter.value)
        && (!query || [row.label, row.source, row.original].some(text => text?.toLowerCase().includes(query))))
})
const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize)))
const visible = computed(() => matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize))
watch([filter, search], () => page.value = 0)
watch(pages, count => page.value = Math.min(page.value, count - 1))
watch([approved, format, scope], () => {
    preview.value = ''
    copied.value = false
    exportError.value = ''
}, { flush: 'sync' })

const invalidate = () => {
    reset()
    review.value = undefined
    error.value = ''
    filter.value = 'all'
    search.value = ''
    page.value = 0
}
watch([source, target], invalidate, { flush: 'sync' })
onScopeDispose(() => readId++)

const compare = () => {
    try {
        const from = new Intl.Locale(source.value.code.trim()).baseName
        const to = new Intl.Locale(target.value.code.trim()).baseName
        if (from === to) {
            throw new RangeError('Choose different source and target language tags.')
        }
        const data = compareLocales(source.value, target.value)
        error.value = ''
        format.value = target.value.format
        review.value = { target: data.target, rows: reactive(data.rows) }
        void prepare({ from, to })
    }
    catch (cause) {
        error.value = cause instanceof Error ? cause.message : 'Check both language tags and files.'
    }
}
const start = (example: boolean) => {
    source.value = { code: 'en', text: example ? exampleSource : '', format: 'yaml' }
    target.value = { code: 'it', text: example ? exampleTarget : '', format: 'json' }
    if (example) {
        compare()
    }
}
start(true)

const open = async (side: 'source' | 'target', file: File) => {
    const current = ++readId
    reading.value = true
    try {
        const extension = file.name.split('.').at(-1)?.toLowerCase()
        if (!extension || !['json', 'yml', 'yaml'].includes(extension) || file.size > maxLocaleBytes || !file.size) {
            throw new TypeError('Open a non-empty .json, .yml or .yaml file up to 256 KiB.')
        }
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        if (current !== readId) {
            return
        }
        if (source.value.text === exampleSource && target.value.text === exampleTarget) {
            const other = side === 'source' ? target : source
            other.value = { ...other.value, text: '' }
        }
        const input = side === 'source' ? source : target
        input.value = { ...input.value, text, format: extension === 'json' ? 'json' : 'yaml' }
    }
    catch (cause) {
        if (current === readId) {
            error.value = cause instanceof Error ? cause.message : 'Cannot read this file.'
        }
    }
    finally {
        if (current === readId) {
            reading.value = false
        }
    }
}

const approve = (row: LocaleRow) => {
    if (reviewed(row)) {
        row.approved = undefined
    }
    else {
        approveMessage(row)
    }
}
const exportReviewed = (download: boolean) => {
    if (!review.value || !approved.value.length || busy.value) {
        return
    }
    try {
        preview.value = exportLocale(review.value, format.value, scope.value)
        exportError.value = ''
        if (!download) {
            return
        }
        const type = format.value === 'json' ? 'application/json' : 'application/yaml'
        const url = URL.createObjectURL(new Blob([preview.value], { type: `${type};charset=utf-8` }))
        const link = document.createElement('a')
        link.href = url
        link.download = `${new Intl.Locale(target.value.code.trim()).baseName}${scope.value === 'changes' ? '.changes' : ''}.${format.value}`
        try {
            link.click()
        }
        finally {
            setTimeout(() => URL.revokeObjectURL(url), 1000)
        }
    }
    catch (cause) {
        exportError.value = cause instanceof Error ? cause.message : 'Cannot export this file.'
    }
}
let copyId = 0
watch(preview, () => copyId++, { flush: 'sync' })
const copy = async () => {
    const current = ++copyId
    const text = preview.value
    let clipboardError = ''
    try {
        await navigator.clipboard.writeText(text)
    }
    catch {
        clipboardError = 'Clipboard unavailable. Select the preview text or download the file.'
    }
    if (current === copyId && text === preview.value) {
        copied.value = !clipboardError
        exportError.value = clipboardError
    }
}
</script>

<template>
    <div class="locale-playground w-full max-w-screen-xl mx-auto p-md">
        <PjHeader section="Examples" title="i18n playground" description="Compare Vue I18n files and review translations before export." />
        <div class="flex flex-col gap-md">
            <div class="flex flex-wrap gap-sm items-center justify-between">
                <p class="text-14 text-word-2">
                    Files stay in this tab. Paste or open UTF-8 YAML or JSON, up to 256 KiB per file.
                </p>
                <div class="flex gap-sm flex-wrap">
                    <VvButton modifiers="action-quiet" label="Use example" :disabled="reading || busy" @click="start(true)" />
                    <VvButton modifiers="action-quiet" label="Clear both" :disabled="reading || busy" @click="start(false)" />
                </div>
            </div>
            <div class="locale-playground__pair">
                <LocaleEditor v-model="source" side="Source" :disabled="reading || busy" @open="open('source', $event)" />
                <LocaleEditor v-model="target" side="Target" :disabled="reading || busy" @open="open('target', $event)" />
            </div>
            <div class="flex flex-wrap items-center gap-md">
                <VvButton label="Compare files" :disabled="reading || busy || !!review || !source.text.trim()" @click="compare" />
                <output v-if="reading">Reading file…</output>
                <p v-else class="text-14 text-word-2">
                    Editing either input resets drafts and approvals. Use a single locale per file.
                </p>
            </div>
            <p v-if="error" role="alert" class="text-danger-readable">
                {{ error }}
            </p>
            <template v-if="review">
                <section class="locale-playground__section flex flex-col gap-sm" aria-labelledby="review-heading">
                    <div class="flex flex-wrap items-center justify-between gap-sm">
                        <h2 id="review-heading" class="text-18 font-semibold">
                            Review messages
                        </h2>
                        <div class="flex flex-wrap items-center gap-sm">
                            <output class="text-14">{{ rows.length }} {{ rows.length === 1 ? 'message' : 'messages' }} · {{ drafts.length }} {{ drafts.length === 1 ? 'draft' : 'drafts' }} · {{ approved.length }} approved</output>
                            <VvButton v-if="approved.length" modifiers="action" label="Go to export" @click="exportHeading?.focus()" />
                        </div>
                    </div>
                    <div class="locale-playground__tools">
                        <VvInputText v-model="search" name="find-key" label="Find a key or message" type="search" class="mb-0 min-w-0" :spellcheck="false" />
                        <VvSelect v-model="filter" name="status" label="Compare status" :options="filters" class="mb-0 min-w-0" />
                        <VvSelect v-if="engines.length" v-model="engine" name="engine" label="Suggestion engine" :options="engines" class="mb-0 min-w-0" :disabled="busy" />
                    </div>
                    <PjGlossary v-if="engines.length" :settings="glossary" :from="source.code.trim()" :to="target.code.trim()" :disabled="busy" />
                    <div v-if="canTranslate" class="flex flex-wrap items-center gap-md">
                        <p class="locale-playground__notice text-14 text-word-2">
                            <template v-if="engine === 'opus'">
                                {{ model }} downloads about 129 MB plus WebAssembly on the first suggestion.
                            </template>
                            <template v-else>
                                Native translation. {{ native === 'download' ? 'Your browser may download a language pack.' : 'The language pack is ready.' }}
                            </template>
                            Suggestions never approve changes.
                        </p>
                        <VvButton v-if="busy" label="Stop suggestions" modifiers="secondary" @click="cancel" />
                        <VvButton v-else :label="`Suggest all missing (${missing.length})`" :disabled="!missing.length || !!glossary.error.value" @click="suggest(missing)" />
                    </div>
                    <output v-else>{{ native === 'checking' ? 'Checking browser support…' : 'No local translation engine for this pair. You can still edit and export manually.' }}</output>
                    <PjProgress v-if="busy" :progress />
                    <output v-if="message" class="text-14">{{ message }}</output>
                    <p v-if="!matches.length" class="py-sm">
                        No matching messages.
                    </p>
                    <article v-for="(row, index) in visible" :key="row.label" class="locale-playground__section flex flex-col gap-sm">
                        <div class="flex flex-wrap gap-sm items-center justify-between">
                            <h3 class="font-mono text-14 font-semibold">
                                {{ row.label }}
                            </h3>
                            <span class="text-14 text-word-2">
                                {{ labels[row.status] }}
                                <strong v-if="reviewed(row)" class="text-success-readable"> · Approved</strong>
                                <strong v-else-if="changed(row)" class="text-brand-readable"> · Draft</strong>
                            </span>
                        </div>
                        <div v-if="editable(row)" class="locale-playground__pair">
                            <div class="min-w-0">
                                <div class="text-14 text-word-2">
                                    Source · {{ source.code }}
                                </div>
                                <p class="locale-playground__message">
                                    {{ row.source }}
                                </p>
                                <p v-if="changed(row) && row.original" class="locale-playground__message text-14 text-word-2">
                                    Previous: {{ row.original }}
                                </p>
                            </div>
                            <div class="min-w-0 flex flex-col gap-sm">
                                <VvTextarea
                                    :name="`message-${index}`" :label="`Target · ${target.code}`" :aria-label="`Translation for ${row.label}`" class="mb-0" rows="2"
                                    :model-value="row.draft" :disabled="busy" :spellcheck="false" :invalid="!!row.issue && !!row.draft" :invalid-label="row.issue"
                                    @update:model-value="editMessage(row, $event ?? '')"
                                />
                                <p v-if="row.suggestionError" class="text-14 text-danger-readable">
                                    Suggestion skipped: {{ row.suggestionError }}
                                </p>
                                <div class="flex flex-wrap items-center gap-sm">
                                    <VvButton v-if="canTranslate && eligible(row)" label="Suggest" modifiers="action" :disabled="busy || !!glossary.error.value" @click="suggest([row])" />
                                    <VvButton v-if="changed(row)" label="Revert" modifiers="action-quiet" :disabled="busy" @click="editMessage(row, row.original ?? '')" />
                                    <VvButton v-if="changed(row)" :label="reviewed(row) ? 'Undo approval' : 'Approve'" :modifiers="reviewed(row) ? 'secondary' : 'primary'" :disabled="busy || !!row.issue" @click="approve(row)" />
                                    <span v-if="!canSuggest(row.source)" class="text-14 text-word-2">Manual review only</span>
                                </div>
                            </div>
                        </div>
                        <template v-else>
                            <p class="locale-playground__message">
                                {{ row.source || row.original }}
                            </p>
                            <p v-if="row.status === 'conflict'" class="text-14 text-danger-readable">
                                Fix the incompatible structure in the input files.
                            </p>
                            <p v-if="row.status === 'invalid'" class="text-14 text-danger-readable">
                                Check the source message syntax and length.
                            </p>
                        </template>
                    </article>
                    <div v-if="pages > 1" class="flex flex-wrap items-center justify-between gap-sm">
                        <VvButton label="Previous" modifiers="secondary" :disabled="page === 0" @click="page--" />
                        <span>Page {{ page + 1 }} of {{ pages }}</span>
                        <VvButton label="Next" modifiers="secondary" :disabled="page + 1 === pages" @click="page++" />
                    </div>
                </section>
                <section class="locale-playground__section flex flex-col gap-md" aria-labelledby="export-heading">
                    <h2 id="export-heading" ref="exportHeading" class="text-18 font-semibold" tabindex="-1">
                        Export approved changes ({{ approved.length }})
                    </h2>
                    <div class="locale-playground__pair">
                        <VvSelect v-model="scope" name="scope" class="mb-0" label="Include" :options="[{ value: 'changes', label: 'Approved changes only' }, { value: 'merged', label: 'Updated target locale' }]" />
                        <VvSelect v-model="format" name="output-format" class="mb-0" label="File format" :options="[{ value: 'json', label: 'JSON' }, { value: 'yaml', label: 'YAML' }]" />
                    </div>
                    <p class="text-14 text-word-2">
                        {{ scope === 'merged' ? 'Keep the original target, including target-only keys, and apply approved edits.' : 'Include only approved keys, preserving the nested structure.' }} Unapproved drafts are excluded.
                    </p>
                    <div class="flex flex-wrap items-center gap-sm">
                        <VvButton label="Preview" modifiers="secondary" :disabled="busy || !approved.length" @click="exportReviewed(false)" />
                        <VvButton label="Download" icon="download" :disabled="busy || !approved.length" @click="exportReviewed(true)" />
                        <VvButton v-if="preview" :label="copied ? 'Copied' : 'Copy'" icon="copy" modifiers="action" @click="copy" />
                    </div>
                    <p v-if="exportError" role="alert" class="text-danger-readable">
                        {{ exportError }}
                    </p>
                    <textarea
                        v-if="preview"
                        name="export-preview"
                        aria-label="Export preview"
                        class="locale-playground__preview w-full bg-surface p-md text-14 font-mono"
                        rows="10"
                        readonly
                        :value="preview"
                    />
                </section>
            </template>
        </div>
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped lang="scss">
.locale-playground {
    --vv-button-element-label-white-space: normal;
    --vv-textarea-element-hint-white-space: normal;

    container-type: inline-size;
    overflow-wrap: anywhere;

    &__section {
        border-top: var(--border) solid var(--color-surface-3);
        padding-block: var(--spacing-md);
    }

    &__pair, &__tools {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--spacing-md);
    }

    &__notice {
        flex: 1 1 18rem;
    }

    &__message {
        white-space: pre-wrap;
        margin-top: var(--spacing-sm);
    }

    &__preview {
        max-height: 24rem;
        overflow: auto;
    }

    @container (width >= 40rem) {
        &__pair { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        &__tools { grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); }
    }
}
</style>
