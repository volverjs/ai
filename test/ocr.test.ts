import type { OcrLanguage, OcrLayout, OcrOptions, OcrResult } from '../src'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useOcrReview } from '../docs/composables/useOcrReview'
import { MAX_IMAGE_BYTES, Ocr, ocrAssets } from '../src'
import { useOcr } from '../src/vue'
import { captureWorkers } from './controlledWorker'

const image = new File(['image'], 'photo.png', { type: 'image/png' })
const ready = { status: 'ready' }
const output: OcrResult = { language: 'it', rotation: 0, text: 'Lunedì\n9:30', confidence: 90, words: [], width: 160, height: 90 }
const aborted = { name: 'AbortError' }

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it('only starts a worker on demand, shares initialization and keeps caller aborts independent', async () => {
    const workers = captureWorkers()
    const reader = new Ocr({ language: 'it', assetBaseUrl: '/ocr' })
    expect(workers).toHaveLength(0)
    const controller = new AbortController()
    const first = reader.init({ signal: controller.signal })
    const progress = vi.fn()
    const second = reader.recognize(image, { onProgress: progress })
    expect(workers).toHaveLength(1)
    const [worker] = workers
    expect(worker.messages).toEqual([{ action: 'init', options: { language: 'it', assetBaseUrl: `${location.origin}/ocr/` } }])
    controller.abort()
    await expect(first).rejects.toMatchObject(aborted)
    worker.emit({ status: 'progress', file: ocrAssets.it.file, progress: 50 })
    expect(progress).toHaveBeenCalledOnce()
    worker.emit(ready)
    await Promise.resolve()
    const { key } = worker.messages[1]
    expect(worker.messages[1]).toEqual({ action: 'recognize', image, layout: 'block', rotation: 0, key })
    worker.emit({ status: 'result', key, output })
    await expect(second).resolves.toMatchObject({ output, key })
    reader.terminate()
    expect(worker.terminate).toHaveBeenCalledOnce()
})

it('rejects invalid language, asset roots, URLs, files, layouts and pre-aborts before loading', async () => {
    const workers = captureWorkers()
    for (const language of ['fr', 'constructor', '../it']) {
        expect(() => new Ocr({ language: language as OcrLanguage })).toThrow(RangeError)
    }
    for (const assetBaseUrl of ['', 'file:///data', 'https://me:pass@example.org', '/assets?query', '/assets#fragment']) {
        expect(() => new Ocr({ language: 'en', assetBaseUrl })).toThrow(TypeError)
    }
    const reader = new Ocr({ language: 'en' })
    await expect(reader.recognize('https://example.org' as unknown as Blob)).rejects.toThrow(TypeError)
    await expect(reader.recognize(new Blob(['svg'], { type: 'image/svg+xml' }))).rejects.toMatchObject({ name: 'TypeError', code: 'ERR_AI_IMAGE_INVALID' })
    await expect(reader.recognize(new Blob([], { type: 'image/png' }))).rejects.toMatchObject({ name: 'RangeError', code: 'ERR_AI_IMAGE_INVALID' })
    const oversized = new Blob(['x'], { type: 'image/jpeg' })
    Object.defineProperty(oversized, 'size', { value: MAX_IMAGE_BYTES + 1 })
    await expect(reader.recognize(oversized)).rejects.toThrow(RangeError)
    await expect(reader.recognize(image, { layout: 'invalid' as OcrLayout })).rejects.toThrow(RangeError)
    // @ts-expect-error Only quarter turns are supported.
    await expect(reader.recognize(image, { rotation: 45 })).rejects.toThrow(RangeError)
    await expect(reader.recognize(image, { signal: AbortSignal.abort() })).rejects.toMatchObject(aborted)
    expect(workers).toHaveLength(0)
})

it('retries a failed download, ignores stale results and rejects work on termination', async () => {
    const workers = captureWorkers()
    const reader = new Ocr({ language: 'it' })
    const load = reader.init()
    const [worker] = workers
    worker.emit({ status: 'error', error: new Error('network') })
    await expect(load).rejects.toThrow('network')
    const retry = reader.init()
    worker.emit(ready)
    await retry
    expect(workers).toHaveLength(1)
    const controller = new AbortController()
    const a = reader.recognize(image, { signal: controller.signal })
    const b = reader.recognize(image, { layout: 'line' })
    await Promise.resolve()
    const [, , first, second] = worker.messages
    controller.abort()
    await expect(a).rejects.toMatchObject(aborted)
    expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key: first.key })
    expect(second.layout).toBe('line')
    worker.emit({ status: 'result', key: first.key, output })
    reader.terminate()
    await expect(b).rejects.toMatchObject({ name: 'InvalidStateError' })
    await expect(reader.recognize(image)).rejects.toMatchObject({ name: 'InvalidStateError' })
})

it('keeps the image code on the Vue error ref and clears it on a successful retry', async () => {
    const workers = captureWorkers()
    const scope = effectScope()
    const reader = scope.run(() => useOcr({ language: 'it' }))!
    try {
        const failed = reader.recognize(image)
        const [worker] = workers
        worker.emit(ready)
        await Promise.resolve()
        worker.emit({ status: 'error', key: worker.messages[1].key, error: new RangeError('Too wide'), code: 'ERR_AI_IMAGE_LIMIT' })
        expect(await failed).toBeUndefined()
        expect(reader.error.value).toMatchObject({ code: 'ERR_AI_IMAGE_LIMIT' })
        const retry = reader.recognize(image)
        await Promise.resolve()
        worker.emit({ status: 'result', key: worker.messages[2].key, output })
        expect(await retry).toEqual(output)
        expect(reader.error.value).toBeUndefined()
    }
    finally {
        scope.stop()
    }
})

it('pools OCR by language and asset root, not by result or Vue scope', async () => {
    const workers = captureWorkers()
    const session = (options: OcrOptions) => {
        const scope = effectScope()
        return { scope, ...scope.run(() => useOcr({ ...options, global: true }))! }
    }
    const a = session({ language: 'it' })
    const b = session({ language: 'it' })
    const c = session({ language: 'en' })
    const d = session({ language: 'it', assetBaseUrl: '/mirror' })
    expect(a).not.toHaveProperty('worker')
    expect(a).not.toHaveProperty('terminate')
    const left = a.recognize(image)
    const right = b.recognize(image)
    const other = [c.init().promise, d.init().promise]
    expect(workers).toHaveLength(3)
    for (const worker of workers) {
        worker.emit(ready)
    }
    await Promise.all(other)
    const [shared] = workers
    const [, first, second] = shared.messages
    a.scope.stop()
    expect(shared.messages.at(-1)).toEqual({ action: 'cancel', key: first.key })
    shared.emit({ status: 'result', key: second.key, output })
    expect(await left).toBeUndefined()
    expect(await right).toEqual(output)
    expect(a.result.value).toBeUndefined()
    expect(b.result.value).toEqual(output)
    expect(shared.terminate).not.toHaveBeenCalled()
    await a.recognize(image)
    expect(shared.messages).toHaveLength(4)
    for (const { scope } of [b, c, d]) {
        scope.stop()
    }
    for (const worker of workers) {
        expect(worker.terminate).toHaveBeenCalledOnce()
    }
})

it('never restarts the OCR playground from a retained callback after scope disposal', async () => {
    const workers = captureWorkers()
    const scope = effectScope()
    const review = scope.run(useOcrReview)!
    review.image.value = image
    scope.stop()
    const late = review.recognize()
    review.cancel()
    await late
    expect(workers).toHaveLength(0)
    expect(review.image.value).toBeUndefined()
})

it('exports only a reviewed draft and invalidates URLs and pending clipboard feedback on edits', async () => {
    const workers = captureWorkers()
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const pending = Promise.withResolvers<void>()
    const write = vi.fn().mockReturnValueOnce(pending.promise)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    const scope = effectScope()
    const review = scope.run(useOcrReview)!
    review.image.value = image
    expect(workers).toHaveLength(0)
    const job = review.recognize()
    const [worker] = workers
    worker.emit(ready)
    await Promise.resolve()
    await Promise.resolve()
    worker.emit({ status: 'result', key: worker.messages[1].key, output })
    await job
    expect(worker.terminate).toHaveBeenCalledOnce()
    expect(review.source.value).toBeUndefined()
    await review.copy()
    expect(write).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
    review.approve()
    const copy = review.copy()
    expect(write).toHaveBeenCalledWith(output.text)
    review.draft.value = 'Corrected'
    expect(review.approved.value).toBe(false)
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:first')
    pending.resolve()
    await copy
    expect(review.clipboard.value).toBe('')
    review.approve()
    const saved = create.mock.calls[1][0]
    expect(saved instanceof Blob && await saved.text()).toBe('Corrected')
    expect(review.source.value).toEqual({ language: 'it', text: 'Corrected' })
    const retry = review.recognize()
    review.cancel()
    await retry
    expect(review.exportUrl.value).toBe('blob:second')
    review.rotate()
    expect(review.rotation.value).toBe(90)
    expect(review.approved.value).toBe(false)
    expect(review.draft.value).toBe('Corrected')
    review.image.value = undefined
    expect(review.rotation.value).toBe(0)
    expect(review.draft.value).toBe('')
    expect(review.exportUrl.value).toBe('')
    expect(revoke).toHaveBeenLastCalledWith('blob:second')
    scope.stop()
})
