import { expect, it, vi } from 'vitest'
import { RemoveBackground } from '../src'

const imageFixture = (alpha = 255) => ({
    width: 1,
    height: 1,
    alpha,
    clone() {
        return { ...this }
    },
    toCanvas() {
        return this.alpha
    },
})

const runtime = vi.hoisted(() => ({
    loadModel: vi.fn(),
    loadProcessor: vi.fn(),
    crop: vi.fn(),
    loadImage: vi.fn(async () => imageFixture()),
    process: vi.fn(async () => ({ pixel_values: [1] })),
    resize: vi.fn(async () => ({ data: [125] })),
}))

vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    AutoModel: { from_pretrained: runtime.loadModel },
    AutoImageProcessor: { from_pretrained: runtime.loadProcessor.mockResolvedValue(runtime.process) },
    RawImage: {
        fromURL: runtime.loadImage,
        fromTensor: () => ({ crop: runtime.crop, resize: runtime.resize }),
    },
}))

it.each(['cancelled', 'superseded'])('prevents a %s image from overwriting the canvas after GPU work completes', async (scenario) => {
    vi.clearAllMocks()
    const canvas = document.createElement('canvas')
    const paint = vi.fn()
    const target = { getContext: () => ({ putImageData: paint }) }
    Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => target })
    const draw = vi.fn()
    const getImageData = () => ({ data: new Uint8ClampedArray([10, 20, 30, 255]), width: 1, height: 1 })
    const context = { drawImage: draw, getImageData, putImageData: vi.fn() }
    vi.stubGlobal('OffscreenCanvas', class {
        getContext = () => context
        convertToBlob = async () => new Blob(['result'])
    })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')))
    const remover = new RemoveBackground()
    const controller = new AbortController()
    const result = { output: [{ mul: () => ({ to: vi.fn() }) }] }
    let release!: () => void
    const inFlight = new Promise<void>((resolve) => {
        release = resolve
    })
    const model = vi.fn().mockReturnValueOnce(inFlight.then(() => result)).mockResolvedValue(result)
    runtime.loadModel.mockResolvedValue(Object.assign(model, {
        sessions: { model: { inputNames: ['input'], outputNames: ['output'] } },
    }))
    try {
        const first = remover.predict('first', { canvas, signal: controller.signal })
        await vi.waitFor(() => expect(model).toHaveBeenCalledOnce())
        if (scenario === 'cancelled') {
            controller.abort()
            await expect(first).rejects.toMatchObject({ name: 'AbortError' })
        }
        await remover.predict('second')
        expect(paint).toHaveBeenCalledOnce()
        expect(paint.mock.calls[0][0].data[3]).toBe(125)
        release()
        if (scenario === 'superseded') {
            await expect(first).resolves.toMatchObject({ status: 'result' })
        }
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(paint).toHaveBeenCalledOnce()
        expect(runtime.resize).toHaveBeenCalledTimes(scenario === 'cancelled' ? 1 : 2)
        expect(draw).toHaveBeenCalledTimes(scenario === 'cancelled' ? 1 : 2)
        expect(runtime.loadModel).toHaveBeenCalledOnce()
    }
    finally {
        release()
        remover.terminate()
        vi.unstubAllGlobals()
    }
})

it('keeps MODNet in NCHW layout on WebGPU', async () => {
    vi.clearAllMocks()
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } })
    runtime.loadModel.mockResolvedValue({})
    const remover = new RemoveBackground()
    try {
        await remover.init()
        expect(runtime.loadModel).toHaveBeenCalledWith('Xenova/modnet', expect.objectContaining({
            device: 'webgpu',
            session_options: { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] },
        }))
    }
    finally {
        remover.terminate()
        vi.unstubAllGlobals()
    }
})

it.each([[240, 320], [320, 213]])('removes padding before resizing a %i by %i matte and preserves source alpha', async (height, width) => {
    vi.clearAllMocks()
    const process = Object.assign(async () => ({ pixel_values: [1], reshaped_input_sizes: [[height, width]] }), { do_pad: true })
    runtime.loadProcessor.mockResolvedValueOnce(process)
    runtime.crop.mockResolvedValueOnce({ resize: runtime.resize })
    const model = vi.fn().mockResolvedValue({ mask: [{ mul: () => ({ to: vi.fn() }) }] })
    runtime.loadModel.mockResolvedValueOnce(Object.assign(model, {
        sessions: { model: { inputNames: ['input.1'], outputNames: ['mask'] } },
    }))
    const rgba = new Uint8ClampedArray([10, 20, 30, 128])
    vi.stubGlobal('OffscreenCanvas', class {
        getContext = () => ({ drawImage: vi.fn(), getImageData: () => ({ data: rgba }), putImageData: vi.fn() })
        convertToBlob = async () => new Blob(['result'])
    })
    const remover = new RemoveBackground({ model: 'BritishWerewolf/U-2-Netp' })
    try {
        await remover.predict('photo')
        expect(runtime.crop).toHaveBeenCalledExactlyOnceWith([0, 0, width - 1, height - 1])
        expect(runtime.resize).toHaveBeenCalledExactlyOnceWith(1, 1)
        expect(rgba[3]).toBe(Math.round(128 * 125 / 255))
    }
    finally {
        remover.terminate()
        vi.unstubAllGlobals()
    }
})

it.each([[0, 0], [128, 63], [255, 125]])('composes the matte with source alpha %i before RGB conversion can discard it', async (alpha, expected) => {
    runtime.loadImage.mockResolvedValueOnce(imageFixture(alpha))
    runtime.loadProcessor.mockResolvedValueOnce(async (input: ReturnType<typeof imageFixture>) => {
        // Transformers.js converts its input to RGB in place. Drawing that image would restore alpha to 255.
        input.alpha = 255
        return { pixel_values: [1] }
    })
    const model = vi.fn().mockResolvedValue({ output: [{ mul: () => ({ to: vi.fn() }) }] })
    runtime.loadModel.mockResolvedValueOnce(Object.assign(model, {
        sessions: { model: { inputNames: ['input'], outputNames: ['output'] } },
    }))
    const rgba = new Uint8ClampedArray(4)
    vi.stubGlobal('OffscreenCanvas', class {
        getContext = () => ({
            drawImage: (sourceAlpha: number) => {
                rgba[3] = sourceAlpha
            },
            getImageData: () => ({ data: rgba }),
            putImageData: vi.fn(),
        })

        convertToBlob = async () => new Blob(['result'])
    })
    const remover = new RemoveBackground()
    try {
        await remover.predict('transparent.png')
        expect(rgba[3]).toBe(expected)
    }
    finally {
        remover.terminate()
        vi.unstubAllGlobals()
    }
})

it('skips preprocessing if the request was cancelled during decoding', async () => {
    vi.clearAllMocks()
    const decoded = Promise.withResolvers<void>()
    runtime.loadImage.mockImplementationOnce(async () => {
        await decoded.promise
        return imageFixture()
    })
    runtime.loadModel.mockResolvedValue({})
    const remover = new RemoveBackground()
    const controller = new AbortController()
    try {
        const task = remover.predict('slow', { signal: controller.signal })
        await vi.waitFor(() => expect(runtime.loadImage).toHaveBeenCalledOnce())
        controller.abort()
        await expect(task).rejects.toMatchObject({ name: 'AbortError' })
        decoded.resolve()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(runtime.process).not.toHaveBeenCalled()
    }
    finally {
        decoded.resolve()
        remover.terminate()
    }
})
