import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, effectScope, h, nextTick, ref, watch } from 'vue'
import { useRemoveBackground, useTranslator } from '../src/vue'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const languages = { from: 'en', to: 'it' }
const ready = { status: 'ready' }
const scopes = new Set<ReturnType<typeof effectScope>>()

const setup = <T>(fn: () => T) => {
    const scope = effectScope()
    scopes.add(scope)
    return { ...scope.run(fn)!, stop: () => scope.stop() }
}

afterEach(() => {
    for (const scope of scopes) {
        scope.stop()
    }
    scopes.clear()
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('worker ownership in Vue', () => {
    it('shares by model, tracks readiness and releases on last scope disposal', async () => {
        const first = setup(() => useTranslator({ global: true, model: 'a', autoInit: true }))
        const second = setup(() => useTranslator({ global: true, model: 'a' }))
        const third = setup(() => useTranslator({ global: true, model: 'b' }))
        expect(second.translator).toBe(first.translator)
        expect(third.translator).not.toBe(first.translator)
        const worker = workerOf(first.translator)
        expect(worker.messages).toMatchObject([{ action: 'init', model: 'a' }])
        worker.emit({ status: 'progress', file: 'model', progress: 10 })
        expect(second.progress.value).toEqual({ model: 10 })
        first.stop()
        expect(worker.terminate).not.toHaveBeenCalled()
        worker.emit(ready)
        expect(second.isReady.value).toBe(true)
        expect(second.progress.value).toEqual({})
        expect(first.isReady.value).toBe(false)
        expect(third.isReady.value).toBe(false)
        await second.init().promise
        second.stop()
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('does not republish a stale error when clearing progress starts a retry', async () => {
        const api = setup(() => useTranslator({ model: 'test' }))
        const worker = workerOf(api.translator)
        const first = api.init().promise
        let retry: typeof first | undefined
        watch(api.progress, () => {
            retry = api.init().promise
        }, { flush: 'sync', once: true })
        worker.emit({ status: 'error', error: new Error('offline') })
        await expect(first).rejects.toThrow('offline')
        expect(api.initError.value).toBeUndefined()
        expect(worker.messages).toHaveLength(2)
        worker.emit(ready)
        await expect(retry).resolves.toEqual(ready)
    })

    it('reports auto-init failure, allows retry, and replaces a crashed global worker', async () => {
        const state = setup(() => useTranslator({ model: 'test', global: true, autoInit: true }))
        const worker = workerOf(state.translator)
        const error = new Error('no model')
        worker.emit({ status: 'error', error })
        await Promise.resolve()
        expect(state.initError.value).toBe(error)
        const attempt = state.init()
        worker.emit(ready)
        await attempt.promise
        expect(state.initError.value).toBeUndefined()
        worker.dispatchEvent(new MessageEvent('messageerror'))
        expect(state.isReady.value).toBe(false)
        const replacement = setup(() => useTranslator({ model: 'test', global: true }))
        expect(replacement.translator).not.toBe(state.translator)
        state.stop()
        expect(replacement.translator.terminated).toBe(false)
    })
})

describe('latest request wins', () => {
    it('retains the controller started from a synchronous loading watcher', async () => {
        const state = setup(() => {
            const api = useTranslator({ model: 'test' })
            const job = api.translate('first', languages)
            watch(job.isLoading, () => job.execute('second'), { flush: 'sync', once: true })
            return { ...api, ...job }
        })
        const worker = workerOf(state.translator)
        worker.emit(ready)
        await Promise.resolve()
        const first = state.promise.value
        worker.emit({ status: 'result', key: worker.messages[1].key, output: 'uno' })
        await first
        expect(state.isLoading.value).toBe(true)
        const key = worker.messages[2].key
        state.cancel()
        expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key })
        expect(state.isLoading.value).toBe(false)
    })

    it('drops the returned value when cancelled after the worker result but before the Vue continuation', async () => {
        const state = setup(() => {
            const api = useTranslator({ model: 'test' })
            return { ...api, ...api.translate('first', languages) }
        })
        const worker = workerOf(state.translator)
        worker.emit(ready)
        await Promise.resolve()
        const pending = state.promise.value
        worker.emit({ status: 'result', key: worker.messages[1].key, output: 'obsolete' })
        state.cancel()
        await expect(pending).resolves.toBeUndefined()
        expect(state.result.value).toBe('')
        expect(state.isLoading.value).toBe(false)
    })

    it('keeps new loading and output state when an old translation settles', async () => {
        const state = setup(() => {
            const api = useTranslator({ model: 'test' })
            return { ...api, ...api.translate('first', languages) }
        })
        const worker = workerOf(state.translator)
        worker.emit(ready)
        await Promise.resolve()
        const first = state.promise.value
        const firstKey = worker.messages[1].key
        const second = state.execute('second')
        await expect(first).resolves.toBeUndefined()
        expect(state.isLoading.value).toBe(true)
        expect(state.isError.value).toBe(false)
        const key = worker.messages.at(-1).key
        worker.emit({ status: 'update', output: 'sec', key })
        worker.emit({ status: 'result', output: 'late', key: firstKey })
        expect(state.result.value).toBe('sec')
        worker.emit({ status: 'result', output: 'secondo', key })
        await expect(second).resolves.toBe('secondo')
        expect(state.isLoading.value).toBe(false)
        expect(state.result.value).toBe('secondo')
    })

    it('cancels work on edit, clear, explicit cancel and before a pending debounce fires', async () => {
        vi.useFakeTimers()
        const text = ref('first')
        const state = setup(() => {
            const api = useTranslator({ model: 'test' })
            return { ...api, ...api.translate(text, { ...languages, debounce: 100 }) }
        })
        const worker = workerOf(state.translator)
        worker.emit(ready)
        await Promise.resolve()
        const key = worker.messages[1].key
        text.value = 'second'
        expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key })
        worker.emit({ status: 'result', key, output: 'late' })
        text.value = ''
        await vi.advanceTimersByTimeAsync(200)
        expect(state.result.value).toBe('')
        expect(state.isLoading.value).toBe(false)
        text.value = 'third'
        state.cancel()
        await vi.advanceTimersByTimeAsync(200)
        text.value = 'fourth'
        state.stop()
        await vi.advanceTimersByTimeAsync(200)
        expect(worker.messages).toHaveLength(3)
    })

    it('honors cancellation from a synchronous watcher during debounce reset', async () => {
        vi.useFakeTimers()
        const text = ref('first')
        const state = setup(() => {
            const api = useTranslator({ model: 'test' })
            const job = api.translate(text, { ...languages, debounce: 5 })
            watch(job.isLoading, job.cancel, { flush: 'sync', once: true })
            return api
        })
        const worker = workerOf(state.translator)
        text.value = 'second'
        worker.emit(ready)
        await vi.advanceTimersByTimeAsync(10)
        expect(worker.messages).toHaveLength(1)
    })

    it('waits for a conditional preview to mount and paints both the first and next image', async () => {
        const source = ref<string>()
        const canvas = ref<HTMLCanvasElement>()
        const putImageData = vi.fn()
        const transfer = vi.fn(() => ({ getContext: () => ({ putImageData }) }))
        let api!: ReturnType<typeof useRemoveBackground>
        let job!: ReturnType<typeof api.predict>
        const app = createApp({
            setup() {
                api = useRemoveBackground()
                job = api.predict(source, { canvas })
                const onVnodeMounted = () => {
                    Object.defineProperty(canvas.value!, 'transferControlToOffscreen', { value: transfer })
                }
                return () => source.value ? h('canvas', { ref: canvas, onVnodeMounted }) : null
            },
        })
        app.mount(document.createElement('main'))
        try {
            const worker = workerOf(api.backgroundRemover)
            source.value = 'first.png'
            await vi.waitFor(() => expect(worker.messages[0]?.action).toBe('init'))
            worker.emit(ready)
            for (const index of [1, 2]) {
                if (index === 2) {
                    source.value = 'next.png'
                }
                await vi.waitFor(() => expect(worker.messages[index]?.render).toBe(true))
                worker.emit({ status: 'result', key: worker.messages[index].key, output: new Blob(['image']), pixels: { width: 1, height: 1 } })
                await job.promise.value
                expect(job.error.value).toBeUndefined()
                expect(putImageData).toHaveBeenCalledTimes(index)
            }
            expect(transfer).toHaveBeenCalledOnce()
        }
        finally {
            app.unmount()
        }
    })

    it('does not silently start a blob-only job when a requested canvas is cancelled or absent', async () => {
        const canvas = ref<HTMLCanvasElement>()
        const api = setup(() => useRemoveBackground())
        const job = setup(() => api.predict('test.png', { canvas, immediate: false }))
        const worker = workerOf(api.backgroundRemover)
        const pending = job.execute()
        job.cancel()
        await pending
        expect(job.error.value).toBeUndefined()
        await job.execute()
        expect(job.error.value?.name).toBe('InvalidStateError')
        await expect(api.init({ canvas }).promise).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(worker.messages).toEqual([])
    })

    it('keeps the original binding and drops a stale init error after a rejected canvas switch', async () => {
        const api = setup(() => useRemoveBackground())
        const canvas = document.createElement('canvas')
        Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => ({}) })
        const worker = workerOf(api.backgroundRemover)
        const init = api.init({ canvas })
        worker.emit(ready)
        await init.promise
        const rejected = api.init({ canvas: document.createElement('canvas') })
        const retry = api.init()
        await expect(rejected.promise).rejects.toMatchObject({ name: 'InvalidStateError' })
        await retry.promise
        expect(api.initError.value).toBeUndefined()
        const job = setup(() => api.predict('portrait'))
        await Promise.resolve()
        expect(worker.messages[1]).toMatchObject({ action: 'predict', render: true })
        job.stop()
    })

    it('does not render a different consumer’s image into a shared canvas', async () => {
        const a = setup(() => useRemoveBackground({ global: true }))
        const b = setup(() => useRemoveBackground({ global: true }))
        const canvas = document.createElement('canvas')
        Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => ({}) })
        const worker = workerOf(a.backgroundRemover)
        const init = a.init({ canvas })
        worker.emit(ready)
        await init.promise
        const jobs = setup(() => ({ first: a.predict('one', { refineEdges: true }), second: b.predict('two') }))
        await Promise.resolve()
        const [, first, second] = worker.messages
        expect(first.render).toBe(true)
        expect(first.config.refineEdges).toBe(true)
        expect(second.render).toBe(false)
        expect(second.config.refineEdges).toBeUndefined()
        jobs.stop()
    })

    it('forwards image cancellation and releases only the object URLs it owns', async () => {
        const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:input').mockReturnValueOnce('blob:output')
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
        const source = ref<string | File | undefined>('image.jpg')
        const state = setup(() => {
            const api = useRemoveBackground()
            return { ...api, ...api.predict(source) }
        })
        const worker = workerOf(state.backgroundRemover)
        worker.emit(ready)
        await Promise.resolve()
        const key = worker.messages[1].key
        source.value = new File(['image'], 'photo.jpg')
        await nextTick()
        await Promise.resolve()
        expect(worker.messages[2]).toEqual({ action: 'cancel', key })
        expect(worker.messages[3].url).toBe('blob:input')
        const output = new Blob(['image'])
        worker.emit({ status: 'result', key: worker.messages[3].key, output })
        await state.promise.value
        expect(create).toHaveBeenCalledTimes(2)
        expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:input')
        expect(state.resultUrl.value).toBe('blob:output')
        expect(state.ready.value).toBe(true)
        state.stop()
        expect(revoke).toHaveBeenLastCalledWith('blob:output')
    })
})
