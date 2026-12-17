import type { Ref } from 'vue'
import type { ImageOptions } from '../models'
import { onMounted, ref, unref, watch } from 'vue'
import { runtimeOptions } from '../models'
import { RemoveBackground } from '../RemoveBackground'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

type Source = string | File
type Canvas = HTMLCanvasElement | Ref<HTMLCanvasElement | undefined>
const acquire = createWorkerPool<RemoveBackground>()

export const useRemoveBackground = (config: ImageOptions & { global?: boolean } = {}) => {
    const key = JSON.stringify([config.model ?? 'Xenova/modnet', runtimeOptions(config)])
    const backgroundRemover = acquire(() => new RemoveBackground(config), config.global, key)
    const { init: initialize, ...state } = useWorkerState(backgroundRemover)
    let boundCanvas: HTMLCanvasElement | undefined
    const init = (options?: { canvas?: Canvas }) => initialize((signal) => {
        const canvas = unref(options?.canvas) ?? boundCanvas
        const pending = backgroundRemover.init({ signal, canvas })
        if (canvas && backgroundRemover.ownsCanvas(canvas)) {
            boundCanvas = canvas
        }
        return pending
    })

    const predict = (url: Ref<Source | undefined> | Source | undefined, {
        canvas,
        type,
        quality,
        immediate = true,
    }: { canvas?: Canvas, type?: 'image/jpeg' | 'image/png' | 'image/webp', quality?: number, immediate?: boolean } = {}) => {
        const { run, reset, ...operation } = useLatest<Blob | undefined>(undefined)
        const resultUrl = ref<string>()
        watch(operation.result, (blob, _, onCleanup) => {
            const objectUrl = blob && URL.createObjectURL(blob)
            if (objectUrl) {
                onCleanup(() => URL.revokeObjectURL(objectUrl))
            }
            resultUrl.value = objectUrl
        }, { flush: 'sync' })

        const execute = (source = unref(url)) => {
            if (!source) {
                return reset()
            }
            return run(async (signal) => {
                const input = typeof source === 'string' ? source : URL.createObjectURL(source)
                try {
                    const target = unref(canvas) ?? boundCanvas
                    const result = await backgroundRemover.predict(input, {
                        canvas: target,
                        render: !!target,
                        type,
                        quality,
                        signal,
                    })
                    return result.output
                }
                finally {
                    if (typeof source !== 'string') {
                        URL.revokeObjectURL(input)
                    }
                }
            })
        }
        watch(() => unref(url), source => execute(source), { flush: 'sync' })
        if (immediate) {
            if (canvas) {
                onMounted(() => execute())
            }
            else {
                void execute()
            }
        }
        return { ...state, ...operation, resultUrl, execute }
    }

    return { init, predict, ready: state.isReady, backgroundRemover, ...state }
}
