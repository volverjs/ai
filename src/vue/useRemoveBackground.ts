import type { Ref } from 'vue'
import type { ImageOptions } from '../models'
import type { RemoveBackgroundBatchOptions } from '../RemoveBackground'
import type { RemoveBackgroundEncoding, RemoveBackgroundSource } from '../types'
import { nextTick, onMounted, onScopeDispose, ref, unref, watch } from 'vue'
import { runtimeOptions } from '../models'
import { RemoveBackground } from '../RemoveBackground'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

type Canvas = HTMLCanvasElement | Ref<HTMLCanvasElement | null | undefined>
const acquire = createWorkerPool<RemoveBackground>()

const mountedCanvas = async (target: Canvas, signal: AbortSignal) => {
    // A synchronous source watcher may run before Vue has even queued the conditional render.
    await Promise.resolve()
    await nextTick()
    signal.throwIfAborted()
    const canvas = unref(target)
    if (!canvas) {
        throw new DOMException('Mount the requested canvas before processing an image', 'InvalidStateError')
    }
    return canvas
}

export const useRemoveBackground = (config: ImageOptions & { global?: boolean } = {}) => {
    const key = JSON.stringify([config.model ?? 'Xenova/modnet', runtimeOptions(config)])
    const scope = new AbortController()
    onScopeDispose(() => scope.abort())
    const scoped = (signal?: AbortSignal) => signal ? AbortSignal.any([scope.signal, signal]) : scope.signal
    const backgroundRemover = acquire(() => new RemoveBackground(config), config.global, key)
    const { init: initialize, ...state } = useWorkerState(backgroundRemover)
    let boundCanvas: HTMLCanvasElement | undefined
    const init = (options?: { canvas?: Canvas }) => initialize(async (signal) => {
        const target = options?.canvas
        const canvas = target ? unref(target) ?? await mountedCanvas(target, signal) : boundCanvas
        const pending = backgroundRemover.init({ signal, canvas })
        if (canvas && backgroundRemover.ownsCanvas(canvas)) {
            boundCanvas = canvas
        }
        return pending
    })

    const predictBatch = (sources: Iterable<RemoveBackgroundSource>, options: RemoveBackgroundBatchOptions = {}) =>
        backgroundRemover.predictBatch(sources, { ...options, signal: scoped(options.signal) })

    const predict = (url: Ref<RemoveBackgroundSource | undefined> | RemoveBackgroundSource | undefined, {
        canvas,
        type,
        quality,
        refineEdges,
        immediate = true,
    }: RemoveBackgroundEncoding & { canvas?: Canvas, immediate?: boolean } = {}) => {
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
                const request = scoped(signal)
                const target = canvas ? unref(canvas) ?? await mountedCanvas(canvas, request) : boundCanvas
                const result = await backgroundRemover.predict(source, {
                    canvas: target,
                    render: !!target,
                    type,
                    quality,
                    refineEdges,
                    signal: request,
                })
                return result.output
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

    return { init, predict, predictBatch, ready: state.isReady, backgroundRemover, ...state }
}
