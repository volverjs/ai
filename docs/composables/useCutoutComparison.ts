import type { Ref } from 'vue'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { models, RemoveBackground } from '../../src'

export const cutoutModels = [
    { id: 'BritishWerewolf/U-2-Netp', name: 'U²-Netp', subject: 'Objects and pets' },
    { id: 'Xenova/modnet', name: 'MODNet', subject: 'Portraits and hair' },
] as const

type Model = typeof cutoutModels[number]
type Cutouts = Partial<Record<Model['id'], string>>

export const useCutoutComparison = (source: Ref<string | undefined>) => {
    const refineEdges = ref(false)
    const standard = ref<Cutouts>({})
    const refined = ref<Cutouts>({})
    const results = computed(() => refineEdges.value ? refined.value : standard.value)
    const selected = shallowRef<Model>()
    const showOriginal = ref(true)
    const resultUrl = computed(() => selected.value && results.value[selected.value.id])
    const preview = computed(() => showOriginal.value ? source.value : resultUrl.value)
    const loading = shallowRef<Model>()
    const percent = ref<number>()
    const error = ref('')
    let worker: RemoveBackground | undefined

    const stop = () => {
        worker?.terminate()
        worker = undefined
        loading.value = undefined
        percent.value = undefined
    }
    const reset = () => {
        stop()
        for (const cache of [standard, refined]) {
            for (const url of Object.values(cache.value)) {
                URL.revokeObjectURL(url)
            }
            cache.value = {}
        }
        selected.value = undefined
        showOriginal.value = true
        error.value = ''
    }
    watch(source, reset, { flush: 'sync' })
    watch(refineEdges, () => {
        stop()
        error.value = ''
        showOriginal.value = !resultUrl.value
    }, { flush: 'sync' })
    let disposed = false
    onScopeDispose(() => {
        disposed = true
        reset()
    })

    const choose = async (choice: Model) => {
        const url = source.value
        if (disposed || !url || loading.value) {
            return
        }
        error.value = ''
        if (!results.value[choice.id]) {
            let job: RemoveBackground | undefined
            try {
                job = new RemoveBackground({ model: choice.id })
                worker = job
                loading.value = choice
                const { output } = await job.predict(url, {
                    render: false,
                    refineEdges: refineEdges.value,
                    onProgress: (event) => {
                        if (job === worker && event.file === 'onnx/model.onnx' && Number.isFinite(event.progress)) {
                            percent.value = Math.round(event.progress)
                        }
                    },
                })
                if (worker !== job) {
                    return
                }
                results.value[choice.id] = URL.createObjectURL(output)
            }
            catch (cause) {
                if (worker === job) {
                    error.value = cause instanceof Error ? cause.message : 'Could not process this image.'
                }
                return
            }
            finally {
                if (worker === job) {
                    stop()
                }
            }
        }
        selected.value = choice
        showOriginal.value = false
    }
    const choices = cutoutModels.map(model => ({ ...model, size: (models[model.id].weightsBytes / 1e6).toFixed(1) }))
    return { choices, choose, stop, loading, percent, error, preview, resultUrl, results, selected, showOriginal, refineEdges }
}
