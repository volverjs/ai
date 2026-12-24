import type { PageCommand, PageReply } from '../src/documents/stream'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { DocumentReader, MAX_PDF_BYTES } from '../src/documents'
import { PageReader } from '../src/documents/stream'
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
