import type { TranslationGlossary } from '../src'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useGlossary } from '../docs/composables/useGlossary'
import { useI18nSuggestions } from '../docs/composables/useI18nSuggestions'
import { compareLocales } from '../docs/utils/i18nCatalog'
import { createGlossary, translateOcr, Translator, WorkerStatus } from '../src'
import { useOcrTranslator, useTranslator } from '../src/vue'
import { captureWorkers } from './controlledWorker'

const italian = { from: 'it', to: 'en', model: 'Xenova/opus-mt-it-en' }
const en = { from: 'en', to: 'it', model: 'Xenova/opus-mt-en-it' }
const page = { language: 'it', text: 'Martedì 10:45\nCodice articolo AX-204\nMagazzino\tEUR 29,90' } as const
const terms = { 'Codice articolo': 'Item code', 'Magazzino': 'Warehouse' }

const browser = (translate = vi.fn(async (text: string) => `[${text}]`)) => {
    const destroy = vi.fn()
    const create = vi.fn().mockResolvedValue({ translate, destroy })
    vi.stubGlobal('Translator', { availability: async () => 'available', create })
    return { translate, create, destroy }
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('calendar labels', () => {
    it.each([
        [italian, 'Martedì 10:45', 'Tuesday 10:45'],
        [italian, '  martedì:\t09.30 ', '  Tuesday:\t09.30 '],
        [italian, 'MARTEDÌ', 'TUESDAY'],
        [italian, ' Lunedì 9:30\r\n\r\nMartedì 10:45\n', ' Monday 9:30\r\n\r\nTuesday 10:45\n'],
        [en, 'Tuesday 10:45', 'Martedì 10:45'],
        [italian, 'Gennaio 2027', 'January 2027'],
        [en, 'May 2027', 'Maggio 2027'],
        [{ ...en, from: 'en-GB', to: 'it-IT' }, 'Sunday', 'Domenica'],
        [{ from: 'eng_Latn', to: 'ita_Latn', model: 'Xenova/nllb-200-distilled-600M' }, 'September', 'Settembre'],
    ] as const)('handles $1 locally without a provider request', async (options, text, expected) => {
        const workers = captureWorkers()
        const translator = new Translator(options)
        const event = await translator.translate(text)
        expect(event).toEqual({ key: expect.any(String), status: WorkerStatus.Result, output: expected })
        expect(workers[0].messages).toEqual([])
        expect(translator.ready).toBe(false)
        translator.terminate()
    })

    it('does not split sentences, ambiguous English words or other language pairs', async () => {
        const { translate } = browser()
        const translator = new Translator({ from: 'en', to: 'it', provider: 'native' })
        const inputs = ['May', 'March', 'August', 'Tuesday meetings', 'Next Tuesday', 'Tuesday 25:61', 'Tuesday@example.org']
        for (const text of inputs) {
            expect((await translator.translate(text)).output).toBe(`[${text}]`)
        }
        await translator.translate('Tuesday', { calendarGlossary: false })
        translator.terminate()
        const french = new Translator({ from: 'en', to: 'fr', provider: 'native' })
        await french.translate('Tuesday')
        french.terminate()
        expect(translate.mock.calls.map(([text]) => text)).toEqual([...inputs, 'Tuesday', 'Tuesday'])
    })

    it('does not reject a long agenda or silently discard custom terms when calendar labels exceed the call limit', async () => {
        const { translate } = browser()
        const translator = new Translator({ from: 'it', to: 'en', provider: 'native' })
        const agenda = Array.from<string>({ length: 257 }).fill('Riunione').join('\nLunedì\n')
        try {
            expect((await translator.translate(agenda)).output).toBe(`[${agenda}]`)
            expect(translate).toHaveBeenCalledExactlyOnceWith(agenda, expect.anything())
            translate.mockClear()
            const glossary = { Magazzino: 'Warehouse' }
            expect((await translator.translate(`Magazzino\n${agenda}`, { glossary })).output).toBe(`Warehouse\n[${agenda}]`)
            expect(translate).toHaveBeenCalledOnce()
            translate.mockClear()
            const excessive = agenda.replaceAll('Lunedì', 'Magazzino')
            await expect(translator.translate(excessive, { glossary })).rejects.toThrow(RangeError)
            expect(translate).not.toHaveBeenCalled()
        }
        finally {
            translator.terminate()
        }
    })

    it('reuses repeated prose within one agenda and keeps calendar-only documents local', async () => {
        const { translate } = browser()
        const translator = new Translator({ from: 'it', to: 'en', provider: 'native' })
        try {
            const labels = 'Martedì 10:45\n'.repeat(300)
            expect((await translator.translate(labels)).output).toBe('Tuesday 10:45\n'.repeat(300))
            expect(translate).not.toHaveBeenCalled()
            const agenda = 'Riunione\nLunedì\n'.repeat(256)
            expect((await translator.translate(agenda)).output).toBe('[Riunione]\nMonday\n'.repeat(256))
            expect(translate).toHaveBeenCalledOnce()
            await translator.translate(agenda)
            expect(translate).toHaveBeenCalledTimes(2)
        }
        finally {
            translator.terminate()
        }
    })

    it.each(['native', 'auto'] as const)('respects a blocked %s policy even for a local calendar match', async (provider) => {
        const { create } = browser()
        const workers = captureWorkers()
        const translator = new Translator({ from: 'it', to: 'en', provider })
        const original = Object.getOwnPropertyDescriptor(document, 'permissionsPolicy')
        Object.defineProperty(document, 'permissionsPolicy', { configurable: true, value: { allowsFeature: () => false } })
        try {
            await expect(translator.translate('Martedì')).rejects.toMatchObject({ name: 'NotAllowedError' })
            expect(create).not.toHaveBeenCalled()
            expect(workers).toHaveLength(0)
        }
        finally {
            translator.terminate()
            if (original) {
                Object.defineProperty(document, 'permissionsPolicy', original)
            }
            else {
                Reflect.deleteProperty(document, 'permissionsPolicy')
            }
        }
    })

    it('validates the pair, model, detector, signal and session even for a complete match', async () => {
        const workers = captureWorkers()
        const translator = new Translator(italian)
        await expect(translator.translate('Martedì', { from: 'fr' })).rejects.toThrow('does not match')
        await expect(translator.translate('Martedì', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        const detector = { detect: vi.fn().mockResolvedValue({ output: [] }) }
        await expect(translator.translate('Martedì', { from: detector })).rejects.toThrow('Uncertain')
        translator.terminate()
        await expect(translator.translate('Martedì')).rejects.toMatchObject({ name: 'InvalidStateError' })
        const wrong = new Translator({ ...italian, model: 'Xenova/modnet' })
        await expect(wrong.translate('Martedì')).rejects.toThrow('translation model')
        wrong.terminate()
        expect(workers.every(worker => !worker.messages.length)).toBe(true)
    })
})

describe('application glossary', () => {
    it('prefers the longest term, matches NFC and ignores case without recursively translating the output', async () => {
        const { create } = browser()
        const glossary = { ...terms, 'Codice': 'Code', 'Warehouse': 'Depot', 'Martedì': 'Tue', 'Caffè': '$&', 'C++': 'C++' }
        const translator = new Translator({ provider: 'native', from: 'it', to: 'en', glossary })
        glossary.Magazzino = 'Changed'
        expect((await translator.translate('  CODICE ARTICOLO:  «magazzino»\nCaffè + C++')).output).toBe('  Item code:  «Warehouse»\n$& + C++')
        expect((await translator.translate('martedì 10:45')).output).toBe('Tue 10:45')
        expect((await translator.translate('Martedì', { glossary: { Martedì: 'Tuesday override' } })).output).toBe('Tuesday override')
        expect((await translator.translate('Martedì', { glossary: {} })).output).toBe('Tuesday')
        expect(create).not.toHaveBeenCalled()
        translator.terminate()
    })

    it('leaves word boundaries, addresses and unrelated inputs alone', async () => {
        const { translate } = browser()
        const translator = new Translator({ from: 'en', to: 'it', provider: 'native', glossary: { 'car': 'auto', 'a.b': 'literal' } })
        const untouched = 'cart scar cargo car-park https://site.test/car car@example.org CAR_1 axb'
        expect((await translator.translate(untouched)).output).toBe(`[${untouched}]`)
        expect((await translator.translate('Buy a car today')).output).toBe('[Buy a] auto [today]')
        expect((await translator.translate('A.B!')).output).toBe('literal!')
        expect(translate.mock.calls.map(([text]) => text)).toEqual([untouched, 'Buy a', 'today'])
        translator.terminate()
    })

    it.each(['direct', 'OCR default', 'OCR override'])('matches punctuated terms before splitting prose: %s', async (mode) => {
        const { create } = browser()
        const glossary = { 'Cod': 'Short', 'Cod.': 'Code', 'Cod. articolo': 'Item code', 'Art.': 'Item', 'P. IVA': 'VAT ID', 'Ricerca & sviluppo': 'R&D' }
        const text = '«COD. articolo»: AX-204\nP. IVA 12345678901\nArt. 12\nRicerca & sviluppo\tEUR 29,90'
        const expected = '«Item code»: AX-204\nVAT ID 12345678901\nItem 12\nR&D\tEUR 29,90'
        const translator = new Translator({ from: 'it', to: 'en', provider: 'native', glossary: mode === 'OCR override' ? { Cod: 'Wrong' } : glossary })
        try {
            if (mode === 'direct') {
                expect((await translator.translate(text)).output).toBe(expected)
            }
            else {
                const options = mode === 'OCR override' ? { to: 'en', glossary } : { to: 'en' }
                const result = await translateOcr({ language: 'it', text }, translator, options)
                expect(result.text).toBe(expected)
            }
            expect(create).not.toHaveBeenCalled()
        }
        finally {
            translator.terminate()
        }
    })

    it('keeps matched OCR phrases intact at the span limit without joining sentences or changing protected tokens', async () => {
        const { translate } = browser()
        const translator = new Translator({ from: 'it', to: 'en', provider: 'native' })
        const glossary = { 'Cod. articolo': 'Item code', 'P. IVA': 'VAT ID', 'Ricerca & sviluppo': 'R&D', 'AX-204': 'Wrong', 'EUR': 'Wrong' }
        const prefix = 'a'.repeat(294)
        try {
            const text = `${prefix} Cod. articolo AX-204\nP. IVA 123\nRicerca & sviluppo. Prima frase. Seconda frase.\nEUR 25`
            const result = await translateOcr({ language: 'it', text }, translator, { to: 'en', glossary })
            expect(result.text).toBe(`[${prefix}] Item code AX-204\nVAT ID 123\nR&D. [Prima frase.] [Seconda frase.]\nEUR 25`)
            expect(translate.mock.calls.map(([input]) => input)).toEqual([prefix, 'Prima frase.', 'Seconda frase.'])
        }
        finally {
            translator.terminate()
        }
    })

    it('keeps a product identifier literal after a matching label without starting the provider', async () => {
        const { create } = browser()
        const translator = new Translator({ from: 'it', to: 'en', provider: 'native', glossary: terms })
        try {
            await expect(translator.translate('Codice articolo AX-204')).resolves.toMatchObject({ output: 'Item code AX-204' })
            expect(create).not.toHaveBeenCalled()
        }
        finally {
            translator.terminate()
        }
    })

    it('uses one output key for streaming fragments without disclosing glossary entries to the worker', async () => {
        const [ready, update, result] = [WorkerStatus.Ready, WorkerStatus.Update, WorkerStatus.Result]
        const workers = captureWorkers()
        const translator = new Translator({ ...en, glossary: { Warehouse: 'Deposito' } })
        const onUpdate = vi.fn()
        const job = translator.translate('Open Warehouse now', { onUpdate })
        const [worker] = workers
        worker.emit({ status: ready })
        await vi.waitFor(() => expect(worker.messages[1]?.text).toBe('Open'))
        const first = worker.messages[1].key
        worker.emit({ status: update, output: 'Ap', key: first })
        worker.emit({ status: result, output: 'Apri', key: first })
        await vi.waitFor(() => expect(worker.messages[2]?.text).toBe('now'))
        const second = worker.messages[2].key
        worker.emit({ status: update, output: 'ad', key: second })
        worker.emit({ status: result, output: 'adesso', key: second })
        const event = await job
        expect(event.output).toBe('Apri Deposito adesso')
        expect(onUpdate.mock.calls.map(([event]) => [event.key, event.output])).toEqual([[event.key, 'Ap'], [event.key, 'Apri Deposito ad']])
        expect(JSON.stringify(worker.messages)).not.toMatch(/Warehouse|Deposito/)
        translator.terminate()
    })

    it('keeps source separators and trims only provider padding in a mixed preview and result', async () => {
        const workers = captureWorkers()
        const translator = new Translator({ ...en, glossary: { Ingredients: 'Ingredienti', Sugar: 'Zucchero' } })
        try {
            const onUpdate = vi.fn()
            const task = translator.translate('Ingredients:  \nSugar\t only', { onUpdate })
            const [worker] = workers
            worker.emit({ status: 'ready' })
            await Promise.resolve()
            const { key, text } = worker.messages[1]
            expect(text).toBe('only')
            worker.emit({ status: 'update', output: '  solo  ', key })
            worker.emit({ status: 'result', output: '  solo  ', key })
            const event = await task
            expect(event.output).toBe('Ingredienti:  \nZucchero\t solo')
            expect(onUpdate).toHaveBeenCalledExactlyOnceWith({ status: 'update', key: event.key, output: event.output })
        }
        finally {
            translator.terminate()
        }
    })

    it('keeps stream callbacks scoped to their original request when options are reused', async () => {
        const workers = captureWorkers()
        const translator = new Translator({ ...en, glossary: { Warehouse: 'Deposito' } })
        const original = vi.fn()
        const options = { onUpdate: original }
        const task = translator.translate('Open Warehouse', options)
        const [worker] = workers
        worker.emit({ status: 'ready' })
        await Promise.resolve()
        options.onUpdate = vi.fn()
        const { key } = worker.messages[1]
        worker.emit({ status: 'update', output: 'A', key })
        worker.emit({ status: 'result', output: 'Apri', key })
        await task
        translator.terminate()
        expect(options.onUpdate).not.toHaveBeenCalled()
        expect(original).toHaveBeenCalledOnce()
    })

    it('aborts remaining fragments without publishing a partial translation', async () => {
        const controller = new AbortController()
        const { translate } = browser()
        translate.mockImplementationOnce(async () => {
            controller.abort()
            return 'Apri'
        })
        const translator = new Translator({ provider: 'native', from: 'en', to: 'it', glossary: { Warehouse: 'Deposito' } })
        await expect(translator.translate('Open Warehouse now', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
        expect(translate).toHaveBeenCalledOnce()
        translator.terminate()
    })

    it('rejects invalid dictionaries and snapshots accepted entries without prototype lookup', () => {
        const frozen = createGlossary(JSON.parse('{"__proto__":"literal","constructor":"literal"}'))
        expect(Object.hasOwn(frozen, '__proto__')).toBe(true)
        expect(Object.isFrozen(frozen)).toBe(true)
        expect(createGlossary(frozen)).toBe(frozen)
        const tooMany = Object.fromEntries(Array.from({ length: 257 }, (_, i) => [`term${i}`, 'value']))
        for (const bad of [tooMany, null, [], { '': 'empty' }, { a: 2 }, { a: ' ' }, { a: 'x\ny' }, { Lunedì: 'a', lunedì: 'b' }, { ['x'.repeat(121)]: 'a' }, { a: 'x'.repeat(301) }]) {
            expect(() => createGlossary(bad as TranslationGlossary)).toThrow()
        }
    })

    it('applies request dictionaries to OCR spans, leaving identifiers, prices, tabs and line breaks intact', async () => {
        const workers = captureWorkers()
        const translator = new Translator(italian)
        const translated = await translateOcr(page, translator, { to: 'en', glossary: terms })
        expect(translated.text).toBe('Tuesday 10:45\nItem code AX-204\nWarehouse\tEUR 29,90')
        expect(workers[0].messages).toEqual([])
        translator.terminate()
    })

    it('does not forward text to a shared translator from a disposed Vue job', async () => {
        const workers = captureWorkers()
        const first = effectScope()
        const second = effectScope()
        const options = { ...italian, global: true }
        const job = first.run(() => useTranslator(options).translate(undefined, { immediate: false }))!
        second.run(() => useTranslator(options))
        first.stop()
        const late = job.execute('Riservato')
        await Promise.resolve()
        job.cancel()
        await late
        second.stop()
        expect(workers[0].messages).toEqual([])
    })

    it('isolates Vue dictionaries while keeping identical configurations shareable', async () => {
        const workers = captureWorkers()
        const scope = effectScope()
        const config = { ...italian, global: true, glossary: terms }
        try {
            const a = scope.run(() => useOcrTranslator(config))!
            const b = scope.run(() => useTranslator({ ...config, glossary: { ...terms } }))!
            const c = scope.run(() => useTranslator({ ...config, glossary: { Magazzino: 'Depot' } }))!
            const d = scope.run(() => useTranslator({ ...config, calendarGlossary: false }))!
            const same = scope.run(() => useTranslator(config))!
            expect(workers).toHaveLength(4)
            expect(same.translator).toBe(b.translator)
            expect(d.translator).not.toBe(b.translator)
            await a.translate(page)
            expect(a.result.value?.text).toContain('Tuesday 10:45\nItem code AX-204')
            await a.translate({ ...page, text: 'Magazzino' }, { glossary: { Magazzino: 'Store' } })
            expect(a.result.value?.text).toBe('Store')
            const job = scope.run(() => b.translate(undefined, { immediate: false }))!
            expect(await job.execute('Magazzino')).toBe('Warehouse')
            expect(await job.execute('Magazzino', { glossary: { Magazzino: 'Store' } })).toBe('Store')
            expect((await c.translator.translate('Magazzino')).output).toBe('Depot')
        }
        finally {
            scope.stop()
        }
    })
})

describe('glossary editor', () => {
    it('reports invalid lines, rejects duplicate keys and resets without persisting input', () => {
        const ui = useGlossary()
        ui.text.value = 'Pezzo = Part\r\n\nCodice articolo = Item code'
        expect(ui.options.value.glossary).toEqual({ 'Pezzo': 'Part', 'Codice articolo': 'Item code' })
        ui.text.value += '\nPezzo = Other'
        expect(ui.error.value).toContain('Line 4')
        ui.text.value = 'Missing delimiter'
        expect(ui.error.value).toContain('Line 1')
        ui.reset()
        expect(ui.error.value).toBe('')
        expect(ui.options.value.glossary).toBeUndefined()
    })

    it('applies the glossary only to i18n prose and rejects injected placeholders without blocking later rows', async () => {
        const workers = captureWorkers()
        vi.stubGlobal('Translator', undefined)
        const scope = effectScope()
        const ui = scope.run(useI18nSuggestions)!
        const { rows } = compareLocales({ code: 'en', format: 'json', text: JSON.stringify({ bad: 'Address', good: 'Warehouse {name}', day: 'Tuesday' }) }, { code: 'it', format: 'json', text: '{}' })
        try {
            await ui.prepare(en)
            ui.glossary.text.value = 'Warehouse'
            await ui.suggest(rows)
            expect(workers).toHaveLength(0)
            ui.glossary.text.value = 'Address = Indirizzo {extra}\nWarehouse = Magazzino'
            await ui.suggest(rows)
            expect(rows[0].suggestionError).toBeTruthy()
            expect(rows[1].draft).toBe('Magazzino {name}')
            expect(rows[2].draft).toBe('Martedì')
            expect(rows.some(row => row.approved)).toBe(false)
            expect(workers[0].messages).toEqual([])
            await ui.prepare(italian)
            expect(ui.glossary.text.value).toBe('')
        }
        finally {
            scope.stop()
        }
    })
})
