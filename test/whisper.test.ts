import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import { expect, it, vi } from 'vitest'
import { transcribeRecording } from '../src/node/transcribe'
import { transcribe } from '../src/workers/whisper'

vi.mock('@huggingface/transformers', () => ({ TextStreamer: class {} }))
const open = { timestamp: [0, null], text: 'Start' }
const closed = { timestamp: [0, 0.5], text: 'First' }
const check = () => {}

it('keeps the original timeline across digital gaps without sending long silence to Whisper', async () => {
    const samples = new Float32Array(40 * 16000)
    samples.fill(0.5, 2 * 16000, 12 * 16000)
    samples.fill(0.25, 30 * 16000, 36 * 16000)
    const recognize = vi.fn()
        .mockResolvedValueOnce({ text: 'First', chunks: [closed] })
        .mockResolvedValueOnce({ text: 'Start', chunks: [open] })
        .mockResolvedValueOnce({ text: '' })
    const result = await transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'it', new AbortController().signal)
    expect(recognize.mock.calls.map(([pcm]) => pcm.length)).toEqual([10.5 * 16000, 6.5 * 16000, 6.5 * 16000])
    expect(result).toEqual({
        language: 'it',
        duration: 40,
        text: 'First Start',
        segments: [{ start: 1.75, end: 2.25, text: 'First' }, { start: 29.75, end: 36.25, text: 'Start', estimatedEnd: true }],
        incomplete: true,
    })
})

it('drops cues that collapse to the same millisecond after shifting to the recording timeline', async () => {
    const samples = new Float32Array(32 * 16000)
    samples.fill(0.5, 2 * 16000 + 9)
    const recognize = vi.fn().mockResolvedValue({ text: 'Start', chunks: [{ text: 'Start', timestamp: [0, 0.0006] }] })
    const result = await transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'it', new AbortController().signal)
    expect(result.text).toBe('Start')
    expect(result.segments).toEqual([])
})

it('does not split low-volume speech, short pauses or clips that fit one window', async () => {
    const recognize = vi.fn().mockResolvedValue({ text: 'First', chunks: [closed] })
    for (const seconds of [30, 45]) {
        const samples = new Float32Array(seconds * 16000).fill(0.00001)
        samples.fill(0, 10 * 16000, 10 * 16000 + (seconds === 30 ? 16000 : 3199))
        await transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'en', new AbortController().signal)
        expect(recognize.mock.calls.at(-1)?.[0].length).toBe(samples.length)
    }
    expect(recognize).toHaveBeenCalledTimes(2)
})

it('bounds encoder calls on frequent digital pauses and retains every nonzero sample', async () => {
    const samples = new Float32Array(300 * 16000)
    for (let i = 0; i < samples.length; i += 16000) {
        samples[i] = 0.125
    }
    let nonzero = 0
    const recognize = vi.fn(async (audio: Float32Array) => {
        for (let i = 0; i < audio.length; i++) {
            if (audio[i] !== 0) {
                nonzero++
            }
        }
        return { text: 'First', chunks: [closed] }
    })
    const result = await transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'it', new AbortController().signal)
    expect(recognize.mock.calls.length).toBeLessThanOrEqual(60)
    expect(nonzero).toBe(300)
    expect(result.duration).toBe(300)
    expect(result.segments.at(-1)!.end).toBeLessThanOrEqual(300)
})

it('does not start another passage after cancellation', async () => {
    const samples = new Float32Array(40 * 16000).fill(0.5)
    samples.fill(0, 10 * 16000, 12 * 16000)
    const controller = new AbortController()
    const recognize = vi.fn(async () => {
        controller.abort()
        return { text: 'First', chunks: [closed] }
    })
    await expect(transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'en', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(recognize).toHaveBeenCalledOnce()
})

it('retries only repetitive passages and replaces text and timestamps together', async () => {
    const audio = new Float32Array(40 * 16000).fill(0.5)
    audio.fill(0, 15 * 16000, 16 * 16000)
    const repeated = 'around and around '.repeat(24)
    const recognize = vi.fn()
        .mockResolvedValueOnce({ text: 'First', chunks: [closed] })
        .mockResolvedValueOnce({ text: repeated, chunks: [{ text: repeated, timestamp: [0, 5] }] })
        .mockResolvedValueOnce({ text: 'Last', chunks: [{ text: 'Last', timestamp: [1, 4] }] })
    const result = await transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, audio, 'en', new AbortController().signal)
    expect(recognize).toHaveBeenCalledTimes(3)
    expect(recognize.mock.calls[0][1].repetition_penalty).toBeUndefined()
    expect(recognize.mock.calls[1][1].repetition_penalty).toBeUndefined()
    expect(recognize.mock.calls[2][1].repetition_penalty).toBeGreaterThan(1)
    expect(recognize.mock.calls[2][0]).toBe(recognize.mock.calls[1][0])
    expect(result.text).toBe('First Last')
    expect(result.repetitionDetected).toBe(true)
    expect(result.incomplete).toBeUndefined()
    expect(result.segments).toEqual([
        { start: 0, end: 0.5, text: 'First' },
        { start: 16.75, end: 19.75, text: 'Last' },
    ])
})

it('bounds repetition recovery and retains the original when the retry also loops', async () => {
    const text = 'around and around '.repeat(24)
    const recognize = vi.fn().mockResolvedValue({ text, chunks: [{ text, timestamp: [0, 1] }] })
    const result = await transcribeRecording(recognize as unknown as AutomaticSpeechRecognitionPipeline, new Float32Array(16000).fill(0.5), 'it', new AbortController().signal)
    expect(recognize).toHaveBeenCalledTimes(2)
    expect(result.text).toBe(text.trim())
    expect(result.repetitionDetected).toBe(true)
    expect(result.incomplete).toBe(true)
})

it('recovers a short unclosed cue without inventing word times', async () => {
    const recognize = vi.fn().mockResolvedValueOnce({ text: open.text, chunks: [open] }).mockResolvedValueOnce({ text: ' Full sentence ' })
    const samples = new Float32Array(16000)
    const result = await transcribe(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'it', check, true)
    expect(recognize).toHaveBeenNthCalledWith(2, samples, expect.objectContaining({ language: 'it', return_timestamps: false }))
    expect(result).toEqual({ text: 'Full sentence', duration: 1, language: 'it', segments: [{ start: 0, end: 1, text: 'Full sentence', estimatedEnd: true }] })
})

it('retries only the unfinished tail after an intact cue and retains the actual start', async () => {
    const samples = new Float32Array(35 * 16000)
    const partial = { text: 'First Start', chunks: [closed, { text: ' Start', timestamp: [31, null] }] }
    const recognize = vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce({ text: ' Start and finish' })
    const result = await transcribe(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'it', check, true)
    expect(recognize.mock.calls[1][0].length).toBe(4 * 16000)
    expect(result.text).toBe('First Start and finish')
    expect(result.segments).toEqual([
        { start: 0, end: 0.5, text: 'First' },
        { start: 31, end: 35, text: 'Start and finish', estimatedEnd: true },
    ])
})

it('does not replace a completed cue when an invalid open tail repeats its text', async () => {
    const chunks = [{ text: 'Start', timestamp: [0, 1] }, { text: ' Start', timestamp: [1, null] }]
    const recognize = vi.fn().mockResolvedValueOnce({ text: 'Start Start', chunks })
    const result = await transcribe(recognize as unknown as AutomaticSpeechRecognitionPipeline, new Float32Array(16000), 'it', check, true)
    expect(result.incomplete).toBe(true)
    expect(result.segments).toEqual([{ start: 0, end: 1, text: 'Start' }])
    expect(recognize).toHaveBeenCalledOnce()
})

it('flags an empty retry instead of presenting the partial text as complete', async () => {
    const recognize = vi.fn().mockResolvedValueOnce({ text: open.text, chunks: [open] }).mockResolvedValueOnce({ text: '' })
    const result = await transcribe(recognize as unknown as AutomaticSpeechRecognitionPipeline, new Float32Array(16000), 'it', check, true)
    expect(result.incomplete).toBe(true)
    expect(result.segments[0].estimatedEnd).toBe(true)
})

it.each([
    { chunks: [closed], seconds: 1, retry: true },
    { chunks: [open], seconds: 1, retry: false },
])('does not retry intact or browser results ($seconds seconds, retry $retry)', async ({ chunks, seconds, retry }) => {
    const recognize = vi.fn().mockResolvedValue({ chunks, text: 'Example' })
    const samples = new Float32Array(seconds * 16000)
    await transcribe(recognize as unknown as AutomaticSpeechRecognitionPipeline, samples, 'en', check, retry)
    expect(recognize).toHaveBeenCalledOnce()
})

it('never starts a second decode after cancellation', async () => {
    const abort = new AbortController()
    const recognize = vi.fn().mockImplementationOnce(async () => {
        abort.abort()
        return { text: open.text, chunks: [open] }
    })
    const pending = transcribe(recognize as unknown as AutomaticSpeechRecognitionPipeline, new Float32Array(16000), 'it', () => abort.signal.throwIfAborted(), true)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(recognize).toHaveBeenCalledOnce()
})
