import { describe, expect, it, vi } from 'vitest'
import { RemoveBackground, Translator, WorkerStatus } from '../src'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const languages = { from: 'en', to: 'it' }
const createTranslator = () => new Translator({ model: 'Xenova/nllb-200-distilled-600M' })
const ready = { status: 'ready' }
const progress = { status: 'progress', file: 'model', progress: 50 }
const aborted = { name: 'AbortError' }

describe('shared model initialization', () => {
    it('shares one load but lets each caller stop waiting independently', async () => {
        const translator = new Translator({ model: 'test-model' })
        const worker = workerOf(translator)
        const first = vi.fn()
        const second = vi.fn()
        const controller = new AbortController()
        const a = translator.translate('one', { ...languages, onProgress: first, signal: controller.signal })
        const b = translator.init({ onProgress: second })
        expect(worker.messages).toMatchObject([{ action: 'init', model: 'test-model' }])
        worker.emit(progress)
        controller.abort()
        await expect(a).rejects.toMatchObject(aborted)
        worker.emit(progress)
        worker.emit(ready)
        await expect(b).resolves.toEqual(ready)
        expect(first).toHaveBeenCalledOnce()
        expect(second).toHaveBeenCalledTimes(2)
        expect(worker.messages).toHaveLength(1)
        expect(translator.ready).toBe(true)
    })

    it.each(['waiter', 'subscriber'])('stops progress delivery if a %s terminates the proxy', async (trigger) => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const stop = () => translator.terminate()
        const after = vi.fn()
        const closed = vi.fn()
        if (trigger === 'subscriber') {
            translator.on(WorkerStatus.Progress, { handler: stop })
        }
        translator.on(WorkerStatus.Progress, { handler: after })
        translator.on(WorkerStatus.Error, { handler: closed })
        const load = translator.init({ onProgress: trigger === 'waiter' ? stop : undefined })
        worker.emit(progress)
        await expect(load).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(after).not.toHaveBeenCalled()
        expect(closed).toHaveBeenCalledOnce()
    })

    it('rejects pre-aborted work and the race between ready and dispatch', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const controller = new AbortController()
        const signal = controller.signal
        await expect(translator.init({ signal: AbortSignal.abort() })).rejects.toMatchObject(aborted)
        expect(worker.messages).toHaveLength(0)
        const task = translator.translate('one', { ...languages, signal })
        worker.emit(ready)
        controller.abort()
        await expect(task).rejects.toMatchObject(aborted)
        await expect(translator.init({ signal })).rejects.toMatchObject(aborted)
        expect(worker.messages).toHaveLength(1)
    })

    it('rejects all waiters on init failure and starts just one fresh attempt', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const a = translator.translate('one', languages)
        const b = translator.init()
        worker.emit({ status: 'error', error: new Error('offline') })
        await expect(a).rejects.toThrow('offline')
        await expect(b).rejects.toThrow('offline')
        const retry = Promise.all([translator.init(), translator.init()])
        expect(worker.messages).toHaveLength(2)
        worker.emit(ready)
        await expect(retry).resolves.toEqual([ready, ready])
    })

    it('isolates exceptions in progress callbacks and releases abort listeners', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const signal = new AbortController().signal
        const off = vi.spyOn(signal, 'removeEventListener')
        const a = translator.init({
            signal,
            onProgress: () => {
                throw new Error('bad listener')
            },
        })
        const b = translator.init()
        worker.emit(progress)
        await expect(a).rejects.toThrow('bad listener')
        expect(off).toHaveBeenCalledWith('abort', expect.any(Function))
        worker.emit(ready)
        await expect(b).resolves.toEqual(ready)
    })

    it('recovers after a synchronous postMessage failure', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        worker.postMessage.mockImplementationOnce(() => {
            throw new Error('post failed')
        })
        await expect(translator.init()).rejects.toThrow('post failed')
        const retry = translator.init()
        expect(worker.messages).toHaveLength(2)
        worker.emit(ready)
        await retry
    })
})

describe('worker requests', () => {
    it('targets updates, cancellation and out-of-order results by key', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const controller = new AbortController()
        const onUpdate = vi.fn()
        const a = translator.translate('one', { ...languages, signal: controller.signal, onUpdate })
        const b = translator.translate('two', languages)
        worker.emit(ready)
        await Promise.resolve()
        const [, first, second] = worker.messages
        expect(first.key).not.toBe(second.key)
        expect(second.config).toEqual({ src_lang: 'eng_Latn', tgt_lang: 'ita_Latn' })
        worker.emit({ status: 'update', output: 'd', key: second.key })
        worker.emit({ status: 'update', output: 'u', key: first.key })
        controller.abort()
        await expect(a).rejects.toMatchObject(aborted)
        expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key: first.key })
        worker.emit({ status: 'update', output: 'un', key: first.key })
        worker.emit({ status: 'result', output: 'uno', key: first.key })
        worker.emit({ status: 'result', output: 'due', key: second.key })
        await expect(b).resolves.toMatchObject({ output: 'due' })
        expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ status: 'update', output: 'u', key: first.key })
    })

    it.each(['result', 'update'])('rejects a malformed %s without broadcasting its contents to concurrent callers', async (status) => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const receive = vi.fn()
        const jobs = ['one', 'two'].map(text => translator.translate(text, { ...languages, onUpdate: receive }))
        worker.emit(ready)
        await Promise.resolve()
        translator.on(WorkerStatus.Result, { handler: receive, key: worker.messages[1].key })
        worker.emit({ status, output: 'unattributed' })
        worker.emit({ status: 'error', error: new Error('late error') })
        const settled = await Promise.allSettled(jobs)
        expect(receive).not.toHaveBeenCalled()
        for (const result of settled) {
            expect(result).toMatchObject({ status: 'rejected', reason: { name: 'DataError' } })
        }
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('stops work when the update handler fails', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const task = translator.translate('one', {
            ...languages,
            onUpdate: () => {
                throw new Error('render failed')
            },
        })
        worker.emit(ready)
        await Promise.resolve()
        const { key } = worker.messages[1]
        worker.emit({ status: 'update', output: 'uno', key })
        await expect(task).rejects.toThrow('render failed')
        expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key })
    })

    it('handles a rejected async update and sends at most one cancellation', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const controller = new AbortController()
        const task = translator.translate('one', {
            ...languages,
            signal: controller.signal,
            onUpdate: async () => {
                throw new Error('async failure')
            },
        })
        worker.emit(ready)
        await Promise.resolve()
        const { key } = worker.messages[1]
        worker.emit({ status: 'update', output: 'uno', key })
        await expect(task).rejects.toThrow('async failure')
        controller.abort()
        expect(worker.messages.filter(message => message.action === 'cancel')).toHaveLength(1)
    })

    it('isolates rejected async event observers from the shared load', async () => {
        const translator = createTranslator()
        const failure = new Error('observer failed')
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            translator.on(WorkerStatus.Ready, { handler: () => Promise.reject(failure) })
            const load = translator.init()
            workerOf(translator).emit(ready)
            await expect(load).resolves.toEqual(ready)
            expect(log).toHaveBeenCalledExactlyOnceWith(failure)
        }
        finally {
            log.mockRestore()
            translator.terminate()
        }
    })

    it('keeps the other job and the model alive after a keyed error', async () => {
        const remover = new RemoveBackground()
        const worker = workerOf(remover)
        const a = remover.predict('a')
        const b = remover.predict('b', { type: 'image/webp' })
        worker.emit(ready)
        await Promise.resolve()
        const [, first, second] = worker.messages
        expect(second.config.type).toBe('image/webp')
        expect(second.url).toBe(new URL('b', document.baseURI).href)
        worker.emit({ status: 'error', key: first.key, error: new Error('bad image') })
        await expect(a).rejects.toThrow('bad image')
        const output = new Blob(['image'])
        worker.emit({ status: 'result', key: second.key, output })
        await expect(b).resolves.toMatchObject({ key: second.key, output })
        expect(remover.ready).toBe(true)
    })

    it('never paints cancelled results even when encoding wins the race against the cancel message', async () => {
        const remover = new RemoveBackground()
        const worker = workerOf(remover)
        const canvas = document.createElement('canvas')
        const putImageData = vi.fn()
        const surface = { getContext: () => ({ putImageData }) }
        Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => surface })
        const load = remover.init({ canvas })
        expect(worker.messages[0].canvas).toBeUndefined()
        worker.emit(ready)
        await load
        for (const timing of ['before', 'after']) {
            const controller = new AbortController()
            const job = remover.predict('photo', { signal: controller.signal })
            await Promise.resolve()
            const { key } = worker.messages.at(-1)
            if (timing === 'before') {
                controller.abort()
            }
            worker.emit({ status: 'result', key, output: new Blob(['image']), pixels: { width: 1, height: 1 } })
            controller.abort()
            await expect(job).rejects.toMatchObject(aborted)
        }
        expect(putImageData).not.toHaveBeenCalled()
        remover.terminate()
    })

    it('retains the original canvas on retry and rejects another target', async () => {
        const remover = new RemoveBackground()
        const worker = workerOf(remover)
        const canvas = document.createElement('canvas')
        const transfer = vi.fn(() => ({}))
        Object.defineProperty(canvas, 'transferControlToOffscreen', { value: transfer })
        const first = remover.init({ canvas })
        worker.emit({ status: 'error', error: new Error('load failed') })
        await expect(first).rejects.toThrow('load failed')
        const retry = remover.init({ canvas })
        worker.emit(ready)
        await retry
        expect(transfer).toHaveBeenCalledOnce()
        expect(worker.messages[1].canvas).toBeUndefined()
        await expect(remover.init({ canvas: document.createElement('canvas') })).rejects.toMatchObject({ name: 'InvalidStateError' })
    })

    it.each(['error', 'messageerror'])('closes the instance on a worker %s', async (type) => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const task = translator.init()
        worker.dispatchEvent(type === 'error' ? new ErrorEvent(type, { message: 'crash' }) : new MessageEvent(type))
        await expect(task).rejects.toBeDefined()
        await expect(translator.init()).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('settles pending jobs, resets readiness and ignores late messages on disposal', async () => {
        const translator = createTranslator()
        const worker = workerOf(translator)
        const task = translator.translate('one', languages)
        worker.emit(ready)
        await Promise.resolve()
        const handler = vi.fn()
        translator.on(WorkerStatus.Ready, { handler })
        translator.teminate()
        translator.terminate()
        await expect(task).rejects.toMatchObject({ name: 'InvalidStateError' })
        worker.emit(ready)
        expect(handler).not.toHaveBeenCalled()
        expect(translator.ready).toBe(false)
        expect(worker.terminate).toHaveBeenCalledOnce()
    })
})
