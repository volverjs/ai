import { afterEach, describe, expect, it, vi } from 'vitest'
import { getInferenceCapabilities, getTranslationCapabilities, modelInfo, models, Translator } from '../src'
import { loadOptions } from '../src/workers/runtime'
import { controlWorkers } from './controlledWorker'

vi.mock('@huggingface/transformers', () => ({
    LogLevel: { NONE: 50 },
    env: { backends: { onnx: { wasm: { wasmPaths: { wasm: 'ort-wasm-simd-threaded.asyncify.wasm' } } } } },
}))

const workerOf = controlWorkers()
const model = 'Xenova/modnet'
const translation = 'Xenova/opus-mt-en-it'

afterEach(() => vi.restoreAllMocks())

describe('model catalog and device selection', () => {
    it('pins model revisions and never chooses restricted weights implicitly', async () => {
        for (const info of Object.values(models)) {
            expect(info.revision).toMatch(/^[a-f0-9]{40}$/)
            expect(info.weightsBytes).toBeGreaterThan(0)
        }
        expect(modelInfo('constructor')).toBeUndefined()
        const translator = new Translator()
        await expect(translator.init()).rejects.toThrow('explicitly')
        expect(workerOf(translator).messages).toHaveLength(0)
        translator.terminate()
    })

    it('keeps the general-purpose U-2-Netp model on WASM without changing portrait defaults', async () => {
        const id = 'BritishWerewolf/U-2-Netp'
        const requestAdapter = vi.fn().mockResolvedValue({})
        vi.stubGlobal('navigator', { gpu: { requestAdapter } })
        expect(await loadOptions(id)).toEqual({ revision: models[id].revision, device: 'wasm', dtype: 'fp32' })
        expect((await getInferenceCapabilities(id, 'webgpu')).device).toBeNull()
        expect(requestAdapter).not.toHaveBeenCalled()
        await expect(getTranslationCapabilities({ from: 'en', to: 'it', model: id })).resolves.toMatchObject({ provider: null })
    })

    it('checks adapters and rejects forced WebGPU for WASM-only models', async () => {
        const requestAdapter = vi.fn().mockResolvedValue({})
        vi.stubGlobal('navigator', { gpu: { requestAdapter } })
        expect((await getInferenceCapabilities(model)).device).toBe('webgpu')
        expect((await getInferenceCapabilities(model, 'wasm')).device).toBe('wasm')
        expect((await getInferenceCapabilities(translation, 'webgpu')).device).toBeNull()
        expect(requestAdapter).toHaveBeenCalledOnce()
        await expect(getTranslationCapabilities({ from: 'en', to: 'it', model: translation, device: 'webgpu' })).resolves.toMatchObject({ provider: null })
    })

    it('falls back only during device selection and reports missing hardware', async () => {
        vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockRejectedValue(new Error('no adapter')) } })
        expect((await getInferenceCapabilities(model)).device).toBe('wasm')
        expect((await getInferenceCapabilities(model, 'webgpu')).device).toBeNull()
        vi.stubGlobal('WebAssembly', undefined)
        vi.stubGlobal('navigator', { gpu: { requestAdapter: vi.fn().mockResolvedValue({}) } })
        expect((await getInferenceCapabilities(model)).device).toBeNull()
        expect((await getInferenceCapabilities(model, 'webgpu')).device).toBeNull()
    })

    it.each(['', '  ', '/mirror?', '/mirror#', 'https://user@example.com/', 'file:///local'])('rejects invalid mirror %j rather than contacting a default host', async (base) => {
        await expect(loadOptions(translation, { modelBaseUrl: base })).rejects.toThrow(TypeError)
        await expect(loadOptions(translation, { wasmBaseUrl: base })).rejects.toThrow(TypeError)
    })

    it('pins metadata, weights and runtime paths when using a mirror', async () => {
        const { env } = await import('@huggingface/transformers')
        const runtime = await loadOptions(translation, {
            modelBaseUrl: 'https://models.example.org/local',
            wasmBaseUrl: 'https://models.example.org/ort////',
        })
        expect(runtime).toEqual({ revision: models[translation].revision, dtype: 'q8', device: 'wasm' })
        expect(env.remoteHost).toBe('https://models.example.org/local/')
        expect(env.remotePathTemplate).toBe(`{model}/resolve/${runtime.revision}/`)
        expect(env.backends.onnx.wasm?.wasmPaths).toEqual({
            wasm: 'https://models.example.org/ort/ort-wasm-simd-threaded.asyncify.wasm',
            mjs: 'https://models.example.org/ort/ort-wasm-simd-threaded.asyncify.mjs',
        })
    })

    it('keeps self-hosted model and WASM roots in the worker init message', async () => {
        const options = { modelBaseUrl: '/models/', wasmBaseUrl: '/ort/', device: 'wasm' } as const
        const translator = new Translator({ model: translation, ...options })
        const worker = workerOf(translator)
        const pending = translator.init()
        expect(worker.messages[0].runtime).toEqual(options)
        worker.emit({ status: 'ready' })
        await pending
        translator.terminate()
    })
})
