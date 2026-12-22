import type { LanguagePrediction } from '../src'
import { eld } from 'eld/extrasmall'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { getLanguageDetectionCapabilities, LanguageDetector, resolveTranslationPair, Translator } from '../src'
import { detectLocally } from '../src/providers/localDetection'
import { useLanguageDetector, useTranslator } from '../src/vue'
import { captureWorkers, controlWorkers } from './controlledWorker'

const auto = { provider: 'auto', allowFallback: true } as const
const english = 'Good morning, how are you?'
const italian = 'Il viaggio in treno è stato molto piacevole.'
const model = 'Xenova/opus-mt-en-it'
const predictions = (detectedLanguage: string, confidence = 0.9) => [{ detectedLanguage, confidence }]

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

describe('bundled language detection', () => {
    it.each([
        ['en', english],
        ['it', italian],
        ['de', 'Die Rechnung ist bereits bezahlt worden.'],
        ['fr', 'Bonjour, comment allez-vous aujourd’hui ?'],
        ['es', 'Me gustaría saber dónde está mi pedido.'],
        ['ja', 'これは日本語で書かれた文章です。'],
    ])('detects %s with the bundled database', (language, text) => {
        const hits = detectLocally(text)
        expect(hits[0].detectedLanguage).toBe(language)
        expect(hits.length).toBeLessThanOrEqual(3)
        expect(hits.every((hit, i) => hit.confidence > 0 && hit.confidence <= (hits[i - 1]?.confidence ?? 1))).toBe(true)
    })

    it.each(['123', 'OK', 'Ciao', 'Como estás?'])('abstains for %s', (text) => {
        expect(detectLocally(text)).toEqual([])
    })

    it('resolves all 60 bundled language tags to supported NLLB pairs', () => {
        const tags = Object.values(eld.info().Languages)
        expect(tags).toHaveLength(60)
        for (const tag of tags) {
            const pair = resolveTranslationPair(predictions(tag), { to: tag === 'en' ? 'it' : 'en', model: 'Xenova/nllb-200-distilled-600M' })
            expect(pair.from).toMatch(/^[a-z]{3}_[A-Z][a-z]{3}$/)
        }
    })

    it('recovers after a detector error with a non-cloneable cause', async () => {
        const detector = new LanguageDetector({ provider: 'local' })
        const detect = vi.spyOn(eld, 'detect').mockImplementationOnce(() => {
            throw new RangeError('detection failed', { cause: () => {} })
        })
        try {
            await detector.init()
            await expect(detector.detect(english)).rejects.toMatchObject({ name: 'RangeError', message: 'detection failed' })
            expect((await detector.detect(italian)).output[0].detectedLanguage).toBe('it')
        }
        finally {
            detect.mockRestore()
            detector.terminate()
        }
    })

    it('can use an actual local worker with no browser API, fetch or translation model', async () => {
        const fetch = vi.fn().mockRejectedValue(new Error('offline'))
        vi.stubGlobal('fetch', fetch)
        vi.stubGlobal('LanguageDetector', undefined)
        const detector = new LanguageDetector(auto)
        try {
            await detector.init()
            expect(detector.provider).toBe('local')
            const { output } = await detector.detect(italian)
            expect(resolveTranslationPair(output, { to: 'en' })).toEqual({ from: 'it', to: 'en' })
            expect(fetch).not.toHaveBeenCalled()
        }
        finally {
            detector.terminate()
        }
    })
})

describe('language fallback boundaries', () => {
    const workerOf = controlWorkers()

    it.each(['missing', 'unavailable'])('offers local detection for %s, but requires consent before creating a worker', async (status) => {
        const create = vi.fn()
        vi.stubGlobal('LanguageDetector', status === 'missing' ? undefined : { create, availability: async () => status })
        expect(await getLanguageDetectionCapabilities({ provider: 'auto' })).toEqual({ native: status, provider: 'local', download: 'bundled' })
        const refused = new LanguageDetector({ provider: 'auto' })
        await expect(refused.init()).rejects.toMatchObject({ name: 'NotAllowedError' })
        expect(() => refused.worker).toThrow()
        const detector = new LanguageDetector(auto)
        await expect(detector.detect(english)).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(() => detector.worker).toThrow()
        const start = detector.init()
        await vi.waitFor(() => expect(detector.worker).toBeDefined())
        const worker = workerOf(detector)
        worker.emit({ status: 'ready' })
        await start
        const controller = new AbortController()
        const job = detector.detect('a'.repeat(1001), { signal: controller.signal })
        expect(worker.messages[0].text).toHaveLength(1000)
        controller.abort()
        await expect(job).rejects.toMatchObject({ name: 'AbortError' })
        expect(worker.messages[1]).toEqual({ action: 'cancel', key: worker.messages[0].key })
        detector.terminate()
        expect(worker.terminate).toHaveBeenCalledOnce()
        expect(create).not.toHaveBeenCalled()
    })

    it('does not silently switch engines on timeout, probe rejection or native creation failure', async () => {
        const availability = vi.fn().mockResolvedValue('downloadable')
        const create = vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
        vi.stubGlobal('LanguageDetector', { availability, create })
        const detector = new LanguageDetector(auto)
        vi.useFakeTimers()
        availability.mockReturnValueOnce(new Promise(() => {}))
        const pending = expect(detector.init()).rejects.toMatchObject({ name: 'NotSupportedError' })
        await vi.advanceTimersByTimeAsync(5000)
        await pending
        availability.mockRejectedValueOnce(new Error('probe failed'))
        await expect(detector.init()).rejects.toThrow('probe failed')
        await expect(detector.init()).rejects.toMatchObject({ name: 'NotAllowedError' })
        expect(() => detector.worker).toThrow()
        expect(create).toHaveBeenCalledOnce()
        detector.terminate()
    })

    it('prefers a downloadable native session and never switches on inference errors', async () => {
        const session = { detect: vi.fn().mockRejectedValueOnce(new Error('quota')).mockResolvedValue(predictions('it')), destroy: vi.fn() }
        const create = vi.fn().mockResolvedValue(session)
        vi.stubGlobal('LanguageDetector', { availability: async () => 'downloadable', create })
        const detector = new LanguageDetector(auto)
        await detector.init()
        await expect(detector.detect(italian)).rejects.toThrow('quota')
        expect(detector.provider).toBe('native')
        expect((await detector.detect(italian)).output).toEqual(predictions('it'))
        expect(() => detector.worker).toThrow()
        expect(create).toHaveBeenCalledOnce()
        detector.terminate()
    })

    it('respects policy blocks and missing worker support', async () => {
        vi.stubGlobal('LanguageDetector', undefined)
        Object.defineProperty(document, 'permissionsPolicy', { configurable: true, value: { allowsFeature: () => false } })
        try {
            expect((await getLanguageDetectionCapabilities(auto)).native).toBe('blocked')
            await expect(new LanguageDetector(auto).init()).rejects.toMatchObject({ name: 'NotAllowedError' })
        }
        finally {
            Reflect.deleteProperty(document, 'permissionsPolicy')
        }
        vi.stubGlobal('Worker', undefined)
        expect((await getLanguageDetectionCapabilities(auto)).provider).toBeNull()
        await expect(new LanguageDetector({ provider: 'local' }).init()).rejects.toMatchObject({ name: 'NotSupportedError' })
    })

    it('does not start a worker when all callers cancel during a probe', async () => {
        const probe = Promise.withResolvers<string>()
        vi.stubGlobal('LanguageDetector', { availability: () => probe.promise, create: vi.fn() })
        const detector = new LanguageDetector(auto)
        const controller = new AbortController()
        const pending = detector.init({ signal: controller.signal })
        controller.abort()
        probe.resolve('unavailable')
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(() => detector.worker).toThrow()
        detector.terminate()
    })

    it('separates global Vue sessions by engine and strict boolean consent', async () => {
        const scope = effectScope()
        try {
            const local = scope.run(() => useLanguageDetector({ provider: 'local', global: true }))!
            const shared = scope.run(() => useLanguageDetector({ provider: 'local', global: true }))!
            const allowed = scope.run(() => useLanguageDetector({ ...auto, global: true }))!
            const denied = scope.run(() => useLanguageDetector({ ...auto, global: true, allowFallback: 'true' as unknown as boolean }))!
            expect(Object.keys(local.detector)).toEqual(['detect'])
            expect(local.detector).not.toHaveProperty('worker')
            expect(local.detector).not.toHaveProperty('terminate')
            vi.stubGlobal('LanguageDetector', undefined)
            const workers = captureWorkers()
            const start = local.init().promise
            workers[0].emit({ status: 'ready' })
            await start
            expect(shared.provider.value).toBe('local')
            expect(allowed.isReady.value).toBe(false)
            const fallback = allowed.init().promise
            await vi.waitFor(() => expect(workers).toHaveLength(2))
            workers[1].emit({ status: 'ready' })
            await fallback
            await expect(denied.init().promise).rejects.toMatchObject({ name: 'NotAllowedError' })
            expect(workers).toHaveLength(2)
        }
        finally {
            scope.stop()
        }
    })
})

describe('detected translation source', () => {
    const workerOf = controlWorkers()

    it('maps supported languages to model tokens and rejects uncertain or incompatible pairs', () => {
        const nllb = 'Xenova/nllb-200-distilled-600M'
        expect(resolveTranslationPair(predictions('it'), { to: 'eng_Latn', model: nllb })).toEqual({ from: 'ita_Latn', to: 'eng_Latn' })
        expect(resolveTranslationPair(predictions('zh-TW'), { to: 'en', model: nllb }).from).toBe('zho_Hant')
        expect(resolveTranslationPair(predictions('en-US'), { to: 'it', model }).from).toBe('en')
        for (const result of [[], predictions('und', 1), predictions('it'), predictions('de', 0.2), predictions('en', Number.NaN), [...predictions('en', 0.76), ...predictions('de', 0.75)]]) {
            expect(() => resolveTranslationPair(result, { to: 'it' })).toThrow(RangeError)
        }
        expect(() => resolveTranslationPair(predictions('de'), { to: 'it', model })).toThrow(RangeError)
    })

    it('accepts an exact five-point lead and rejects invalid candidates and non-translation models', () => {
        const lead = [...predictions('en', 0.70), ...predictions('fr', 0.65)]
        expect(resolveTranslationPair(lead, { to: 'it' }).from).toBe('en')
        expect(() => resolveTranslationPair([...predictions('en'), ...predictions('fr', -1)], { to: 'it' })).toThrow(RangeError)
        expect(() => resolveTranslationPair(predictions('en'), { to: 'it', model: 'Xenova/whisper-tiny' })).toThrow(RangeError)
    })

    it('keeps distinct NLLB tokens even when the native locale aliases coincide', async () => {
        const nllb = 'Xenova/nllb-200-distilled-600M'
        const to = 'twi_Latn'
        expect(() => resolveTranslationPair(predictions('ak'), { to })).toThrow(RangeError)
        expect(resolveTranslationPair(predictions('ak'), { to, model: nllb })).toEqual({ from: 'aka_Latn', to })
        const detector = new LanguageDetector({ provider: 'local' })
        const translator = new Translator({ model: nllb })
        try {
            const started = detector.init()
            const local = workerOf(detector)
            local.emit({ status: 'ready' })
            await started
            const worker = workerOf(translator)
            const pending = translator.translate('example', { from: detector, to })
            local.emit({ status: 'result', key: local.messages[0].key, output: predictions('ak') })
            await vi.waitFor(() => expect(worker.messages[0]?.action).toBe('init'))
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.config).toEqual({ src_lang: 'aka_Latn', tgt_lang: to }))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: 'example' })
            await pending
        }
        finally {
            detector.terminate()
            translator.terminate()
        }
    })

    it('cancels a borrowed detection when the translation worker crashes', async () => {
        const detector = new LanguageDetector({ provider: 'local' })
        const start = detector.init()
        const local = workerOf(detector)
        local.emit({ status: 'ready' })
        await start
        const translator = new Translator({ model })
        const pending = translator.translate(english, { from: detector, to: 'it' })
        const failure = new Error('translator crashed')
        workerOf(translator).dispatchEvent(new ErrorEvent('error', { error: failure }))
        expect(local.messages[1]).toEqual({ action: 'cancel', key: local.messages[0].key })
        await expect(pending).rejects.toBe(failure)
        await expect(translator.translate(english, { from: detector, to: 'it' })).rejects.toBe(failure)
        expect(local.messages).toHaveLength(2)
        expect(detector.ready).toBe(true)
        detector.terminate()
    })

    it('validates the detected pair before loading OPUS and forwards the full original text', async () => {
        const detector = new LanguageDetector({ provider: 'local' })
        const translator = new Translator({ model })
        const start = detector.init()
        const local = workerOf(detector)
        local.emit({ status: 'ready' })
        await start
        const worker = workerOf(translator)
        const send = (output: LanguagePrediction[]) => {
            const pending = translator.translate(english, { from: detector, to: 'it' })
            local.emit({ status: 'result', key: local.messages.at(-1).key, output })
            return pending
        }
        for (const result of [[], predictions('und'), predictions('fr'), predictions('it')]) {
            await expect(send(result)).rejects.toThrow(RangeError)
            expect(worker.messages).toEqual([])
        }
        const pending = send(predictions('en'))
        await vi.waitFor(() => expect(worker.messages[0]?.action).toBe('init'))
        worker.emit({ status: 'ready' })
        await vi.waitFor(() => expect(worker.messages[1]).toMatchObject({ text: english, config: { src_lang: 'en', tgt_lang: 'it' } }))
        worker.emit({ status: 'result', key: worker.messages[1].key, output: 'Buongiorno!' })
        expect((await pending).output).toBe('Buongiorno!')
        translator.terminate()
        expect(detector.ready).toBe(true)
        detector.terminate()
    })

    it('never rebinds a native pair and cancels in-flight detection without owning the detector', async () => {
        const create = vi.fn()
        vi.stubGlobal('Translator', { availability: async () => 'available', create })
        const detector = new LanguageDetector({ provider: 'local' })
        const start = detector.init()
        const worker = workerOf(detector)
        worker.emit({ status: 'ready' })
        await start
        const translator = new Translator({ provider: 'native', from: 'en', to: 'it' })
        const first = translator.translate(italian, { from: detector })
        worker.emit({ status: 'result', key: worker.messages[0].key, output: predictions('fr') })
        await expect(first).rejects.toThrow(RangeError)
        const pending = translator.translate(english, { from: detector })
        translator.terminate()
        await expect(pending).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key: worker.messages[1].key })
        expect(create).not.toHaveBeenCalled()
        expect(detector.ready).toBe(true)
        detector.terminate()
    })

    it('cancels stale Vue detection and keeps manual sources working', async () => {
        const scope = effectScope()
        try {
            const detector = new LanguageDetector({ provider: 'local' })
            const start = detector.init()
            const local = workerOf(detector)
            local.emit({ status: 'ready' })
            await start
            const api = scope.run(() => useTranslator({ model, to: 'it' }))!
            const auto = scope.run(() => api.translate(undefined, { from: detector, immediate: false }))!
            const stale = auto.execute(english)
            auto.cancel()
            expect(await stale).toBeUndefined()
            expect(local.messages[1].action).toBe('cancel')
            const worker = workerOf(api.translator)
            expect(worker.messages).toEqual([])
            const manual = scope.run(() => api.translate(english, { from: 'en' }))!
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1].text).toBe(english))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: 'Buongiorno!' })
            expect(await manual.promise.value).toBe('Buongiorno!')
            detector.terminate()
        }
        finally {
            scope.stop()
        }
    })
})
