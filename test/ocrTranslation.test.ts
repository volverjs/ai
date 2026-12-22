import type { OcrLanguage } from '../src'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useOcrTranslation } from '../docs/composables/useOcrTranslation'
import { resolveSourceLanguage, translateOcr, Translator, WorkerStatus } from '../src'
import { useOcrTranslator, useTranslator } from '../src/vue'
import { captureWorkers } from './controlledWorker'

const source = (text: string, language: OcrLanguage = 'it') => ({ language, text })
const result = (output: string) => ({ status: WorkerStatus.Result as const, output, key: 'job' })
const abortError = { name: 'AbortError' }

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe('reviewed OCR document translation', () => {
    it('translates prose in order, preserves literal tokens and layout, and deduplicates only within a run', async () => {
        const page = source('  Buongiorno!\r\n\r\nLunedì 9:30\tSKU AX-204  EUR 29,90\nBuongiorno!\nScrivi a help@example.org https://example.org/a\n')
        const translate = vi.fn(async (value: string) => {
            const words = new Map([['Buongiorno!', ' Good morning! '], ['Lunedì', 'Monday'], ['Scrivi a', 'Write\nto']])
            return result(words.get(value) ?? '')
        })
        const onSegment = vi.fn()
        const output = await translateOcr(page, { translate }, { to: 'en', onSegment })
        expect(output).toEqual({
            from: 'it',
            to: 'en',
            text: '  Good morning!\r\n\r\nMonday 9:30\tSKU AX-204  EUR 29,90\nGood morning!\nWrite to help@example.org https://example.org/a\n',
        })
        expect(translate.mock.calls.map(([input]) => input)).toEqual(['Buongiorno!', 'Lunedì', 'Scrivi a'])
        expect(onSegment.mock.calls).toEqual([[1, 4], [2, 4], [3, 4], [4, 4]])
        await translateOcr(page, { translate }, { to: 'en' })
        expect(translate).toHaveBeenCalledTimes(6)
    })

    it('submits consecutive sentences separately when an engine only returns the first sentence', async () => {
        const page = source('Good morning, how are you today? I am going for a walk in the park with my friends.\nOpen at 9:30.', 'en')
        const translate = vi.fn(async (value: string) => result(value.split('? ')[0]))
        const output = await translateOcr(page, { translate }, { to: 'it' })
        expect(output.text).toBe(page.text)
        expect(translate.mock.calls.map(([text]) => text)).toEqual([
            'Good morning, how are you today?',
            'I am going for a walk in the park with my friends.',
            'Open at',
        ])
    })

    it('splits long lines at word boundaries without trimming the document or losing content', async () => {
        const page = source(`  ${'lunedì '.repeat(190)}\n\t`)
        const translate = vi.fn(async (input: string) => result(input))
        const output = await translateOcr(page, { translate }, { to: 'en' })
        expect(output.text).toBe(page.text)
        expect(translate.mock.calls.every(([input]) => input.length <= 300 && input.endsWith('lunedì'))).toBe(true)
    })

    it('uses the confirmed source instead of the OCR dictionary and never takes ownership of a borrowed translator', async () => {
        const translate = vi.fn().mockResolvedValue(result('Orari'))
        const translator = { translate, terminate: vi.fn() }
        await expect(translateOcr(source('Hours'), translator, { from: 'en', to: 'it' })).resolves.toEqual({ from: 'en', to: 'it', text: 'Orari' })
        expect(translate).toHaveBeenCalledWith('Hours', expect.objectContaining({ from: 'en', to: 'it' }))
        expect(translator.terminate).not.toHaveBeenCalled()
    })

    it('refuses oversized or empty prose, unsupported directions and pre-aborts before loading', async () => {
        const [model, to] = ['Xenova/opus-mt-en-it', 'en']
        const workers = captureWorkers()
        const translator = new Translator({ model })
        for (const text of ['SKU AX-204\nEUR 29,90', '  ', 'a'.repeat(301), 'a\n'.repeat(257), 'a '.repeat(16385)]) {
            await expect(translateOcr(source(text), translator, { to })).rejects.toThrow(RangeError)
        }
        await expect(translateOcr(source('Ciao'), translator, { to: 'it' })).rejects.toThrow('different')
        await expect(translateOcr(source('Ciao'), translator, { to })).rejects.toThrow('does not match')
        await expect(translateOcr(source('Ciao'), translator, { to, signal: AbortSignal.abort() })).rejects.toMatchObject(abortError)
        expect(workers[0].messages).toEqual([])
        translator.terminate()
    })

    it('rejects empty translations and stops on a synchronous abort, even on a cached segment', async () => {
        const translate = vi.fn().mockResolvedValueOnce(result('\n ')).mockResolvedValue(result('Hello'))
        const page = source('Ciao\nCiao\nGrazie')
        await expect(translateOcr(page, { translate }, { to: 'en' })).rejects.toThrow('Empty translation')
        const controller = new AbortController()
        const onSegment = vi.fn((done: number) => {
            if (done === 2) {
                controller.abort()
            }
        })
        await expect(translateOcr(page, { translate }, { to: 'en', signal: controller.signal, onSegment })).rejects.toMatchObject(abortError)
        expect(onSegment).toHaveBeenCalledTimes(2)
        expect(translate).toHaveBeenCalledTimes(2)
    })

    it('validates detection before choosing a direction, independently from the OCR dictionary', () => {
        const en = { detectedLanguage: 'en-gb', confidence: 0.9 }
        expect(resolveSourceLanguage([en])).toBe('en-GB')
        expect(() => resolveSourceLanguage([])).toThrow('Uncertain')
        expect(() => resolveSourceLanguage([en, { detectedLanguage: 'it', confidence: 0.87 }])).toThrow('Uncertain')
        expect(() => resolveSourceLanguage([{ detectedLanguage: 'und', confidence: 1 }])).toThrow('specific')
    })
})

it('keeps Vue translation explicit, cancels superseded documents and does not terminate a peer', async () => {
    const workers = captureWorkers()
    const a = effectScope()
    const b = effectScope()
    const options = { to: 'en', model: 'Xenova/opus-mt-it-en', global: true }
    const left = a.run(() => useOcrTranslator(options))!
    const right = b.run(() => useOcrTranslator(options))!
    const [worker] = workers
    expect(workers).toHaveLength(1)
    expect(worker.messages).toEqual([])
    expect(left).not.toHaveProperty('translator')
    const old = left.translate(source('Prima'))
    worker.emit({ status: 'ready' })
    await Promise.resolve()
    const first = worker.messages[1]
    const newer = left.translate(source('Dopo'))
    const peer = right.translate(source('Grazie'))
    await Promise.resolve()
    expect(worker.messages[2]).toEqual({ action: 'cancel', key: first.key })
    const [, , , second, third] = worker.messages
    worker.emit({ ...result('First'), key: first.key })
    expect(await old).toBeUndefined()
    expect(left.result.value).toBeUndefined()
    a.stop()
    expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key: second.key })
    expect(await newer).toBeUndefined()
    await left.translate(source('Late'))
    expect(worker.messages).toHaveLength(6)
    expect(worker.terminate).not.toHaveBeenCalled()
    worker.emit({ ...result('Thanks'), key: third.key })
    await peer
    expect(right.result.value).toEqual({ text: 'Thanks', from: 'it', to: 'en' })
    b.stop()
    expect(worker.terminate).toHaveBeenCalledOnce()
})

it('keeps global OCR text out of the public translator worker and survives its termination', async () => {
    const workers = captureWorkers()
    const scope = effectScope()
    const options = { to: 'en', model: 'Xenova/opus-mt-it-en', global: true }
    const plain = scope.run(() => useTranslator(options))!
    const reader = scope.run(() => useOcrTranslator(options))!
    try {
        expect(reader).not.toHaveProperty('translator')
        expect(workers).toHaveLength(2)
        const task = reader.translate(source('Riservato'))
        workers[1].emit({ status: 'ready' })
        await Promise.resolve()
        expect(workers[0].messages).toEqual([])
        plain.translator.terminate()
        workers[1].emit({ ...result('Private'), key: workers[1].messages[1].key })
        await expect(task).resolves.toMatchObject({ text: 'Private' })
    }
    finally {
        scope.stop()
    }
})

const setup = () => {
    const workers = captureWorkers()
    const approved = ref<ReturnType<typeof source>>()
    const reading = ref(false)
    const scope = effectScope()
    const image = ref<Blob>()
    const ui = scope.run(() => useOcrTranslation(approved, reading, image))!
    return { ui, approved, reading, image, workers, scope }
}

describe('reviewed translations', () => {
    it('keeps a confirmed direction and its glossary on reapproval, but not a stale translation or export', async () => {
        const { ui, approved, workers, scope } = setup()
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:old')
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
        try {
            approved.value = source('Good morning')
            ui.from.value = 'en'
            ui.glossary.text.value = 'Good morning = Buongiorno'
            ui.glossary.calendar.value = false
            await ui.translate('opus')
            expect(ui.draft.value).toBe('Buongiorno')
            ui.approve()
            approved.value = undefined
            expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:old')
            expect(ui.draft.value).toBe('')
            approved.value = source('Good morning!')
            expect(ui.from.value).toBe('en')
            expect(ui.glossary.text.value).toBe('Good morning = Buongiorno')
            expect(ui.glossary.calendar.value).toBe(false)
            expect(ui.approved.value).toBe(false)
            expect(workers[0].messages).toEqual([])
            await ui.translate('opus')
            expect(ui.draft.value).toBe('Buongiorno!')
            ui.from.value = 'it'
            expect(ui.glossary.text.value).toBe('')
            expect(ui.glossary.calendar.value).toBe(true)
        }
        finally {
            scope.stop()
        }
    })

    it('takes the OCR hint again for a new image and releases the previous direction only when it changes', async () => {
        const { ui, approved, image, workers, scope } = setup()
        try {
            image.value = new Blob(['first'])
            approved.value = source('Hello')
            ui.from.value = 'en'
            ui.glossary.text.value = 'Thanks = Grazie'
            const job = ui.translate('opus')
            const [worker] = workers
            worker.emit({ status: 'ready' })
            await Promise.resolve()
            worker.emit({ ...result('Ciao'), key: worker.messages[1].key })
            await job
            approved.value = undefined
            approved.value = source('Hello!')
            expect(ui.warm.value).toBe(true)
            expect(worker.terminate).not.toHaveBeenCalled()
            approved.value = undefined
            image.value = new Blob(['second'])
            approved.value = source('Buongiorno')
            expect(ui.from.value).toBe('it')
            expect(ui.glossary.text.value).toBe('')
            expect(worker.terminate).toHaveBeenCalledOnce()
        }
        finally {
            scope.stop()
        }
    })

    it('waits for source approval and a second action before using only the selected OPUS direction', async () => {
        vi.stubGlobal('Translator', undefined)
        const { ui, approved, workers, scope } = setup()
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
        vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:translation')
        try {
            await ui.translate('opus')
            approved.value = source('Open at 9:30', 'en')
            await ui.translate('native')
            expect(workers).toHaveLength(0)
            expect(ui.from.value).toBe('en')
            const pending = ui.translate('opus')
            const [worker] = workers
            expect(worker.messages[0]).toMatchObject({ action: 'init', model: 'Xenova/opus-mt-en-it' })
            worker.emit({ status: 'ready' })
            await Promise.resolve()
            expect(worker.messages[1].text).toBe('Open at')
            worker.emit({ ...result('Aperto alle'), key: worker.messages[1].key })
            await pending
            expect(ui.draft.value).toBe('Aperto alle 9:30')
            expect(worker.terminate).not.toHaveBeenCalled()
            expect(ui.warm.value).toBe(true)
            expect(ui.approved.value).toBe(false)
            ui.draft.value = 'Apre alle 9:30'
            ui.approve()
            expect(ui.approved.value).toBe(true)
            const retry = ui.translate('opus')
            ui.cancel()
            await retry
            expect(ui.draft.value).toBe('Apre alle 9:30')
            expect(ui.exportUrl.value).toBe('blob:translation')
            approved.value = undefined
            expect(ui.exportUrl.value).toBe('')
            expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:translation')
            expect(ui.draft.value).toBe('')
        }
        finally {
            scope.stop()
        }
    })

    it.each(['timeout', 'direction', 'manual', 'hide', 'scope'])('reuses one OPUS worker across readings and releases on %s', async (reason) => {
        vi.stubGlobal('Translator', undefined)
        vi.useFakeTimers()
        const { ui, approved, workers, scope, reading } = setup()
        try {
            approved.value = source('Ciao')
            const first = ui.translate('opus')
            const [worker] = workers
            worker.emit({ status: 'ready' })
            await Promise.resolve()
            worker.emit({ ...result('Hello'), key: worker.messages[1].key })
            await first
            expect(ui.warm.value).toBe(true)
            vi.advanceTimersByTime(45000)
            reading.value = true
            approved.value = undefined
            expect(ui.draft.value).toBe('')
            reading.value = false
            approved.value = source('Grazie')
            const second = ui.translate('opus')
            await Promise.resolve()
            vi.advanceTimersByTime(20000)
            expect(worker.terminate).not.toHaveBeenCalled()
            expect(workers).toHaveLength(1)
            expect(worker.messages.map(message => message.action)).toEqual(['init', 'translate', 'translate'])
            worker.emit({ ...result('Thank you'), key: worker.messages[2].key })
            await second
            expect(ui.draft.value).toBe('Thank you')
            vi.advanceTimersByTime(59999)
            expect(ui.warm.value).toBe(true)
            if (reason === 'timeout') {
                vi.advanceTimersByTime(1)
            }
            else if (reason === 'direction') {
                ui.from.value = 'en'
            }
            else if (reason === 'hide') {
                vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
                document.dispatchEvent(new Event('visibilitychange'))
            }
            else if (reason === 'manual') {
                ui.close()
            }
            else {
                scope.stop()
            }
            expect(worker.terminate).toHaveBeenCalledOnce()
            expect(ui.warm.value).toBe(false)
            expect(ui.draft.value).toBe(reason === 'direction' ? '' : 'Thank you')
        }
        finally {
            scope.stop()
            vi.useRealTimers()
        }
    })

    it('cancels work on edits, orientation changes, new OCR runs and scope disposal without publishing stale translations', async () => {
        vi.stubGlobal('Translator', undefined)
        const { ui, approved, workers, scope, reading } = setup()
        approved.value = source('Ciao\nGrazie')
        const first = ui.translate('opus')
        workers[0].emit({ status: 'ready' })
        await Promise.resolve()
        const { key } = workers[0].messages[1]
        approved.value = undefined
        expect(workers[0].messages.at(-1)).toEqual({ action: 'cancel', key })
        approved.value = source('Nuovo testo')
        const second = ui.translate('opus')
        workers[0].emit({ ...result('Hello'), key })
        await first
        expect(ui.busy.value).toBe(true)
        expect(ui.draft.value).toBe('')
        reading.value = true
        await second
        expect(ui.busy.value).toBe(false)
        await ui.translate('opus')
        expect(workers).toHaveLength(2)
        reading.value = false
        const third = ui.translate('opus')
        scope.stop()
        await third
        for (const worker of workers) {
            expect(worker.terminate).toHaveBeenCalledOnce()
        }
        expect(ui.error.value).toBe('')
    })

    it('keeps a late edit to a translation draft when a retry completes', async () => {
        const { ui, approved, workers, scope } = setup()
        try {
            approved.value = source('Ciao')
            const first = ui.translate('opus')
            const [worker] = workers
            worker.emit({ status: 'ready' })
            await Promise.resolve()
            worker.emit({ ...result('Hello'), key: worker.messages[1].key })
            await first
            const retry = ui.translate('opus')
            await Promise.resolve()
            ui.draft.value = 'Edited locally'
            worker.emit({ ...result('Hi'), key: worker.messages[2].key })
            await retry
            expect(ui.draft.value).toBe('Edited locally')
            expect(ui.busy.value).toBe(false)
        }
        finally {
            scope.stop()
        }
    })

    it('does not publish segment progress after cancellation during delivery', async () => {
        const { ui, approved, workers, scope } = setup()
        try {
            approved.value = source('Ciao\nGrazie')
            const task = ui.translate('opus')
            const [worker] = workers
            worker.emit({ status: 'ready' })
            await Promise.resolve()
            worker.emit({ ...result('Hello'), key: worker.messages[1].key })
            ui.cancel()
            await task
            expect(ui.status.value).toBe('')
            expect(ui.draft.value).toBe('')
            expect(worker.messages.filter(message => message.action === 'translate')).toHaveLength(1)
        }
        finally {
            scope.stop()
        }
    })

    it('does not open a new OPUS worker from a disposed review', async () => {
        const { ui, approved, workers, scope } = setup()
        approved.value = source('Documento')
        scope.stop()
        const task = ui.translate('opus')
        ui.close()
        await task
        expect(workers).toHaveLength(0)
    })

    it('ignores a late capability probe and never falls back from the native translator without a new action', async () => {
        const old = Promise.withResolvers<string>()
        const availability = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue('downloadable')
        const translate = vi.fn().mockResolvedValueOnce('Ciao').mockRejectedValueOnce(new Error('interrupted'))
        const destroy = vi.fn()
        const create = vi.fn().mockResolvedValue({ translate, destroy })
        vi.stubGlobal('Translator', { availability, create })
        const { ui, approved, workers, scope } = setup()
        try {
            approved.value = source('Hello\nThanks')
            ui.from.value = 'en'
            await vi.waitFor(() => expect(ui.native.value).toBe('download'))
            old.resolve('unavailable')
            await Promise.resolve()
            expect(ui.canUseNative.value).toBe(true)
            expect(create).not.toHaveBeenCalled()
            await ui.translate('native')
            expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'it' }))
            expect(ui.error.value).toBe('interrupted')
            expect(ui.draft.value).toBe('')
            expect(approved.value.text).toBe('Hello\nThanks')
            expect(workers).toHaveLength(0)
            expect(destroy).toHaveBeenCalledOnce()
        }
        finally {
            scope.stop()
        }
    })
})
