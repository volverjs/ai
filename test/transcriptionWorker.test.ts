import { expect, it, vi } from 'vitest'
import { models, Transcription } from '../src'

const runtime = vi.hoisted(() => ({ pipeline: vi.fn() }))
vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    pipeline: async (...args: unknown[]) => {
        const recognize = await runtime.pipeline(...args)
        recognize.model ??= { forward: async () => ({}) }
        return recognize
    },
    TextStreamer: class {
        constructor(_tokenizer: unknown, readonly callbacks: { token_callback_function: () => void }) {}
    },
}))

const model = 'Xenova/whisper-tiny'
const pcm = new Float32Array(32000).fill(0.5)
const config = { language: 'en-US' }
const example = { text: ' Hello', chunks: [{ text: ' Hello', timestamp: [0, 1] }] }

it('pins Whisper, uses timed overlapping chunks and bounds incomplete or overlapping segment times', async () => {
    const recognize = vi.fn().mockResolvedValue({
        text: ' Hello world!',
        chunks: [
            { timestamp: [null, 1.25], text: ' Hello' },
            { timestamp: [1, null], text: ' world!' },
            { timestamp: [3, 5], text: ' beyond duration' },
        ],
    })
    runtime.pipeline.mockReset().mockResolvedValue(recognize)
    const speech = new Transcription({ model })
    try {
        const { output } = await speech.transcribe(pcm, config)
        expect(runtime.pipeline).toHaveBeenCalledExactlyOnceWith('automatic-speech-recognition', model, expect.objectContaining({
            revision: models[model].revision,
            device: 'wasm',
            dtype: 'q8',
        }))
        expect(recognize.mock.calls[0][1]).toMatchObject({ language: 'en', task: 'transcribe', return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 })
        expect(output).toEqual({
            duration: 2,
            language: 'en',
            text: 'Hello world!',
            segments: [{ start: 0, end: 1.25, text: 'Hello' }, { start: 1.25, end: 2, text: 'world!' }],
        })
        expect(pcm.byteLength).toBe(128000)
    }
    finally {
        speech.terminate()
    }
})

it('maps canonical Javanese and Filipino tags to the pinned Whisper tokens', async () => {
    const recognize = vi.fn().mockResolvedValue(example)
    runtime.pipeline.mockReset().mockResolvedValue(recognize)
    const speech = new Transcription({ model })
    try {
        for (const [language, token] of [['jv-ID', 'jw'], ['fil-PH', 'tl']]) {
            const { output } = await speech.transcribe(pcm, { language })
            expect(recognize).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ language: token }))
            expect(output.language).toBe(token)
        }
    }
    finally {
        speech.terminate()
    }
})

it('does not lose the next transcription when a runtime error has a non-cloneable cause', async () => {
    const failure = new RangeError('inference failed', { cause: { retry: () => true } })
    const recognize = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue(example)
    runtime.pipeline.mockReset().mockResolvedValue(recognize)
    const speech = new Transcription({ model })
    try {
        await expect(speech.transcribe(pcm, config)).rejects.toMatchObject({ name: 'RangeError', message: 'inference failed' })
        expect((await speech.transcribe(pcm, config)).output.text).toBe('Hello')
    }
    finally {
        speech.terminate()
    }
})

it('allows a cancel message through a decoder loop that only yields microtasks', async () => {
    const controller = new AbortController()
    let completed = 0
    const modelStep = { forward: async (_input: unknown) => ({}) }
    const recognize = vi.fn().mockImplementationOnce(async (_samples, { streamer }) => {
        let elapsed = performance.now()
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
        try {
            setTimeout(() => controller.abort(), 0)
            for (let i = 0; i < 10; i++) {
                elapsed += 100
                await modelStep.forward({})
                streamer.callbacks.token_callback_function()
                completed++
            }
            return example
        }
        finally {
            clock.mockRestore()
        }
    }).mockResolvedValue(example)
    runtime.pipeline.mockReset().mockResolvedValue(Object.assign(recognize, { model: modelStep }))
    const speech = new Transcription({ model })
    try {
        await expect(speech.transcribe(pcm, { ...config, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
        expect((await speech.transcribe(pcm, config)).output.text).toBe('Hello')
        expect(completed).toBeLessThan(10)
    }
    finally {
        speech.terminate()
    }
})

it('interrupts a running generation, skips cancelled queued audio and recovers after an inference error', async () => {
    const gate = Promise.withResolvers<void>()
    const interrupted = vi.fn()
    const recognize = vi.fn().mockImplementationOnce(async (_samples, { streamer }) => {
        await gate.promise
        try {
            streamer.callbacks.token_callback_function()
        }
        catch (error) {
            interrupted()
            throw error
        }
        return example
    }).mockRejectedValueOnce(new Error('decoder failed')).mockResolvedValue(example)
    runtime.pipeline.mockReset().mockResolvedValue(recognize)
    const speech = new Transcription({ model })
    try {
        const first = new AbortController()
        const second = new AbortController()
        const a = speech.transcribe(pcm, { ...config, signal: first.signal })
        await vi.waitFor(() => expect(recognize).toHaveBeenCalledOnce())
        const b = speech.transcribe(pcm, { ...config, signal: second.signal })
        const failed = expect(speech.transcribe(pcm, config)).rejects.toThrow('decoder failed')
        const fresh = speech.transcribe(pcm, config)
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(recognize).toHaveBeenCalledOnce()
        first.abort()
        second.abort()
        await expect(a).rejects.toMatchObject({ name: 'AbortError' })
        await expect(b).rejects.toMatchObject({ name: 'AbortError' })
        await new Promise(resolve => setTimeout(resolve, 0))
        gate.resolve()
        await failed
        expect((await fresh).output.text).toBe('Hello')
        expect(interrupted).toHaveBeenCalledOnce()
        expect(recognize).toHaveBeenCalledTimes(3)
    }
    finally {
        gate.resolve()
        speech.terminate()
    }
})
