import type { LanguagePrediction } from '../src'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { getLanguageDetectionCapabilities, LanguageDetector } from '../src'
import { useLanguageDetector } from '../src/vue'

const predictions = [
    { detectedLanguage: 'it', confidence: 0.94 },
    { detectedLanguage: 'es', confidence: 0.06 },
]
const install = (status: string | null = 'available') => {
    const session = { detect: vi.fn().mockResolvedValue(predictions), destroy: vi.fn() }
    const api = { availability: vi.fn().mockResolvedValue(status), create: vi.fn().mockResolvedValue(session) }
    vi.stubGlobal('LanguageDetector', api)
    return { ...api, session }
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

describe('language detection preflight', () => {
    it.each(['available', 'downloadable', 'downloading'])('reports %s without creating a session', async (status) => {
        const api = install(status)
        vi.stubGlobal('Worker', undefined)
        expect(await getLanguageDetectionCapabilities()).toEqual({
            native: status,
            provider: 'native',
            download: status === 'available' ? 'none' : 'browser',
        })
        expect(api.availability).toHaveBeenCalledExactlyOnceWith()
        expect(api.create).not.toHaveBeenCalled()
    })

    it('does not offer an unavailable or indeterminate detector', async () => {
        const api = install('unavailable')
        expect(await getLanguageDetectionCapabilities()).toEqual({ native: 'unavailable', provider: null, download: null })
        api.availability.mockResolvedValueOnce(null)
        expect(await getLanguageDetectionCapabilities()).toEqual({ native: 'unknown', provider: null, download: null })
        vi.useFakeTimers()
        api.availability.mockReturnValueOnce(new Promise(() => {}))
        const pending = getLanguageDetectionCapabilities()
        await vi.advanceTimersByTimeAsync(5000)
        expect(await pending).toEqual({ native: 'unknown', provider: null, download: null })
        expect(api.create).not.toHaveBeenCalled()
    })

    it('reports a missing API and rejects explicit creation', async () => {
        vi.stubGlobal('LanguageDetector', undefined)
        expect(await getLanguageDetectionCapabilities()).toEqual({ native: 'missing', provider: null, download: null })
        await expect(new LanguageDetector().init()).rejects.toMatchObject({ name: 'NotSupportedError' })
    })

    it('checks the language-detector policy before probing or creating', async () => {
        const api = install()
        const allowsFeature = vi.fn().mockReturnValue(false)
        Object.defineProperty(document, 'permissionsPolicy', { configurable: true, value: { allowsFeature } })
        try {
            expect(await getLanguageDetectionCapabilities()).toEqual({ native: 'blocked', provider: null, download: null })
            await expect(new LanguageDetector().init()).rejects.toMatchObject({ name: 'NotAllowedError' })
            expect(allowsFeature).toHaveBeenCalledWith('language-detector')
            expect(api.availability).not.toHaveBeenCalled()
            expect(api.create).not.toHaveBeenCalled()
        }
        finally {
            Reflect.deleteProperty(document, 'permissionsPolicy')
        }
    })
})

describe('native language detection', () => {
    it('only creates on explicit init, shares progress and preserves ambiguous results', async () => {
        const api = install('downloadable')
        const detector = new LanguageDetector()
        await expect(detector.detect('Ciao')).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(api.create).not.toHaveBeenCalled()
        const onProgress = vi.fn()
        const first = detector.init({ onProgress })
        const second = detector.init()
        const job = detector.detect('Buona giornata!')
        expect(api.create).toHaveBeenCalledOnce()
        const monitor = new EventTarget()
        api.create.mock.calls[0][0].monitor(monitor)
        monitor.dispatchEvent(new ProgressEvent('downloadprogress', { loaded: 0.4, total: 1 }))
        expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ name: 'native', progress: 40 }))
        await Promise.all([first, second])
        expect((await job).output).toEqual(predictions)
        await expect(detector.detect('  \n')).rejects.toThrow(TypeError)
        expect(api.session.detect).toHaveBeenCalledOnce()
        const und = [{ detectedLanguage: 'und', confidence: 1 }]
        api.session.detect.mockResolvedValueOnce(und)
        expect((await detector.detect('123')).output).toEqual(und)
        detector.terminate()
        detector.terminate()
        expect(api.session.destroy).toHaveBeenCalledOnce()
        await expect(detector.init()).rejects.toMatchObject({ name: 'InvalidStateError' })
    })

    it('retries failed creation and isolates cancellation from shared initialization', async () => {
        const api = install()
        const detector = new LanguageDetector()
        api.create.mockRejectedValueOnce(new Error('denied'))
        await expect(detector.init()).rejects.toThrow('denied')
        const controller = new AbortController()
        const first = detector.init({ signal: controller.signal })
        const other = detector.init()
        controller.abort()
        await expect(first).rejects.toMatchObject({ name: 'AbortError' })
        await other
        expect(api.create).toHaveBeenCalledTimes(2)
        expect(api.create.mock.calls[1][0].signal.aborted).toBe(false)
        detector.terminate()
    })

    it('aborts creation on termination and discards a late session', async () => {
        const api = install()
        const detector = new LanguageDetector()
        const pending = detector.init()
        detector.terminate()
        await expect(pending).rejects.toMatchObject({ name: 'InvalidStateError' })
        expect(api.create.mock.calls[0][0].signal.aborted).toBe(true)
        expect(api.session.destroy).toHaveBeenCalledOnce()
        expect(detector.ready).toBe(false)
    })

    it('cancels a single pending detection without closing the session or losing other results', async () => {
        const api = install()
        const detector = new LanguageDetector()
        await detector.init()
        const controller = new AbortController()
        const late = Promise.withResolvers<LanguagePrediction[]>()
        api.session.detect.mockReturnValueOnce(late.promise)
        const job = detector.detect('one', { signal: controller.signal })
        const other = detector.detect('two')
        const reason = new Error('cancelled')
        controller.abort(reason)
        await expect(job).rejects.toBe(reason)
        expect(api.session.detect).toHaveBeenCalledWith('one', { signal: controller.signal })
        late.reject(new Error('late failure'))
        expect((await other).output).toEqual(predictions)
        api.session.detect.mockRejectedValueOnce(new Error('quota'))
        await expect(detector.detect('three')).rejects.toThrow('quota')
        expect((await detector.detect('four')).output).toEqual(predictions)
        detector.terminate()
    })

    it('keeps Vue results local and releases a shared session with the last scope', async () => {
        const api = install()
        const first = effectScope()
        const second = effectScope()
        const a = first.run(() => useLanguageDetector({ global: true }))!
        const b = second.run(() => useLanguageDetector({ global: true }))!
        expect(api.create).not.toHaveBeenCalled()
        await a.init().promise
        expect(b.isReady.value).toBe(true)
        const late = Promise.withResolvers<LanguagePrediction[]>()
        api.session.detect.mockReturnValueOnce(late.promise)
        const stale = a.detect('one')
        expect(await a.detect('two')).toEqual(predictions)
        expect(await stale).toBeUndefined()
        late.resolve([])
        expect(b.result.value).toEqual([])
        const inFlight = Promise.withResolvers<LanguagePrediction[]>()
        api.session.detect.mockReturnValueOnce(inFlight.promise)
        const borrowed = a.detector.detect('borrowed')
        first.stop()
        await expect(borrowed).rejects.toMatchObject({ name: 'AbortError' })
        await expect(a.detector.detect('disposed')).rejects.toMatchObject({ name: 'AbortError' })
        inFlight.resolve([])
        expect(api.session.destroy).not.toHaveBeenCalled()
        expect(await b.detect('three')).toEqual(predictions)
        expect(a.result.value).toEqual(predictions)
        second.stop()
        expect(api.session.destroy).toHaveBeenCalledOnce()
    })
})
