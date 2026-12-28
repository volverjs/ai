import type { PageCommand, PageReply } from '../src/documents/stream'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { DocumentReader, MAX_PDF_BYTES } from '../src/documents'
import { copyPdf, PageReader } from '../src/documents/stream'
import { useDocumentReader } from '../src/vue/useDocumentReader'

const input = new TextEncoder().encode('%PDF-1.4')
const result = { number: 1, pageCount: 2, source: 'native', width: 300, height: 600, blocks: [], text: 'Example' } as const
const harness = (startupError?: Error) => {
    const close = vi.fn()
    const sent: PageCommand[] = []
    let receive: (message: PageReply) => void
    let fail: () => void
    class Reader extends PageReader<Uint8Array> {
        constructor() {
            super({ timeoutMs: 100 }, (reply, stop) => {
                if (startupError) {
                    throw startupError
                }
                receive = reply
                fail = stop
                return { send: message => sent.push(message), close }
            })
        }

        protected snapshot(bytes: Uint8Array) { return bytes.slice() }
    }
    return { reader: new Reader(), close, sent, fail: () => fail(), reply: (number: number) => receive({ result: { ...result, blocks: [], number } }) }
}

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

it('validates input and OCR consent before launching a parser', async () => {
    expect(() => new DocumentReader({ ocr: 'auto' })).toThrow(RangeError)
    expect(() => new DocumentReader({ timeoutMs: 0 })).toThrow(RangeError)
    expect(() => new DocumentReader({ assetBaseUrl: 'file:///tmp/' })).toThrow(TypeError)
    const reader = new DocumentReader()
    for (const invalid of ['url', new Uint8Array(MAX_PDF_BYTES + 1), new Blob(['not a PDF'])]) {
        await expect(reader.read(invalid as never).next()).rejects.toMatchObject({ code: 'input' })
    }
    await expect(reader.read(input, { page: 0 }).next()).rejects.toThrow(RangeError)
    await expect(reader.read(input, { signal: AbortSignal.abort() }).next()).rejects.toMatchObject({ name: 'AbortError' })
})

it('copies only the checked PDF view when shared memory grows', () => {
    const shared = new SharedArrayBuffer(input.length + 2, { maxByteLength: 100 })
    const view = new Uint8Array(shared, 2)
    view.set(input)
    Object.defineProperty(view, 'byteLength', {
        get() {
            const length = view.length
            shared.grow(100)
            return length
        },
    })
    const copy = copyPdf(view)
    view.fill(0)
    expect(copy).toEqual(input)
    expect(copy.buffer.byteLength).toBe(input.length)
})

it('checks field settings before opening, snapshots the rules and releases the reader on abort', async () => {
    vi.useFakeTimers()
    const { reader, sent, close, reply } = harness()
    await expect(reader.readFields(input, { documentId: 'v1', kinds: [] })).rejects.toThrow(TypeError)
    expect(sent).toHaveLength(0)
    const controller = new AbortController()
    const pending = reader.readFields(input, { documentId: 'v1', signal: controller.signal, onProgress: () => controller.abort() })
    await vi.advanceTimersByTimeAsync(0)
    reply(1)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(close).toHaveBeenCalledOnce()
    const identifierLabels = ['lot']
    const progress: number[] = []
    const read = vi.spyOn(reader, 'read').mockImplementation(async function* () {
        yield { ...result, blocks: [], text: 'Lot: RX-01' }
        yield { ...result, blocks: [], number: 2, text: 'Lot: RX-02' }
    })
    const retry = reader.readFields(input, {
        documentId: 'v1',
        identifierLabels,
        onProgress: async (page) => {
            progress.push(page)
        },
    })
    identifierLabels[0] = 'other'
    expect((await retry).map(row => row.text)).toEqual(['RX-01', 'RX-02'])
    expect(progress).toEqual([1, 2])
    read.mockImplementation(async function* () {
        yield { ...result, blocks: [], text: 'ID: A-1' }
        yield { ...result, blocks: [], number: 2, text: '2024-01-01\n'.repeat(1001) }
    })
    await expect(reader.readFields(input, { documentId: 'v1' })).rejects.toMatchObject({ code: 'limit', page: 2 })
})

it('enforces the whole-document field limit before progress and never returns a truncated batch', async () => {
    const { reader } = harness()
    const progress = vi.fn()
    const fullPage = 'ID: A-1\n'.repeat(1000)
    vi.spyOn(reader, 'read').mockImplementation(async function* () {
        for (let number = 1; number <= 11; number++) {
            yield { ...result, blocks: [], number, pageCount: 11, text: number === 11 ? 'ID: B-2' : fullPage }
        }
    })
    await expect(reader.readFields(input, { documentId: 'v1', onProgress: progress })).rejects.toMatchObject({ code: 'limit', page: 11 })
    expect(progress).toHaveBeenLastCalledWith(10, 11)
    expect(progress).toHaveBeenCalledTimes(10)
})

it('collects a complete document in one session without asking for previews', async () => {
    const { reader, sent, close, reply } = harness()
    vi.useFakeTimers()
    const pending = reader.readPassages(input, { documentId: 'v1' })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
    reply(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(2)
    reply(2)
    expect((await pending).map(hit => hit.page)).toEqual([1, 2])
    expect(sent.map(message => message.preview)).toEqual([false, false])
    expect(close).toHaveBeenCalledOnce()
})

it('waits for asynchronous progress and stops at the first rejection without publishing a partial document', async () => {
    vi.useFakeTimers()
    const { reader, sent, close, reply } = harness()
    const progress = Promise.withResolvers<void>()
    const failure = new Error('progress failed')
    const pending = reader.readPassages(input, { documentId: 'v1', onProgress: () => progress.promise })
    await vi.advanceTimersByTimeAsync(0)
    reply(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
    progress.reject(failure)
    await expect(pending).rejects.toBe(failure)
    expect(close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
})

it.each(['abort', 'terminate', 'timeout'])('interrupts a pending final progress callback on %s', async (action) => {
    vi.useFakeTimers()
    const { reader, reply, close } = harness()
    const controller = new AbortController()
    const progress = Promise.withResolvers<void>()
    const onProgress = vi.fn((page: number) => page === 2 ? progress.promise : undefined)
    const pending = reader.readPassages(input, { documentId: 'v1', signal: controller.signal, onProgress })
    await vi.advanceTimersByTimeAsync(0)
    reply(1)
    await vi.advanceTimersByTimeAsync(0)
    reply(2)
    await vi.advanceTimersByTimeAsync(0)
    expect(onProgress).toHaveBeenLastCalledWith(2, 2)
    expect(close).toHaveBeenCalledOnce()
    if (action === 'abort') {
        const reason = { stop: true }
        controller.abort(reason)
        await expect(pending).rejects.toBe(reason)
    }
    else if (action === 'terminate') {
        await reader.terminate()
        await expect(pending).rejects.toMatchObject({ name: 'InvalidStateError' })
    }
    else {
        vi.advanceTimersByTime(100)
        await expect(pending).rejects.toMatchObject({ code: 'timeout' })
    }
    progress.reject(new Error('late rejection'))
    expect(vi.getTimerCount()).toBe(0)
})

it('reports the page of an oversized grapheme without returning any earlier passages', async () => {
    const { reader } = harness()
    const onProgress = vi.fn()
    vi.spyOn(reader, 'read').mockImplementation(async function* () {
        yield { ...result, blocks: [] }
        yield { ...result, blocks: [], text: '👨🏿‍👩🏿‍👧🏿‍👦🏿', number: 2 }
    })
    await expect(reader.readPassages(input, { documentId: 'v1', maxLength: 16, onProgress })).rejects.toMatchObject({ code: 'limit', page: 2 })
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(1, 2)
})

it('rejects invalid passage options before opening a file and discards interrupted documents', async () => {
    const { reader, sent, close, reply, fail } = harness()
    await expect(reader.readPassages(input, { documentId: ' ' })).rejects.toThrow(TypeError)
    await expect(reader.readPassages(input, { documentId: 'id', maxLength: 0 })).rejects.toThrow(RangeError)
    expect(sent).toHaveLength(0)
    vi.useFakeTimers()
    const pending = reader.readPassages(input, { documentId: 'id' })
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(1)
    reply(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toHaveLength(2)
    fail()
    await expect(pending).rejects.toMatchObject({ code: 'stopped', page: 2 })
    expect(close).toHaveBeenCalledOnce()
})

it('honors cancellation during the last progress notification and bounds collected passages', async () => {
    const { reader } = harness()
    const controller = new AbortController()
    const abort = { stop: true }
    const read = vi.spyOn(reader, 'read').mockImplementation(async function* () {
        yield { ...result, blocks: [], pageCount: 1 }
    })
    await expect(reader.readPassages(input, { documentId: 'v1', signal: controller.signal, onProgress: () => controller.abort(abort) })).rejects.toBe(abort)
    read.mockImplementation(async function* () {
        yield { ...result, blocks: [], text: 'a\n\n'.repeat(10001) }
    })
    await expect(reader.readPassages(input, { documentId: 'v1' })).rejects.toMatchObject({ code: 'limit', page: 1 })
    read.mockImplementation(async function* () {
        for (let number = 1; number <= 11; number++) {
            yield { ...result, blocks: [], number, pageCount: 11, text: ' '.repeat(100000) }
        }
    })
    await expect(reader.readPassages(input, { documentId: 'v1' })).rejects.toMatchObject({ code: 'limit', page: 11 })
})

it('releases the reader on abort before a slow browser file finishes loading', async () => {
    vi.useFakeTimers()
    const file = new Blob([input])
    const held = Promise.withResolvers<ArrayBuffer>()
    vi.spyOn(file, 'arrayBuffer').mockReturnValue(held.promise)
    const reader = new DocumentReader()
    const controller = new AbortController()
    const reason = { cancelled: true }
    const result = reader.read(file, { signal: controller.signal }).next().catch(error => error)
    controller.abort(reason)
    await vi.advanceTimersByTimeAsync(0)
    const settled = await Promise.race([result, Promise.resolve('still waiting')])
    held.resolve(new ArrayBuffer(0))
    expect(settled).toBe(reason)
    await expect(reader.read(new Uint8Array()).next()).rejects.toMatchObject({ code: 'input' })
})

it('keeps file and process launch diagnostics out of public errors', async () => {
    const file = new Blob([input])
    vi.spyOn(file, 'arrayBuffer').mockRejectedValue(new Error('private file'))
    await expect(new DocumentReader().read(file).next()).rejects.toMatchObject({ code: 'input' })
    const { reader } = harness(new Error('private path'))
    await expect(reader.read(input, { page: 2 }).next()).rejects.toMatchObject({ code: 'stopped', page: 2 })
})

it('only requests another page on demand and frees a paused reader on idle timeout', async () => {
    vi.useFakeTimers()
    const { reader, sent, close, reply } = harness()
    const pages = reader.read(input)
    const first = pages.next()
    await Promise.resolve()
    reply(1)
    await first
    expect(sent).toHaveLength(1)
    await expect(reader.read(input).next()).rejects.toMatchObject({ code: 'busy' })
    await vi.advanceTimersByTimeAsync(100)
    expect(close).toHaveBeenCalledOnce()
    const other = reader.read(input, { page: 2 }).next()
    await Promise.resolve()
    await expect(pages.next()).rejects.toMatchObject({ code: 'timeout', page: undefined })
    expect(close).toHaveBeenCalledOnce()
    reply(2)
    await expect(other).resolves.toMatchObject({ value: { number: 2 } })
    expect(close).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
})

it.each(['abort', 'timeout', 'failure', 'terminate'])('stops active parsing on %s and ignores late replies', async (cause) => {
    vi.useFakeTimers()
    const { reader, close, reply, fail } = harness()
    const controller = new AbortController()
    const pending = reader.read(input, { signal: controller.signal }).next()
    await Promise.resolve()
    const reason = { message: 'cancelled' }
    if (cause === 'abort') {
        controller.abort(reason)
        await expect(pending).rejects.toBe(reason)
    }
    else if (cause === 'terminate') {
        await reader.terminate()
        await expect(pending).rejects.toMatchObject({ name: 'InvalidStateError' })
    }
    else if (cause === 'failure') {
        fail()
        await expect(pending).rejects.toMatchObject({ code: 'stopped' })
    }
    else {
        vi.advanceTimersByTime(100)
        await expect(pending).rejects.toMatchObject({ code: 'timeout', page: 1 })
    }
    reply(1)
    expect(close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
})

it('vue suppresses stale pages and cancels outstanding reads on scope disposal', async () => {
    const signals: AbortSignal[] = []
    const one = Promise.withResolvers<void>()
    vi.spyOn(DocumentReader.prototype, 'read').mockImplementation(async function* (_, { signal, page } = {}) {
        signals.push(signal!)
        if (page === 1) {
            await one.promise
        }
        yield { ...result, blocks: [], number: page! }
    })
    const scope = effectScope()
    const ui = scope.run(() => useDocumentReader())!
    const old = ui.read(input)
    await ui.read(input, { page: 2 })
    one.resolve()
    await old
    expect(signals[0].aborted).toBe(true)
    expect(ui.result.value?.number).toBe(2)
    const pending = ui.read(input)
    scope.stop()
    await pending
    expect(signals[2].aborted).toBe(true)
    expect(ui.result.value).toBeUndefined()
})
