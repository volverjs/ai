import type { Ref } from 'vue'
import { computed, onScopeDispose, ref, watch } from 'vue'

export const useReviewedText = (canApprove: Readonly<Ref<boolean>>) => {
    const draft = ref('')
    const clipboard = ref('')
    const exportUrl = ref('')
    const approved = computed(() => !!exportUrl.value)
    let copyId = 0

    const invalidate = () => {
        clipboard.value = ''
        copyId++
        if (exportUrl.value) {
            URL.revokeObjectURL(exportUrl.value)
            exportUrl.value = ''
        }
    }
    watch(draft, invalidate, { flush: 'sync' })
    onScopeDispose(invalidate)

    const approve = () => {
        if (canApprove.value && draft.value?.trim() && !approved.value) {
            exportUrl.value = URL.createObjectURL(new Blob([draft.value], { type: 'text/plain;charset=utf-8' }))
        }
    }
    const copy = async () => {
        if (!approved.value || !canApprove.value) {
            return
        }
        const id = ++copyId
        let message = 'Text copied.'
        try {
            await navigator.clipboard.writeText(draft.value)
        }
        catch {
            message = 'Clipboard unavailable. Select the text or download the file.'
        }
        if (id === copyId) {
            clipboard.value = message
        }
    }
    return { draft, approved, clipboard, exportUrl, invalidate, approve, copy }
}
