import { expect, it, vi } from 'vitest'
import { RemoveBackground } from '../src'

const runtime = vi.hoisted(() => ({
    loadModel: vi.fn(),
    loadImage: vi.fn(async () => ({ width: 1, height: 1, toCanvas: vi.fn() })),
    process: vi.fn(async () => ({ pixel_values: [1] })),
    resize: vi.fn(async () => ({ data: [125] })),
}))

vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    AutoModel: { from_pretrained: runtime.loadModel },
    AutoImageProcessor: { from_pretrained: async () => runtime.process },
    RawImage: {
        fromURL: runtime.loadImage,
        fromTensor: () => ({ resize: runtime.resize }),
    },
}))

it.each(['cancelled', 'superseded'])('prevents a %s image from overwriting the canvas after GPU work completes', async (scenario) => {
    vi.clearAllMocks()
    // The test double for a transferred canvas is not structured-cloneable.
    vi.stubEnv('VITEST_WEB_WORKER_CLONE', 'none')
    const canvas = document.createElement('canvas')
    const paint = vi.fn()
    const target = { getContext: () => ({ drawImage: paint }) }
    Object.defineProperty(canvas, 'transferControlToOffscreen', { value: () => target })
    const pixels = { data: new Uint8ClampedArray([10, 20, 30, 255]) }
    const draw = vi.fn()
    const context = { drawImage: draw, getImageData: () => pixels, putImageData: vi.fn() }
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
        expect(pixels.data[3]).toBe(125)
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
        vi.unstubAllEnvs()
        vi.unstubAllGlobals()
    }
})

it('skips preprocessing if the request was cancelled during decoding', async () => {
    vi.clearAllMocks()
    const decoded = Promise.withResolvers<void>()
    runtime.loadImage.mockImplementationOnce(async () => {
        await decoded.promise
        return { width: 1, height: 1, toCanvas: vi.fn() }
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
