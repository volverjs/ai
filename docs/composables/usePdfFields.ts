import type { Ref } from 'vue'
import type { DocumentField, DocumentPage, FieldOptions } from '../../src/documents'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { extractDocumentFields, reviewDocumentField } from '../../src/documents'

export const usePdfFields = (page: Ref<DocumentPage | undefined>, documentId: Ref<string>) => {
    const fields = shallowRef<DocumentField[]>()
    const dateOrder = ref<FieldOptions['dateOrder'] | 'auto'>('auto')
    const decimal = ref<FieldOptions['decimalSeparator'] | 'auto'>('auto')
    const error = ref('')
    const url = ref('')
    const approved = computed(() => fields.value?.filter(f => f.approval === 'approved') ?? [])
    const revoke = () => {
        if (url.value) {
            URL.revokeObjectURL(url.value)
            url.value = ''
        }
    }
    const reset = () => {
        revoke()
        fields.value = undefined
        error.value = ''
    }
    watch([page, documentId, dateOrder, decimal], reset, { flush: 'sync' })
    onScopeDispose(reset)
    const extract = () => {
        reset()
        if (!page.value) {
            return
        }
        try {
            fields.value = extractDocumentFields(documentId.value, page.value, {
                dateOrder: dateOrder.value === 'auto' ? undefined : dateOrder.value,
                decimalSeparator: decimal.value === 'auto' ? undefined : decimal.value,
            })
        }
        catch {
            error.value = 'Cannot extract fields from this reading. Check the page and its limits.'
        }
    }
    const decide = (field: DocumentField, decision: DocumentField['approval']) => {
        if (!fields.value?.includes(field)) {
            return
        }
        const next = reviewDocumentField(field, decision)
        revoke()
        fields.value = fields.value.map(item => item === field ? next : item)
        if (approved.value.length) {
            url.value = URL.createObjectURL(new Blob([JSON.stringify(approved.value, null, 2)], { type: 'application/json' }))
        }
    }
    return { fields, dateOrder, decimal, approved, url, error, extract, decide, reset }
}
