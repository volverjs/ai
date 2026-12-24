import type { ImageModel } from '../src'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { MAX_IMAGE_BYTES, RemoveBackground } from '../src'
import { applyMatte } from '../src/workers/imageMatte'

const runtime = vi.hoisted(() => ({
    loadModel: vi.fn(),
    loadProcessor: vi.fn(),
    model: vi.fn(),
    process: vi.fn(),
    resize: vi.fn(),
}))

vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    AutoModel: { from_pretrained: runtime.loadModel },
    AutoImageProcessor: { from_pretrained: runtime.loadProcessor },
    RawImage: class {
        constructor(public data: Uint8ClampedArray) {}
    },
}))

const matte = (values = [125 / 255], width = 1) => ({
    dims: [1, 1, values.length / width, width],
    data: new Float32Array(values),
    dispose: vi.fn(),
})
const fetchImage = vi.fn()
const decode = vi.fn()
const close = vi.fn()
const draw = vi.fn()
const dispose = vi.fn()
const put = vi.fn()
const encode = vi.fn()
const canvases: { width: number }[] = []
const source = { data: new Uint8ClampedArray(4), width: 1, height: 1 }
const setup = (model?: ImageModel) => {
    const remover = new RemoveBackground({ model })
    onTestFinished(() => remover.terminate())
    return remover
}

beforeEach(() => {
    vi.resetAllMocks()
    canvases.length = 0
    source.data.set([10, 20, 30, 255])
    runtime.resize.mockReturnValue([1, 1])
    runtime.loadProcessor.mockResolvedValue(Object.assign(runtime.process, { get_resize_output_image_size: runtime.resize, do_pad: false }))
    runtime.process.mockImplementation(async (image) => {
        // Transformers.js replaces the RGBA buffer when converting to RGB.
        image.data = image.data.slice(0, 3)
        return { pixel_values: { dispose } }
    })
    runtime.model.mockImplementation(async () => ({ mask: matte() }))
    runtime.loadModel.mockResolvedValue(Object.assign(runtime.model, {
        sessions: { model: { inputNames: ['input'], outputNames: ['mask'] } },
    }))
    vi.stubGlobal('fetch', fetchImage.mockImplementation(async () => new Response('png')))
    vi.stubGlobal('createImageBitmap', decode.mockResolvedValue({ width: 1, height: 1, close }))
    encode.mockResolvedValue(new Blob(['result']))
    vi.stubGlobal('OffscreenCanvas', class {
        constructor(public width: number, public height: number) {
            canvases.push(this)
        }

        getContext = () => ({ drawImage: draw, getImageData: () => ({ ...source, data: source.data.slice() }), putImageData: put })
        convertToBlob = encode
    })
})

afterEach(() => vi.unstubAllGlobals())

it.each(['cancelled', 'superseded'])('serializes decoding and prevents a %s image from overwriting the canvas', async (scenario) => {
    const remover = setup()
    const canvas = document.createElement('canvas')
    const paint = vi.fn()
    const target = { getContext: () => ({ putImageData: paint }) }
    Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => target })
    const controller = new AbortController()
    const inFlight = Promise.withResolvers<void>()
    const mask = matte()
    const extra = matte()
    runtime.model.mockReturnValueOnce(inFlight.promise.then(() => ({ mask, extra })))
    const first = remover.predict('first', { canvas, signal: controller.signal })
    await vi.waitFor(() => expect(runtime.model).toHaveBeenCalledOnce())
    if (scenario === 'cancelled') {
        controller.abort()
        await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    }
    const second = remover.predict('second')
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(fetchImage).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(paint).not.toHaveBeenCalled()
    inFlight.resolve()
    if (scenario === 'superseded') {
        await expect(first).resolves.toMatchObject({ status: 'result' })
    }
    await second
    expect(paint).toHaveBeenCalledOnce()
    expect(paint.mock.calls[0][0].data[3]).toBe(125)
    expect(encode).toHaveBeenCalledTimes(scenario === 'cancelled' ? 1 : 2)
    expect(runtime.loadModel).toHaveBeenCalledOnce()
    expect(mask.dispose).toHaveBeenCalledOnce()
    expect(extra.dispose).toHaveBeenCalledOnce()
    expect(dispose).toHaveBeenCalledTimes(2)
    expect(canvases.map(canvas => canvas.width)).toEqual([0, 0])
})

it('refines the same pixels for the preview and the encoder without changing subsequent requests', async () => {
    const remover = setup('BritishWerewolf/U-2-Netp')
    const canvas = document.createElement('canvas')
    const paint = vi.fn()
    Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => ({ getContext: () => ({ putImageData: paint }) }) })
    runtime.model.mockImplementation(async () => ({ mask: matte([250 / 255]) }))
    // postMessage transfers the preview buffer, detaching the worker's copy after encoding.
    const opacity: number[] = []
    put.mockImplementation((pixels: ImageData) => opacity.push(pixels.data[3]))
    await remover.predict('photo', { canvas, type: 'image/webp', quality: 0.9, refineEdges: true })
    expect(encode).toHaveBeenCalledExactlyOnceWith({ type: 'image/webp', quality: 0.9 })
    expect(paint.mock.calls[0][0].data[3]).toBe(255)
    await remover.predict('photo')
    source.data[3] = 128
    await remover.predict('photo', { refineEdges: true })
    expect(opacity).toEqual([255, 250, 125])
    expect(runtime.loadModel).toHaveBeenCalledOnce()
})

it('keeps MODNet in NCHW layout on WebGPU', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } })
    await setup().init()
    expect(runtime.loadModel).toHaveBeenCalledWith('Xenova/modnet', expect.objectContaining({
        device: 'webgpu',
        session_options: { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] },
    }))
})

it.each([[240, 320], [320, 213]])('excludes padding from a %i by %i matte and preserves source alpha', async (height, width) => {
    runtime.loadProcessor.mockResolvedValueOnce(Object.assign(runtime.process, { do_pad: true }))
    runtime.process.mockResolvedValueOnce({ pixel_values: { dispose }, reshaped_input_sizes: [[height, width]] })
    const mask = matte(Array.from<number>({ length: 320 * 320 }).fill(0), 320)
    for (let y = Math.floor((height - 1) / 2); y <= height / 2; y++) {
        mask.data.fill(125 / 255, y * 320 + Math.floor((width - 1) / 2), y * 320 + Math.floor(width / 2) + 1)
    }
    runtime.model.mockResolvedValueOnce({ mask })
    source.data[3] = 128
    await setup('BritishWerewolf/U-2-Netp').predict('photo')
    expect(put.mock.calls[0][0].data[3]).toBe(63)
})

it.each([[0, 0], [128, 63], [255, 125]])('composes the matte with source alpha %i before RGB conversion can discard it', async (alpha, expected) => {
    source.data[3] = alpha
    await setup().predict('transparent.png')
    expect([...put.mock.calls[0][0].data]).toEqual([10, 20, 30, expected])
})

it('interpolates soft edges at pixel centers without sampling bottom or right padding', () => {
    const pixels = { width: 4, height: 4, data: new Uint8ClampedArray(64).fill(255) }
    applyMatte(pixels, matte([0, 1, 0, 1, 0, 1, 0, 1, 0], 3), [2, 2])
    const alpha = [...pixels.data.filter((_, i) => i % 4 === 3)]
    const rows = [0, 4, 8, 12].map(offset => alpha.slice(offset, offset + 4))
    expect(rows).toEqual([
        [0, 64, 191, 255],
        [64, 96, 159, 191],
        [191, 159, 96, 64],
        [255, 191, 64, 0],
    ])
})

it('clamps out-of-range predictions and rejects invalid masks rather than corrupting pixels', () => {
    const pixels = { ...source, data: source.data.slice() }
    pixels.data[3] = 128
    applyMatte(pixels, matte([1.2]))
    expect(pixels.data[3]).toBe(128)
    applyMatte(pixels, matte([-0.2]))
    expect(pixels.data[3]).toBe(0)
    expect(() => applyMatte(pixels, matte([Number.NaN]))).toThrow(RangeError)
    expect(() => applyMatte(pixels, matte(), [1, 2])).toThrow(RangeError)
})

it('skips preprocessing and closes the bitmap on cancellation during decoding', async () => {
    const decoded = Promise.withResolvers<void>()
    decode.mockReturnValueOnce(decoded.promise.then(() => ({ width: 1, height: 1, close })))
    const controller = new AbortController()
    const task = setup().predict('slow', { signal: controller.signal })
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
    controller.abort()
    await expect(task).rejects.toMatchObject({ name: 'AbortError' })
    decoded.resolve()
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(runtime.process).not.toHaveBeenCalled()
    expect(canvases).toEqual([])
})

it('removes queued work and interrupts an active fetch without blocking the next job', async () => {
    fetchImage.mockImplementationOnce((_, { signal }) => new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const remover = setup()
    const active = new AbortController()
    const queued = new AbortController()
    const first = remover.predict('fetching', { signal: active.signal })
    const second = remover.predict('queued', { signal: queued.signal })
    const last = remover.predict('last')
    await vi.waitFor(() => expect(fetchImage).toHaveBeenCalledOnce())
    queued.abort()
    await expect(second).rejects.toMatchObject({ name: 'AbortError' })
    active.abort()
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    await last
    expect(fetchImage.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(['/fetching', '/last'])
    expect(decode).toHaveBeenCalledOnce()
})

it('holds the queue through encoding and recovers after a non-cloneable runtime failure', async () => {
    const remover = setup()
    const failed = Promise.withResolvers<Blob>()
    encode.mockReturnValueOnce(failed.promise)
    const first = remover.predict('bad')
    const second = remover.predict('good')
    await vi.waitFor(() => expect(encode).toHaveBeenCalledOnce())
    expect(fetchImage).toHaveBeenCalledOnce()
    failed.reject(new RangeError('encode failed', { cause: () => {} }))
    await expect(first).rejects.toMatchObject({ name: 'RangeError', message: 'encode failed' })
    await expect(second).resolves.toMatchObject({ status: 'result' })
    expect(canvases.map(canvas => canvas.width)).toEqual([0, 0])
    expect(close).toHaveBeenCalledTimes(2)
})

it('releases temporary resources and reuses the worker after draw, inference and mask errors', async () => {
    const remover = setup()
    draw.mockImplementationOnce(() => {
        throw new Error('draw failed')
    })
    const mask = matte([Number.NaN])
    runtime.model.mockRejectedValueOnce(new Error('model failed')).mockResolvedValueOnce({ mask })
    await expect(remover.predict('one')).rejects.toThrow('draw failed')
    await expect(remover.predict('two')).rejects.toThrow('model failed')
    await expect(remover.predict('three')).rejects.toThrow('Non-finite')
    await remover.predict('four')
    expect(close).toHaveBeenCalledTimes(4)
    expect(dispose).toHaveBeenCalledTimes(3)
    expect(mask.dispose).toHaveBeenCalledOnce()
    expect(canvases.map(canvas => canvas.width)).toEqual([0, 0, 0, 0])
    expect(encode).toHaveBeenCalledOnce()
})

it('keeps the HTTP status without exposing the URL or cancellation diagnostics', async () => {
    const cancel = vi.fn().mockRejectedValue(new Error('private stream details'))
    fetchImage.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 404 }))
    await expect(setup().predict('/image?private=1')).rejects.toMatchObject({ message: 'Cannot read image (HTTP 404)' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(decode).not.toHaveBeenCalled()
})

it.each([200, 204])('rejects empty HTTP %i images before decoding', async (status) => {
    const body = status === 204 ? null : new ReadableStream({ start: controller => controller.close() })
    fetchImage.mockResolvedValueOnce(new Response(body, { status }))
    await expect(setup().predict('empty')).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_INVALID' })
    expect(decode).not.toHaveBeenCalled()
})

it.each(['fetch', 'stream'])('redacts %s failures without treating them as invalid images', async (stage) => {
    const error = new TypeError('Network failure at /photo?private=1')
    if (stage === 'fetch') {
        fetchImage.mockRejectedValueOnce(error)
    }
    else {
        fetchImage.mockResolvedValueOnce(new Response(new ReadableStream({ pull: controller => controller.error(error) })))
    }
    const remover = setup()
    const failure = remover.predict('/photo?private=1')
    await expect(failure).rejects.toMatchObject({ message: 'Cannot fetch image' })
    await expect(failure).rejects.not.toHaveProperty('code')
    expect(decode).not.toHaveBeenCalled()
    await expect(remover.predict('valid')).resolves.toMatchObject({ status: 'result' })
})

it('reports a safe decode error across the worker boundary and can retry', async () => {
    const remover = setup()
    decode.mockRejectedValueOnce(new DOMException('private input details', 'InvalidStateError'))
    await expect(remover.predict('invalid')).rejects.toMatchObject({
        code: 'ERR_AI_IMAGE_INVALID',
        message: 'Cannot decode the image. Choose a valid, supported image.',
    })
    expect(runtime.process).not.toHaveBeenCalled()
    await expect(remover.predict('valid')).resolves.toMatchObject({ status: 'result' })
})

it.each([
    new RangeError('allocation failure: private details'),
    new DOMException('The ImageBitmap could not be allocated.', 'InvalidStateError'),
])('keeps $name allocation failures separate from invalid inputs without leaking details', async (error) => {
    decode.mockRejectedValueOnce(error)
    const failure = setup().predict('valid')
    await expect(failure).rejects.toMatchObject({ message: 'Image decoder failed' })
    await expect(failure).rejects.not.toHaveProperty('code')
})

it.each([false, true])('enforces the actual byte count before decoding even if cancellation rejects (%s)', async (rejectCancel) => {
    const cancel = vi.fn(async () => {
        if (rejectCancel) {
            throw new Error('private stream details')
        }
    })
    const chunk = new Uint8Array(1024 * 1024)
    let read = 0
    const body = new ReadableStream({
        pull(controller) {
            if (++read > MAX_IMAGE_BYTES / chunk.length + 2) {
                controller.close()
            }
            else {
                controller.enqueue(chunk)
            }
        },
        cancel,
    })
    fetchImage.mockResolvedValueOnce(new Response(body))
    await expect(setup().predict('large')).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_LIMIT', message: expect.stringContaining('25 MiB') })
    expect(cancel).toHaveBeenCalledOnce()
    expect(decode).not.toHaveBeenCalled()
})

it.each([[8193, 10], [10, 8193], [4096, 4097]])('rejects a %i by %i bitmap before allocating a canvas', async (width, height) => {
    decode.mockResolvedValueOnce({ width, height, close })
    await expect(setup().predict('large')).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_LIMIT', message: expect.stringContaining('pixels') })
    expect(close).toHaveBeenCalledOnce()
    expect(canvases).toEqual([])
})

it.each([[512, 262144], [320, 0]])('rejects a %i by %i model input before preprocessing', async (width, height) => {
    runtime.resize.mockReturnValueOnce([width, height])
    await expect(setup().predict('strip')).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_ASPECT_RATIO', message: expect.stringContaining('aspect ratio') })
    expect(close).toHaveBeenCalledOnce()
    expect(runtime.process).not.toHaveBeenCalled()
    expect(canvases[0].width).toBe(0)
})
