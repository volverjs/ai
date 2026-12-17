import type { Ref } from 'vue'
import { ref, watch } from 'vue'

export const useExampleClipboard = (source: Ref<string>, result: Readonly<Ref<string>>) => {
    const clipboardError = ref('')
    watch(source, () => {
        clipboardError.value = ''
    })

    const onClickPaste = async () => {
        clipboardError.value = ''
        const previous = source.value
        try {
            const text = await navigator.clipboard.readText()
            if (source.value === previous) {
                source.value = text
            }
        }
        catch {
            clipboardError.value = 'Cannot read the clipboard. Paste directly into the source field.'
        }
    }
    const onClickCopy = async () => {
        clipboardError.value = ''
        try {
            await navigator.clipboard.writeText(result.value)
        }
        catch {
            clipboardError.value = 'Cannot write to the clipboard. Select and copy the translation manually.'
        }
    }
    return { clipboardError, onClickPaste, onClickCopy }
}
