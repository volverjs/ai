import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { formatTranscript, getInferenceCapabilities, getTranslationCapabilities, MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, models, Transcription, TRANSCRIPTION_SAMPLE_RATE, transcriptionLanguages } from '../src'
import { useTranscription } from '../src/vue'
import { captureWorkers, controlWorkers } from './controlledWorker'

const model = 'Xenova/whisper-tiny'
const options = { model, modelBaseUrl: '/models/', wasmBaseUrl: '/ort/' } as const
const config = { language: 'it-IT' }
const samples = new Float32Array([0.1, 0.2, 0.3])
const transcript = { language: 'it', text: 'Una prova.', duration: 2, segments: [{ start: 0.01, end: 2, text: 'Una prova.' }] }

describe('speech recognition', () => {
    const workerOf = controlWorkers()
    afterEach(() => vi.restoreAllMocks())

    it('pins a dedicated model, restricts it to WASM and keeps it out of translation', async () => {
        expect(models[model].weightsBytes).toBe(40852675)
        expect((await getInferenceCapabilities(model)).device).toBe('wasm')
        expect((await getInferenceCapabilities(model, 'webgpu')).device).toBeNull()
        expect((await getTranslationCapabilities({ model, from: 'en', to: 'it' })).provider).toBeNull()
        expect(() => new Transcription({ model: 'Xenova/modnet' as typeof model })).toThrow(TypeError)
        expect(new Set(transcriptionLanguages).size).toBe(99)
    })

    it.each([['nb-NO', 'no'], ['nn-NO', 'nn'], ['jv-ID', 'jw'], ['fil-PH', 'tl']])('normalizes %s to the Whisper token %s', async (language, expected) => {
        const speech = new Transcription(options)
        try {
            const ready = speech.init()
            const worker = workerOf(speech)
            worker.emit({ status: 'ready' })
            await ready
            const result = speech.transcribe(samples, { language })
            await vi.waitFor(() => expect(worker.messages[1]?.language).toBe(expected))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: transcript })
            await result
        }
        finally {
            speech.terminate()
        }
    })

    it('does not start a worker for invalid or cancelled input', async () => {
        const speech = new Transcription(options)
        expect(() => speech.worker).toThrow()
        for (const language of ['', 'und', 'zz', 'auto']) {
            await expect(speech.transcribe(samples, { language })).rejects.toThrow(RangeError)
        }
        for (const audio of [new Float32Array(), new Float32Array(400), new Float32Array([Number.NaN]), new Float32Array(MAX_AUDIO_SECONDS * TRANSCRIPTION_SAMPLE_RATE + 1), new Blob()]) {
            await expect(speech.transcribe(audio, config)).rejects.toThrow()
        }
        const oversized = new Blob(['a'])
        Object.defineProperty(oversized, 'size', { value: MAX_AUDIO_BYTES + 1 })
        await expect(speech.transcribe(oversized, config)).rejects.toThrow('25 MiB')
        await expect(speech.transcribe('https://example.org/a.wav' as unknown as Blob, config)).rejects.toThrow(TypeError)
        await expect(speech.transcribe(samples, { ...config, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        expect(() => speech.worker).toThrow()
        speech.terminate()
    })

    it('copies caller-owned PCM, shares initialization, and only cancels one operation', async () => {
        const speech = new Transcription(options)
        const controller = new AbortController()
        const original = new Float32Array([0, 0.5, 0.25, 0])
        const first = speech.transcribe(original.subarray(1, 3), { ...config, signal: controller.signal })
        original.fill(0)
        const other = speech.transcribe(samples, { language: 'en' })
        await vi.waitFor(() => expect(speech.worker).toBeDefined())
        const worker = workerOf(speech)
        expect(worker.messages).toEqual([{ action: 'init', options }])
        worker.emit({ status: 'ready' })
        await vi.waitFor(() => expect(worker.messages).toHaveLength(3))
        const [, a, b] = worker.messages
        expect(a.language).toBe('it')
        expect([...a.samples]).toEqual([0.5, 0.25])
        expect(worker.postMessage.mock.calls[1][1]).toEqual([a.samples.buffer])
        expect(a.samples.buffer).not.toBe(original.buffer)
        const reason = new Error('cancel')
        controller.abort(reason)
        await expect(first).rejects.toBe(reason)
        expect(worker.messages[3]).toEqual({ action: 'cancel', key: a.key })
        worker.emit({ status: 'result', key: a.key, output: { text: 'stale' } })
        worker.emit({ status: 'result', key: b.key, output: transcript })
        expect((await other).output).toEqual(transcript)
        speech.terminate()
    })

    it('rejects decoding work immediately if the existing worker fails', async () => {
        const speech = new Transcription(options)
        const start = speech.init()
        const worker = workerOf(speech)
        worker.emit({ status: 'ready' })
        await start
        const decode = vi.fn().mockReturnValue(new Promise(() => {}))
        vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
        const pending = speech.transcribe(new Blob(['audio']), config)
        await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
        worker.dispatchEvent(new MessageEvent('messageerror'))
        const outcome = await Promise.race([pending.catch(error => error.name), new Promise(resolve => setTimeout(resolve, 50, 'pending'))])
        expect(outcome).toBe('DataCloneError')
        await expect(speech.transcribe(new Blob(['audio']), config)).rejects.toMatchObject({ name: 'DataCloneError' })
        expect(decode).toHaveBeenCalledOnce()
    })

    it('retries initialization on the same worker', async () => {
        const speech = new Transcription(options)
        const first = speech.init()
        const worker = workerOf(speech)
        worker.emit({ status: 'error', error: new Error('unavailable') })
        await expect(first).rejects.toThrow('unavailable')
        const retry = speech.init()
        expect(speech.worker).toBe(worker)
        worker.emit({ status: 'ready' })
        await retry
        speech.terminate()
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('shares model workers, not Vue results, and disposes pending jobs with their scope', async () => {
        const first = effectScope()
        const second = effectScope()
        const a = first.run(() => useTranscription({ ...options, global: true }))!
        const b = second.run(() => useTranscription({ ...options, global: true }))!
        const c = second.run(() => useTranscription({ ...options, global: true, modelBaseUrl: '/other/' }))!
        expect(a).not.toHaveProperty('transcription')
        expect(a).not.toHaveProperty('worker')
        expect(a).not.toHaveProperty('terminate')
        const workers = captureWorkers()
        const start = Promise.all([a.init().promise, b.init().promise, c.init().promise])
        expect(workers).toHaveLength(2)
        const [worker, other] = workers
        worker.emit({ status: 'ready' })
        expect(b.isReady.value).toBe(true)
        expect(c.isReady.value).toBe(false)
        other.emit({ status: 'ready' })
        await start
        const stale = a.transcribe(samples, config)
        await vi.waitFor(() => expect(worker.messages).toHaveLength(2))
        first.stop()
        expect(await stale).toBeUndefined()
        expect(worker.messages[2].action).toBe('cancel')
        expect(worker.terminate).not.toHaveBeenCalled()
        expect(await a.transcribe(samples, config)).toBeUndefined()
        const fresh = b.transcribe(samples, config)
        await vi.waitFor(() => expect(worker.messages).toHaveLength(4))
        worker.emit({ status: 'result', key: worker.messages[3].key, output: transcript })
        expect(await fresh).toEqual(transcript)
        expect(a.result.value).toBeUndefined()
        second.stop()
        expect(worker.terminate).toHaveBeenCalledOnce()
    })
})

describe('subtitle export', () => {
    it('formats milliseconds and hours without wrapping, escaping cue markup but not plain text', () => {
        const data = { ...transcript, duration: 3602, segments: [{ start: 59.9998, end: 3601.123, text: 'A < B & C\n\n --> D' }] }
        expect(formatTranscript(data, 'txt')).toBe(transcript.text)
        expect(formatTranscript(data, 'srt')).toBe('1\n00:01:00,000 --> 01:00:01,123\nA <\u200B B & C --\u200B> D\n')
        expect(formatTranscript(data, 'vtt')).toBe('WEBVTT\n\n00:01:00.000 --> 01:00:01.123\nA &lt; B &amp; C --&gt; D\n')
    })

    it('keeps literal SRT ampersands and prevents tag interpretation without changing WebVTT escaping', () => {
        const text = 'R&D <b>AT&T</b> e tè'
        const data = { ...transcript, text, segments: [{ start: 0, end: 1, text }] }
        expect(formatTranscript(data, 'srt')).toContain('R&D <\u200Bb>AT&T<\u200B/b> e tè')
        expect(formatTranscript(data, 'vtt')).toContain('R&amp;D &lt;b&gt;AT&amp;T&lt;/b&gt; e tè')
        expect(formatTranscript(data, 'txt')).toBe(text)
    })

    it('rejects invalid intervals and emits separate numbered cues', () => {
        const segments = [...transcript.segments, { start: 2, end: 3, text: 'Fine.' }]
        expect(formatTranscript({ ...transcript, duration: 3, segments }, 'srt')).toContain('Una prova.\n\n2\n00:00:02,000')
        for (const start of [1, Number.NaN, 3]) {
            segments[1].start = start
            expect(() => formatTranscript({ ...transcript, segments }, 'vtt')).toThrow(RangeError)
        }
    })
})
