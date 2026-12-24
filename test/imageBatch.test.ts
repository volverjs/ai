import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { MAX_IMAGE_BYTES, RemoveBackground } from '../src'
import { useRemoveBackground } from '../src/vue'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const ready = { status: 'ready' }
const output = new Blob(['result'])

afterEach(() => vi.restoreAllMocks())

it('pulls one file at a time, never claims a canvas and closes the source on early exit', async () => {
    const remover = new RemoveBackground()
    const worker = workerOf(remover)
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:owned')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const closed = vi.fn()
    const pulled = vi.fn()
    function* photos() {
        try {
            pulled()
            yield new File(['input'], 'first.png')
            pulled()
            yield 'blob:borrowed'
            pulled()
            yield 'unused.jpg'
        }
        finally {
            closed()
        }
    }
    const options = { type: 'image/webp' as const, quality: 0.8, refineEdges: true }
    const batch = remover.predictBatch(photos(), options)
    expect(worker.messages).toEqual([])
    expect(pulled).not.toHaveBeenCalled()
    const first = batch.next()
    expect(pulled).toHaveBeenCalledOnce()
    worker.emit(ready)
    await Promise.resolve()
    const request = worker.messages[1]
    expect(request).toMatchObject({ render: false, url: 'blob:owned', config: { type: 'image/webp', quality: 0.8, refineEdges: true } })
    options.refineEdges = false
    worker.emit({ status: 'result', key: request.key, output })
    await expect(first).resolves.toMatchObject({ done: false, value: { index: 0, output } })
    expect(pulled).toHaveBeenCalledOnce()
    expect(create).toHaveBeenCalledOnce()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:owned')
    worker.postMessage.mockImplementationOnce(({ key }) => {
        worker.emit({ status: 'result', key, output })
    })
    for await (const item of batch) {
        expect(item).toMatchObject({ index: 1, output })
        if (item.index === 1) {
            break
        }
    }
    expect(closed).toHaveBeenCalledOnce()
    expect(worker.messages).toHaveLength(3)
    expect(worker.messages[2]).toMatchObject({ render: false, url: 'blob:borrowed', config: { refineEdges: true } })
    expect(pulled).toHaveBeenCalledTimes(2)
    expect(revoke).toHaveBeenCalledOnce()
    remover.terminate()
})

it('keeps the existing preview owner and rendering order independent from a batch', async () => {
    const remover = new RemoveBackground()
    const worker = workerOf(remover)
    const canvas = document.createElement('canvas')
    const putImageData = vi.fn()
    const target = { getContext: () => ({ putImageData }) }
    Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => target })
    const preview = remover.predict('preview', { canvas })
    const batch = remover.predictBatch(['photo'])
    const next = batch.next()
    worker.emit(ready)
    await Promise.resolve()
    const [, first, second] = worker.messages
    expect(first.render).toBe(true)
    expect(second.render).toBe(false)
    const pixels = { width: 10, height: 12 }
    worker.emit({ status: 'result', key: second.key, output, pixels })
    await next
    expect(putImageData).not.toHaveBeenCalled()
    worker.emit({ status: 'result', key: first.key, output, pixels })
    await preview
    expect(putImageData).toHaveBeenCalledExactlyOnceWith(pixels, 0, 0)
    expect((await batch.next()).done).toBe(true)
    remover.terminate()
})

it('retains the original signal at canvas commit even when the caller reuses the options object', async () => {
    const remover = new RemoveBackground()
    const worker = workerOf(remover)
    const canvas = document.createElement('canvas')
    const putImageData = vi.fn()
    Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => ({ getContext: () => ({ putImageData }) }) })
    const original = new AbortController()
    const options = { canvas, signal: original.signal }
    try {
        const task = remover.predict('photo', options)
        worker.emit(ready)
        await Promise.resolve()
        const { key } = worker.messages[1]
        options.signal = new AbortController().signal
        worker.emit({ status: 'result', key, output, pixels: { width: 1, height: 1 } })
        original.abort()
        await expect(task).rejects.toMatchObject({ name: 'AbortError' })
        expect(putImageData).not.toHaveBeenCalled()
    }
    finally {
        remover.terminate()
    }
})

it('rejects invalid batches and oversized local files without loading weights', async () => {
    const remover = new RemoveBackground()
    const worker = workerOf(remover)
    const controller = new AbortController()
    controller.abort()
    expect((await remover.predictBatch([]).next()).done).toBe(true)
    await expect(remover.predictBatch('photo.jpg').next()).rejects.toThrow('iterable')
    await expect(remover.predictBatch(['photo'], { signal: controller.signal }).next()).rejects.toMatchObject({ name: 'AbortError' })
    await expect(remover.predict('one.jpg', { refineEdges: 'false' as never })).rejects.toThrow('refineEdges')
    await expect(remover.predictBatch(['one.jpg'], { refineEdges: null as never }).next()).rejects.toThrow('refineEdges')
    await expect(remover.predict(new Blob())).rejects.toMatchObject({ name: 'RangeError', code: 'ERR_AI_IMAGE_INVALID' })
    const huge = new Blob(['x'])
    Object.defineProperty(huge, 'size', { value: MAX_IMAGE_BYTES + 1 })
    await expect(remover.predict(huge)).rejects.toMatchObject({ name: 'RangeError', code: 'ERR_AI_IMAGE_LIMIT' })
    expect(worker.messages).toEqual([])
    remover.terminate()
})

it.each(['init', 'image', 'cancel'])('releases the current file on %s failure and does not request another', async (failure) => {
    const remover = new RemoveBackground()
    const worker = workerOf(remover)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:one')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const controller = new AbortController()
    const batch = remover.predictBatch([new Blob(['x']), 'next'], { signal: controller.signal })
    const first = batch.next()
    if (failure === 'init') {
        worker.emit({ status: 'error', error: new Error('load') })
    }
    else {
        worker.emit(ready)
        await Promise.resolve()
        const { key } = worker.messages[1]
        if (failure === 'cancel') {
            controller.abort()
            expect(worker.messages[2]).toEqual({ action: 'cancel', key })
        }
        else {
            worker.emit({ status: 'error', key, error: new Error('decode') })
        }
    }
    await expect(first).rejects.toBeDefined()
    expect((await batch.next()).done).toBe(true)
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:one')
    expect(worker.messages.some(message => message.url?.endsWith('/next'))).toBe(false)
    remover.terminate()
})

it.each(['cancel', 'terminate'])('stops before pulling another input after %s between results', async (action) => {
    const remover = new RemoveBackground()
    const worker = workerOf(remover)
    const controller = new AbortController()
    const extra = vi.fn()
    function* photos() {
        yield 'one'
        extra()
        yield 'two'
    }
    const batch = remover.predictBatch(photos(), { signal: controller.signal })
    const first = batch.next()
    worker.emit(ready)
    await Promise.resolve()
    worker.emit({ status: 'result', key: worker.messages[1].key, output })
    await first
    if (action === 'cancel') {
        controller.abort()
    }
    else {
        remover.terminate()
    }
    await expect(batch.next()).rejects.toMatchObject({ name: action === 'cancel' ? 'AbortError' : 'InvalidStateError' })
    expect(extra).not.toHaveBeenCalled()
    remover.terminate()
})

it('cancels only the disposed Vue scope on a shared worker', async () => {
    const a = effectScope()
    const b = effectScope()
    const first = a.run(() => useRemoveBackground({ global: true }))!
    const second = b.run(() => useRemoveBackground({ global: true }))!
    const worker = workerOf(first.backgroundRemover)
    const left = first.predictBatch(['one'], { refineEdges: true }).next()
    const right = second.predictBatch(['two']).next()
    worker.emit(ready)
    await Promise.resolve()
    const [, one, two] = worker.messages
    expect(one.config.refineEdges).toBe(true)
    expect(two.config.refineEdges).toBeUndefined()
    a.stop()
    await expect(left).rejects.toMatchObject({ name: 'AbortError' })
    expect(worker.messages[3]).toEqual({ action: 'cancel', key: one.key })
    await expect(first.predictBatch(['late']).next()).rejects.toMatchObject({ name: 'AbortError' })
    expect(worker.terminate).not.toHaveBeenCalled()
    worker.emit({ status: 'result', key: two.key, output })
    await expect(right).resolves.toMatchObject({ value: { index: 0, output } })
    b.stop()
    expect(worker.terminate).toHaveBeenCalledOnce()
})
