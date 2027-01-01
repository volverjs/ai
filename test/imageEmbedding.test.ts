import { afterEach, expect, it, vi } from 'vitest'
import { ImageEmbedding } from '../src'
import { clipModel, models } from '../src/models'
import { clipPixels } from '../src/workers/clip'
import { captureWorkers } from './controlledWorker'

const jpeg = () => new File([Uint8Array.of(255, 216, 255, 42)], 'private-file.jpg', { type: 'image/jpeg' })
const output = new Float32Array(512).fill(1, 0, 1)

afterEach(() => vi.unstubAllGlobals())

it('uses neutral gray for transparency and retains white and black detail in the center crop', () => {
    const opaque = (r: number, g: number, b: number) => [r, g, b, 255]
    const pixels = (bytes: number[], width = 1) => clipPixels({ data: new Uint8ClampedArray(bytes), width, height: 1 })
    const white = pixels(opaque(255, 255, 255))
    const hidden = pixels([21, 100, 50, 0])
    const cropped = pixels([...opaque(0, 0, 0), ...opaque(255, 255, 255), ...opaque(0, 0, 0)], 3)
    expect(white.length).toBe(3 * 224 * 224)
    expect(white[0]).toBeCloseTo((1 - 0.48145466) / 0.26862954)
    const gray = pixels(opaque(128, 128, 128))
    expect(white.every((x, i) => x === cropped[i] && gray[i] === hidden[i])).toBe(true)
    expect(hidden[0]).toBeLessThan(white[0])
    expect(hidden[0]).toBeGreaterThan(pixels(opaque(0, 0, 0))[0])
    expect(pixels([255, 0, 0, 128])[224 * 224]).toBeCloseTo((128 * 127 / (255 * 255) - 0.4578275) / 0.26130258)
})

it.each([[1, 4], [5, 2], [224, 224], [355, 167], [98, 377]])('matches explicit square padding for %i × %i including alpha and odd margins', (width, height) => {
    const side = Math.max(width, height)
    const left = Math.floor((side - width) / 2)
    const top = Math.floor((side - height) / 2)
    const data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => (i * 43) % 256)
    const padded = Uint8ClampedArray.from({ length: side * side * 4 }, (_, i) => [23, 134, 245, 255][i % 4])
    for (let y = 0; y < height; y++) {
        padded.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + top) * side + left) * 4)
    }
    const expected = clipPixels({ data: padded, width: side, height: side })
    const actual = clipPixels({ data, width, height }, '#1786f5')
    expect(actual.every((x, i) => x === expected[i])).toBe(true)
})

it('bounds contain work for an extreme panorama without replacing transparent pixels with the padding color', () => {
    const data = new Uint8ClampedArray(8192 * 4)
    const result = clipPixels({ data, width: 8192, height: 1 }, '#ffffff')
    expect(result.length).toBe(224 * 224 * 3)
    expect(result.every(Number.isFinite)).toBe(true)
    expect(result[0]).toBeCloseTo((1 - 0.48145466) / 0.26862954)
    expect(result[111 * 224]).toBeLessThan(result[0])
})

it('starts only the requested tower, strips file names, forwards cancellation and releases both workers', async () => {
    const workers = captureWorkers()
    const options = { modelBaseUrl: '/local', fit: 'contain' as const, background: '#Aa0033' }
    const encoder = new ImageEmbedding(options)
    options.background = '#ffffff'
    await expect(encoder.embedImage('file.png' as unknown as File)).rejects.toThrow('Blob')
    await expect(encoder.embedImage(new Blob(['not-a-png']))).rejects.toThrow('PNG')
    await expect(encoder.embedText(' ')).rejects.toThrow(TypeError)
    expect(workers).toHaveLength(0)
    const text = encoder.embedText('blue circle')
    expect(workers[0].messages[0]).toMatchObject({ action: 'init', tower: 'clip-text', options: { modelBaseUrl: '/local' } })
    workers[0].emit({ status: 'ready' })
    await vi.waitFor(() => expect(workers[0].messages).toHaveLength(2))
    workers[0].emit({ status: 'result', key: workers[0].messages[1].key, output })
    expect((await text).output[0]).toBe(1)
    expect(encoder.visionReady).toBe(false)
    const control = new AbortController()
    const photo = encoder.embedImage(jpeg(), { signal: control.signal })
    await vi.waitFor(() => expect(workers[1]?.messages[0].tower).toBe('clip-vision'))
    workers[1].emit({ status: 'ready' })
    await vi.waitFor(() => expect(workers[1].messages).toHaveLength(2))
    const { key, input, padding } = workers[1].messages[1]
    expect(padding).toBe('#aa0033')
    expect(workers[0].messages[1].padding).toBeUndefined()
    expect(input).toBeInstanceOf(Blob)
    expect(input.name).toBeUndefined()
    control.abort('cancel')
    await expect(photo).rejects.toBe('cancel')
    expect(workers[1].messages.at(-1)).toEqual({ action: 'cancel', key })
    encoder.terminate()
    expect(workers.every(worker => worker.terminate.mock.calls.length === 1)).toBe(true)
    await expect(encoder.embedText('blue')).rejects.toMatchObject({ name: 'InvalidStateError' })
})

it.each(['image', 'text'])('restarts only the failed %s worker, never a terminated encoder', async (kind) => {
    const workers = captureWorkers()
    const encoder = new ImageEmbedding()
    const project = () => kind === 'image' ? encoder.embedImage(jpeg()) : encoder.embedText('blue')
    try {
        const failed = project()
        await vi.waitFor(() => expect(workers).toHaveLength(1))
        workers[0].dispatchEvent(new Event('messageerror'))
        await expect(failed).rejects.toMatchObject({ name: 'DataCloneError' })
        expect(workers[0].terminate).toHaveBeenCalledOnce()
        const retry = project().catch((error: Error) => error)
        await vi.waitFor(() => expect(workers).toHaveLength(2))
        workers[1].emit({ status: 'ready' })
        await vi.waitFor(() => expect(workers[1].messages).toHaveLength(2))
        workers[1].emit({ status: 'result', key: workers[1].messages[1].key, output })
        expect(await retry).toMatchObject({ output })
    }
    finally {
        encoder.terminate()
    }
    await expect(project()).rejects.toMatchObject({ name: 'InvalidStateError' })
    expect(workers).toHaveLength(2)
})

const runtime = vi.hoisted(() => ({ text: vi.fn(), vision: vi.fn(), tokenizer: vi.fn() }))
vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    CLIPTextModelWithProjection: { from_pretrained: runtime.text },
    CLIPVisionModelWithProjection: { from_pretrained: runtime.vision },
    AutoTokenizer: { from_pretrained: runtime.tokenizer },
    Tensor: class { dispose() {} },
}))

it('runs the web worker, rejects long prompts before inference, releases tensors and retries', async () => {
    const dispose = vi.fn()
    runtime.tokenizer.mockRejectedValueOnce(new Error('Unavailable tokenizer')).mockResolvedValue((text: string) => ({ input_ids: { dims: [1, text.length], dispose } }))
    const model = vi.fn().mockResolvedValue({ text_embeds: { data: output.map(x => x * 20), dims: [1, 512], dispose } })
    runtime.text.mockResolvedValue(model)
    const encoder = new ImageEmbedding()
    try {
        await expect(encoder.embedText('blue')).rejects.toThrow('Unavailable tokenizer')
        expect(encoder.textReady).toBe(false)
        await expect(encoder.embedText('x'.repeat(78))).rejects.toMatchObject({ code: 'ERR_AI_TOKEN_LIMIT' })
        expect(model).not.toHaveBeenCalled()
        const result = await encoder.embedText('blue')
        expect(result.output[0]).toBe(1)
        expect(runtime.text).toHaveBeenCalledExactlyOnceWith(clipModel, expect.objectContaining({ device: 'wasm', revision: models[clipModel].revision, dtype: 'q8' }))
        expect(runtime.vision).not.toHaveBeenCalled()
        expect(dispose).toHaveBeenCalledTimes(3)
    }
    finally {
        encoder.terminate()
    }
})
