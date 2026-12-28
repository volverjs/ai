<script setup lang="ts">
import type { DocumentField, DocumentPage } from '~/documents'
import { VvAlert, VvButton, VvSelect } from '@volverjs/ui-vue/components'
import { nextTick, ref, toRef, watch } from 'vue'
import { usePdfFields } from '@/composables/usePdfFields'

const props = defineProps<{ page: DocumentPage, documentId: string, busy: boolean, active?: DocumentField }>()
const emit = defineEmits<{ inspect: [field?: DocumentField] }>()
const { fields, dateOrder, decimal, approved, url, error, extract, decide, reset } = usePdfFields(toRef(props, 'page'), toRef(props, 'documentId'))
const dates = [{ label: 'Flag ambiguous dates', value: 'auto' }, { label: 'Day first', value: 'DMY' }, { label: 'Month first', value: 'MDY' }]
const decimals = [{ label: 'Flag ambiguous amounts', value: 'auto' }, { label: 'Comma', value: ',' }, { label: 'Point', value: '.' }]
const labels = { date: 'Date', amount: 'Amount', email: 'Email', phone: 'Phone', identifier: 'Identifier' }
const checks = { calendar: 'calendar', currency: 'currency format', syntax: 'format only', isbn13: 'ISBN-13 checksum', overlap: 'overlapping fields' }
const extractButton = ref<InstanceType<typeof VvButton>>()
const results = ref<HTMLElement>()
const list = ref<HTMLOListElement>()
const focusRow = (index: number) => {
    const row = list.value?.children.item(index)
    if (row instanceof HTMLElement) {
        row.focus({ preventScroll: true })
        row.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
}
const showFields = async () => {
    extract()
    await nextTick()
    results.value?.scrollIntoView({ block: 'start', inline: 'nearest' })
    if (fields.value?.length) {
        focusRow(0)
    }
    else {
        results.value?.querySelector('output')?.focus({ preventScroll: true })
    }
}
const review = async (field: DocumentField, index: number, decision: DocumentField['approval']) => {
    decide(field, decision)
    await nextTick()
    focusRow(index)
}
const clearFields = async () => {
    reset()
    await nextTick()
    extractButton.value?.$el?.focus()
}
watch(fields, (rows) => {
    if (props.active && !rows?.includes(props.active)) {
        emit('inspect')
    }
}, { flush: 'sync' })
</script>

<template>
    <section class="pdf-fields flex flex-col gap-md min-w-0" aria-labelledby="fields-title">
        <div class="flex flex-wrap gap-sm items-center">
            <h2 id="fields-title" class="text-18 font-semibold">
                Fields on page {{ page.number }}
            </h2>
            <VvButton v-if="fields" label="Clear fields" :disabled="busy" modifiers="action-quiet" @click="clearFields" />
        </div>
        <p class="text-14 text-word-2">
            Extract from the original {{ page.source === 'ocr' ? 'OCR reading' : 'PDF text' }}, not your draft. Check each value against the page before approving it. Changing rules or leaving this page clears decisions.
        </p>
        <div class="pdf-field-tools grid gap-sm items-end">
            <VvSelect v-model="dateOrder" class="mb-0" name="field-date-order" label="Date order" :options="dates" :disabled="busy" />
            <VvSelect v-model="decimal" class="mb-0" name="field-decimal" label="Decimal separator" :options="decimals" :disabled="busy" />
            <VvButton ref="extractButton" type="button" label="Extract fields" :disabled="busy || !!fields" @click="showFields" />
        </div>
        <VvAlert v-if="error" modifiers="danger" :title="error" />
        <div v-if="fields" ref="results" class="flex flex-col gap-sm">
            <VvAlert v-if="fields.length && page.source === 'ocr'" modifiers="warning" title="Check the OCR reading against the page">
                <span id="pdf-ocr-warning">OCR can misread a letter or digit even when the format is valid. Compare each value with the original before approving it.</span>
            </VvAlert>
            <output class="text-14" tabindex="-1">
                <template v-if="fields.length">{{ fields.length }} found · {{ approved.length }} approved</template>
                <template v-else>No supported fields found on this page.</template>
            </output>
        </div>
        <ol v-if="fields?.length" ref="list" class="pdf-field-list flex flex-col gap-sm overflow-auto" aria-label="Field candidates">
            <li
                v-for="(field, index) in fields" :key="`${field.kind}:${field.start}:${field.end}`"
                class="bg-surface-2 p-md flex flex-col gap-xs" tabindex="-1"
                :aria-label="`${labels[field.kind]}: ${field.text}, ${field.source === 'ocr' ? 'OCR' : 'PDF text'}, ${field.validation} (${checks[field.check]}), ${field.approval}`"
            >
                <div class="flex flex-wrap items-center gap-sm">
                    <strong>{{ labels[field.kind] }}</strong>
                    <strong v-if="field.source === 'ocr'" class="text-14 text-warning-readable">OCR</strong>
                    <span class="text-14">{{ field.validation }} ({{ checks[field.check] }})</span>
                    <strong class="text-14" :class="{ 'text-success-readable': field.approval === 'approved' }">{{ field.approval }}</strong>
                </div>
                <bdi>{{ field.text }}</bdi>
                <span v-if="field.normalized && field.normalized !== field.text" class="text-14">Normalized: <bdi>{{ field.normalized }}</bdi></span>
                <div class="flex flex-wrap gap-xs items-center">
                    <VvButton v-if="field.regions.length" :label="field.coverage === 'full' ? 'Show on page' : 'Show partial boxes'" :pressed="active === field" :disabled="busy" modifiers="action-quiet" @click="emit('inspect', field)" />
                    <span v-else class="text-14">No reliable boxes</span>
                    <VvButton
                        v-if="field.approval !== 'approved'" label="Approve" modifiers="secondary"
                        :aria-describedby="field.source === 'ocr' ? 'pdf-ocr-warning' : undefined"
                        :disabled="busy || field.validation !== 'valid'" @click="review(field, index, 'approved')"
                    />
                    <VvButton v-if="field.approval !== 'rejected'" label="Reject" :disabled="busy" modifiers="action-quiet" @click="review(field, index, 'rejected')" />
                    <VvButton v-if="field.approval !== 'pending'" label="Undo" :disabled="busy" modifiers="action-quiet" @click="review(field, index, 'pending')" />
                </div>
            </li>
        </ol>
        <div v-if="url && !busy" class="flex flex-wrap gap-sm items-center">
            <VvButton :href="url" label="Download approved JSON" :download="`page-${page.number}-fields.json`" modifiers="secondary" />
            <span class="text-14 text-word-2">Includes original text and locations. Keep the file private.</span>
        </div>
    </section>
</template>

<style scoped>
.pdf-fields {
    container-type: inline-size;
    overflow-wrap: anywhere;
}

.pdf-field-tools {
    grid-template-columns: minmax(0, 1fr);
}

@container (width >= 44rem) {
    .pdf-field-tools {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    }
}

.pdf-field-list {
    max-height: 28rem;
}

.pdf-field-list > li:focus-visible {
    outline: 2px solid var(--color-brand-graphic);
    outline-offset: -2px;
}

.pdf-fields :deep(button),
.pdf-fields :deep(a[download]) {
    min-height: 44px;
}
</style>
