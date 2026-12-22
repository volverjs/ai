import type { Ref } from 'vue'
import type { OcrRotation } from '../../src'
import { computed, ref, watch } from 'vue'

export const usePagePreview = (image: Readonly<Ref<Blob | undefined>>, rotation: Readonly<Ref<OcrRotation>>) => {
    const preview = ref('')
    const dimensions = ref<{ width: number, height: number }>()
    const imageStyle = computed(() => {
        if (!dimensions.value) {
            return
        }
        const { width, height } = dimensions.value
        const swap = rotation.value === 90 || rotation.value === 270
        const ratio = swap ? height / width : width / height
        return {
            'aspectRatio': String(ratio),
            'maxWidth': `${ratio * 65}vh`,
            '--image-width': swap ? `${100 / ratio}%` : '100%',
            '--image-rotation': `${rotation.value}deg`,
        }
    })
    const onLoad = (event: Event) => {
        const img = event.target as HTMLImageElement
        if (img.src === preview.value && img.naturalHeight) {
            dimensions.value = { width: img.naturalWidth, height: img.naturalHeight }
        }
    }
    watch(image, (file, _, onCleanup) => {
        dimensions.value = undefined
        const url = file ? URL.createObjectURL(file) : ''
        preview.value = url
        if (url) {
            onCleanup(() => URL.revokeObjectURL(url))
        }
    }, { immediate: true, flush: 'sync' })
    return { preview, dimensions, imageStyle, onLoad }
}
