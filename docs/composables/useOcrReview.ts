import type { OcrLanguage, OcrLayout, OcrResult, OcrRotation } from '../../src'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { Ocr } from '../../src'
import { useReviewedText } from './useReviewedText'

export const useOcrReview = () => {
    const image = shallowRef<File>()
    const language = ref<OcrLanguage>('it')
    const layout = ref<OcrLayout>('block')
    const rotation = ref<OcrRotation>(0)
    const result = shallowRef<OcrResult>()
    const error = ref('')
    const status = ref('')
    const busy = computed(() => !!status.value)
    const review = useReviewedText(computed(() => !!result.value && !busy.value))
    const { draft, approved, invalidate } = review
    const source = computed(() => approved.value && result.value
        ? { language: result.value.language, text: draft.value }
        : undefined)
    let worker: Ocr | undefined

    const cancel = () => {
        worker?.terminate()
        worker = undefined
        status.value = ''
    }
    const rotate = () => {
        if (image.value && !busy.value) {
            rotation.value = ((rotation.value + 90) % 360) as OcrRotation
            invalidate()
        }
    }
    const reset = () => {
        cancel()
        invalidate()
        rotation.value = 0
        error.value = ''
        draft.value = ''
        result.value = undefined
    }
    watch(image, reset, { flush: 'sync' })
    let disposed = false
    onScopeDispose(() => {
        disposed = true
        image.value = undefined
        reset()
    })

    const recognize = async () => {
        if (disposed || !image.value || busy.value) {
            return
        }
        error.value = ''
        const reader = new Ocr({ language: language.value })
        worker = reader
        status.value = 'Loading OCR…'
        try {
            await reader.init({
                onProgress: (progress) => {
                    if (worker === reader && progress.file.endsWith('.gz')) {
                        status.value = 'Preparing language data…'
                    }
                },
            })
            if (worker !== reader) {
                return
            }
            status.value = 'Reading text…'
            const { output } = await reader.recognize(image.value, { layout: layout.value, rotation: rotation.value })
            if (worker === reader) {
                invalidate()
                result.value = output
                draft.value = output.text
            }
        }
        catch (cause) {
            if (worker === reader) {
                error.value = cause instanceof Error ? cause.message : 'Could not read the image.'
            }
        }
        finally {
            if (worker === reader) {
                cancel()
            }
        }
    }

    return { ...review, image, language, layout, rotation, result, source, error, status, busy, cancel, recognize, rotate }
}
