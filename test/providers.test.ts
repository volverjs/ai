import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { getTranslationCapabilities, Translator } from '../src'
import { modelPair, nativePair } from '../src/providers/languages'
import { useTranslator } from '../src/vue'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const pair = { from: 'en', to: 'it' }
const options = { ...pair, provider: 'auto', allowFallback: true } as const
const native = { ...pair, provider: 'native' } as const
const model = 'Xenova/opus-mt-en-it'

const install = (status: string | null = 'available') => {
    const session = { translate: vi.fn().mockResolvedValue('ciao'), destroy: vi.fn() }
    const api = { availability: vi.fn().mockResolvedValue(status), create: vi.fn().mockResolvedValue(session) }
    vi.stubGlobal('Translator', api)
    return { ...api, session }
}

afterEach(() => vi.restoreAllMocks())

describe('translation preflight', () => {
    it.each(['available', 'downloadable', 'downloading'])('reports %s without creating a session or worker', async (status) => {
        const api = install(status)
        vi.stubGlobal('Worker', undefined)
        const result = await getTranslationCapabilities({ ...options, from: 'eng_Latn', to: 'it-it' })
        expect(api.availability).toHaveBeenCalledWith({ sourceLanguage: 'en', targetLanguage: 'it-IT' })
        expect(result).toMatchObject({ provider: 'native', native: status, download: status === 'available' ? 'none' : 'browser' })
        expect(api.create).not.toHaveBeenCalled()
    })

    it('uses the effective language pair instead of overridden Transformers defaults', async () => {
        const translator = new Translator({ model, from: 'it', to: 'en' })
        const worker = workerOf(translator)
        await expect(translator.translate('wrong')).rejects.toThrow(RangeError)
        expect(worker.messages).toHaveLength(0)
        const task = translator.translate('hello', pair)
        expect(worker.messages[0]).toMatchObject({ action: 'init', model })
        worker.emit({ status: 'ready' })
        await Promise.resolve()
        const { key, config } = worker.messages[1]
        expect(config).toEqual({ src_lang: 'en', tgt_lang: 'it' })
        worker.emit({ status: 'result', key, output: 'ciao' })
        await expect(task).resolves.toMatchObject({ output: 'ciao' })
        translator.terminate()
    })

    it('never sends content or probes native for a forced model', async () => {
        const api = install()
        const info = await getTranslationCapabilities({ ...pair, provider: 'transformers', model })
        expect(info).toMatchObject({ model, provider: 'transformers', native: 'unchecked', download: 'model-or-cache' })
        expect(api.availability).not.toHaveBeenCalled()
        expect(api.create).not.toHaveBeenCalled()
        await expect(getTranslationCapabilities(pair)).resolves.toMatchObject({ provider: null, native: 'unchecked' })
    })

    it('checks both runtime and model compatibility before offering a fallback', async () => {
        install('unavailable')
        await expect(getTranslationCapabilities({ ...options, model, to: 'de' })).resolves.toMatchObject({ provider: null })
        await expect(getTranslationCapabilities({ ...options, to: 'xx' })).resolves.toMatchObject({ provider: null })
        await expect(getTranslationCapabilities(native)).resolves.toMatchObject({ provider: null })
        vi.stubGlobal('Worker', undefined)
        await expect(getTranslationCapabilities(options)).resolves.toMatchObject({ provider: null })
    })

    it('uses the pinned NLLB tokenizer vocabulary and preserves fallback input codes', async () => {
        expect(modelPair({ from: 'ko-KR', to: 'sat-Beng' })).toEqual({ from: 'kor_Hang', to: 'sat_Beng' })
        expect(modelPair({ from: 'ak', to: 'fa-AF' })).toEqual({ from: 'aka_Latn', to: 'prs_Arab' })
        expect(nativePair({ from: 'kor_Hang', to: 'it' }).from).toBe('ko')
        for (const from of ['min_Arab', 'arb_Latn', 'sat_Olck', 'und']) {
            expect(() => modelPair({ from, to: 'it' })).toThrow(RangeError)
        }
        install('unavailable')
        const fallback = { ...options, model: 'Xenova/nllb-200-distilled-600M', from: 'twi_Latn' }
        await expect(getTranslationCapabilities(fallback)).resolves.toMatchObject({ provider: 'transformers', from: 'twi_Latn' })
    })

    it('maps general Norwegian and Pashto tags only for compatible NLLB scripts', () => {
        expect(modelPair({ from: 'no-NO', to: 'ps-AF' })).toEqual({ from: 'nob_Latn', to: 'pbt_Arab' })
        expect(modelPair({ from: 'ps', to: 'nn-NO' })).toEqual({ from: 'pbt_Arab', to: 'nno_Latn' })
        expect(() => modelPair({ from: 'no', to: 'nb' })).toThrow('same language')
        expect(() => modelPair({ from: 'ps-Latn', to: 'no' })).toThrow('Unsupported')
        expect(nativePair({ from: 'no', to: 'ps' })).toEqual({ from: 'no', to: 'ps' })
    })

    it('normalizes scripts and regions without conflating Chinese writing systems', () => {
        expect(modelPair({ from: 'en-US', to: 'it-IT' })).toEqual({ from: 'eng_Latn', to: 'ita_Latn' })
        expect(modelPair({ from: 'zh-CN', to: 'zh-TW' })).toEqual({ from: 'zho_Hans', to: 'zho_Hant' })
        expect(nativePair({ from: 'zho_Hant', to: 'eng_Latn' })).toEqual({ from: 'zh-Hant', to: 'en' })
        expect(modelPair({ from: 'eng_Latn', to: 'ita_Latn' }, model)).toEqual(pair)
        expect(() => nativePair({ from: 'it', to: 'ita_Latn' })).toThrow(RangeError)
        expect(() => modelPair({ from: 'en-GB', to: 'en-US' })).toThrow(RangeError)
    })
})

describe('native translation', () => {
    it('calls create from the gesture, shares creation, reports progress and destroys once', async () => {
        const api = install('downloadable')
        vi.stubGlobal('Worker', undefined)
        const translator = new Translator(native)
        const onProgress = vi.fn()
        const a = translator.init({ onProgress })
        const b = translator.translate('hello')
        expect(api.create).toHaveBeenCalledOnce()
        const monitor = new EventTarget()
        api.create.mock.calls[0][0].monitor(monitor)
        monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.6, total: 1 }))
        expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ progress: 60, name: 'native' }))
        await a
        await expect(b).resolves.toMatchObject({ output: 'ciao', status: 'result' })
        expect(translator.provider).toBe('native')
        await expect(translator.translate('again')).resolves.toMatchObject({ output: 'ciao' })
        expect(api.create).toHaveBeenCalledOnce()
        await expect(translator.translate('wrong', { to: 'de' })).rejects.toThrow(RangeError)
        translator.terminate()
        translator.terminate()
        expect(api.session.destroy).toHaveBeenCalledOnce()
        await expect(translator.init()).rejects.toMatchObject({ name: 'InvalidStateError' })
    })

    it('aborts only the caller waiting for a shared native session', async () => {
        const api = install()
        const translator = new Translator(options)
        const controller = new AbortController()
        const a = translator.translate('first', { signal: controller.signal })
        const b = translator.translate('second')
        controller.abort()
        await expect(a).rejects.toMatchObject({ name: 'AbortError' })
        await expect(b).resolves.toMatchObject({ output: 'ciao' })
        expect(api.create.mock.calls[0][0].signal.aborted).toBe(false)
        expect(api.session.translate).toHaveBeenCalledExactlyOnceWith('second', expect.any(Object))
        translator.terminate()
    })

    it('cancels a native job and ignores its late resolution', async () => {
        const api = install()
        const translator = new Translator(native)
        await translator.init()
        const controller = new AbortController()
        let complete!: (value: string) => void
        api.session.translate.mockReturnValueOnce(new Promise<string>((resolve) => {
            complete = resolve
        }))
        const job = translator.translate('one', { signal: controller.signal })
        await Promise.resolve()
        expect(api.session.translate).toHaveBeenCalledWith('one', { signal: controller.signal })
        controller.abort()
        await expect(job).rejects.toMatchObject({ name: 'AbortError' })
        complete('late')
        await expect(translator.translate('two')).resolves.toMatchObject({ output: 'ciao' })
        translator.terminate()
    })

    it('destroys a native session and rejects pending plain translation on termination', async () => {
        const api = install()
        const translator = new Translator(native)
        await translator.init()
        const delayed = Promise.withResolvers<string>()
        api.session.translate.mockReturnValueOnce(delayed.promise)
        const job = translator.translate('one')
        await Promise.resolve()
        expect(api.session.translate).toHaveBeenCalledOnce()
        translator.terminate()
        expect(api.session.destroy).toHaveBeenCalledOnce()
        delayed.resolve('late')
        await expect(job).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(translator.ready).toBe(false)
    })

    it('disposes a session created after termination', async () => {
        const api = install()
        const translator = new Translator(native)
        const pending = translator.init()
        translator.terminate()
        await expect(pending).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(api.create.mock.calls[0][0].signal.aborted).toBe(true)
        expect(api.session.destroy).toHaveBeenCalledOnce()
        expect(translator.ready).toBe(false)
    })

    it('keeps global Vue instances separate by pair and fallback consent', async () => {
        install()
        const scope = effectScope()
        const [a, b, c, d] = scope.run(() => [
            useTranslator({ ...options, global: true }),
            useTranslator({ ...options, global: true }),
            useTranslator({ ...options, global: true, to: 'fr' }),
            useTranslator({ ...options, global: true, allowFallback: false }),
        ])!
        expect(a.translator).toBe(b.translator)
        expect(a.translator).not.toBe(c.translator)
        expect(a.translator).not.toBe(d.translator)
        const job = scope.run(() => a.translate('hello'))!
        await job.promise.value
        expect(job.result.value).toBe('ciao')
        expect(b.provider.value).toBe('native')
        scope.stop()
        expect(a.translator.terminated).toBe(true)
    })
})

describe('local fallback boundaries', () => {
    it.each(['missing', 'unavailable'])('uses Transformers for %s only after opt-in', async (status) => {
        if (status === 'missing') {
            vi.stubGlobal('Translator', undefined)
        }
        else {
            install(status)
        }
        const denied = new Translator({ ...options, model, allowFallback: false })
        await expect(denied.init()).rejects.toMatchObject({ name: 'NotAllowedError' })
        expect(denied.provider).toBeUndefined()
        denied.terminate()
        const translator = new Translator({ ...options, model })
        const job = translator.translate('hello')
        await vi.waitFor(() => expect(translator.provider).toBe('transformers'))
        const worker = workerOf(translator)
        expect(worker.messages).toMatchObject([{ action: 'init', model }])
        worker.emit({ status: 'ready' })
        await Promise.resolve()
        const { key, config } = worker.messages[1]
        expect(config).toEqual({ src_lang: 'en', tgt_lang: 'it' })
        worker.emit({ status: 'result', key, output: 'ciao' })
        await expect(job).resolves.toMatchObject({ output: 'ciao' })
        translator.terminate()
    })

    it('rechecks native only on an explicit retry after a failed automatic fallback', async () => {
        const api = install('unavailable')
        const translator = new Translator({ ...options, model })
        const load = translator.init()
        await vi.waitFor(() => expect(translator.provider).toBe('transformers'))
        const worker = workerOf(translator)
        worker.emit({ status: 'error', error: new Error('offline') })
        await expect(load).rejects.toThrow('offline')
        expect(api.create).not.toHaveBeenCalled()
        expect(api.availability).toHaveBeenCalledOnce()
        expect(worker.terminate).toHaveBeenCalledOnce()
        expect(translator.provider).toBeUndefined()
        api.availability.mockResolvedValue('available')
        await Promise.all([translator.init(), translator.init()])
        worker.emit({ status: 'error', error: new Error('stale') })
        expect(translator.ready).toBe(true)
        expect(translator.provider).toBe('native')
        expect(api.availability).toHaveBeenCalledTimes(2)
        expect(api.create).toHaveBeenCalledOnce()
        translator.terminate()
    })

    it('rejects a different NLLB variant even when native canonicalizes both to one tag', async () => {
        install('unavailable')
        const translator = new Translator({ ...options, model: 'Xenova/nllb-200-distilled-600M', from: 'twi_Latn' })
        const load = translator.init()
        await vi.waitFor(() => expect(translator.provider).toBe('transformers'))
        const worker = workerOf(translator)
        worker.emit({ status: 'ready' })
        await load
        await expect(translator.translate('test', { from: 'aka_Latn' })).rejects.toThrow(RangeError)
        expect(worker.messages).toHaveLength(1)
        translator.terminate()
    })

    it('does not share a consented fallback with a truthy non-boolean flag', async () => {
        install('unavailable')
        const scope = effectScope()
        try {
            const allowed = scope.run(() => useTranslator({ ...options, model, global: true }))!
            const denied = scope.run(() => useTranslator({ ...options, model, global: true, allowFallback: 'false' as unknown as boolean }))!
            expect(denied.translator).not.toBe(allowed.translator)
            await expect(denied.init().promise).rejects.toMatchObject({ name: 'NotAllowedError' })
            expect(denied.translator.provider).toBeUndefined()
        }
        finally {
            scope.stop()
        }
    })

    it('does not turn a blocked policy into a model download', async () => {
        const api = install('unavailable')
        Object.defineProperty(document, 'permissionsPolicy', { configurable: true, value: { allowsFeature: () => false } })
        try {
            await expect(getTranslationCapabilities(options)).resolves.toMatchObject({ native: 'blocked', provider: null })
            const translator = new Translator(options)
            await expect(translator.init()).rejects.toMatchObject({ name: 'NotAllowedError' })
            expect(api.availability).not.toHaveBeenCalled()
            expect(translator.provider).toBeUndefined()
        }
        finally {
            Reflect.deleteProperty(document, 'permissionsPolicy')
        }
    })

    it.each(['NotAllowedError', 'NotSupportedError', 'NetworkError', 'AbortError'])('propagates %s from creation without fallback and allows retry', async (name) => {
        const api = install()
        api.create.mockRejectedValueOnce(new DOMException('failure', name))
        const translator = new Translator(options)
        await expect(translator.init()).rejects.toMatchObject({ name })
        expect(translator.provider).toBeUndefined()
        await translator.init()
        expect(translator.provider).toBe('native')
        translator.terminate()
    })

    it('times out a stuck browser probe without downloading a fallback and allows retry', async () => {
        vi.useFakeTimers()
        const api = install()
        const config = { ...options, model }
        const translator = new Translator(config)
        try {
            const stuck = Promise.withResolvers<string>()
            api.availability.mockReturnValue(stuck.promise)
            const probe = getTranslationCapabilities(config)
            const load = expect(translator.init()).rejects.toMatchObject({ name: 'NotSupportedError' })
            await vi.advanceTimersByTimeAsync(5000)
            await expect(probe).resolves.toMatchObject({ native: 'unknown', provider: null, download: null })
            await load
            stuck.resolve('unavailable')
            await Promise.resolve()
            expect(translator.provider).toBeUndefined()
            expect(api.create).not.toHaveBeenCalled()
            api.availability.mockResolvedValue('available')
            await translator.init()
            expect(translator.provider).toBe('native')
            expect(vi.getTimerCount()).toBe(0)
        }
        finally {
            translator.terminate()
            vi.useRealTimers()
        }
    })

    it('does not fall back on probe failure, indeterminate availability or inference errors', async () => {
        const api = install(null)
        const translator = new Translator(options)
        api.availability.mockRejectedValueOnce(new Error('probe failed'))
        await expect(translator.init()).rejects.toThrow('probe failed')
        await expect(translator.init()).rejects.toMatchObject({ name: 'NotSupportedError' })
        api.availability.mockResolvedValue('available')
        api.session.translate.mockRejectedValueOnce(new Error('quota'))
        await expect(translator.translate('hello')).rejects.toThrow('quota')
        expect(translator.provider).toBe('native')
        translator.terminate()
    })

    it('does not start a download after the only user cancels the probe', async () => {
        const api = install('unavailable')
        const translator = new Translator({ ...options, model })
        const controller = new AbortController()
        const load = translator.init({ signal: controller.signal })
        controller.abort()
        await expect(load).rejects.toMatchObject({ name: 'AbortError' })
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(api.create).not.toHaveBeenCalled()
        expect(translator.provider).toBeUndefined()
        translator.terminate()
    })
})
