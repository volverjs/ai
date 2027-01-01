export const clipModel = 'Xenova/clip-vit-base-patch32'

export const models = {
    [clipModel]: {
        task: 'image-embedding',
        revision: '6b7c523703ae26e39be4b03774966f8571c7f523',
        license: 'MIT (conversion); see upstream CLIP research limitations',
        weightsBytes: 89117001 + 64504507,
        visionBytes: 89117001,
        textBytes: 64504507,
        dtype: 'q8',
        devices: ['wasm'],
        dimensions: 512,
    },
    'Xenova/opus-mt-en-it': {
        task: 'translation',
        revision: '075406e3c8c2c30634d4a1bd8f00c21d9e162011',
        license: 'Apache-2.0 (upstream)',
        weightsBytes: 128567498,
        dtype: 'q8',
        devices: ['wasm'],
    },
    'Xenova/opus-mt-it-en': {
        task: 'translation',
        revision: 'fd0b89b9c052adc1f2f64152f555aa17353728be',
        license: 'Apache-2.0 (upstream)',
        weightsBytes: 128921130,
        dtype: 'q8',
        devices: ['wasm'],
    },
    'Xenova/nllb-200-distilled-600M': {
        task: 'translation',
        revision: '261c31d1a5732c67cdd16d80e8d6088507c7ccea',
        license: 'CC-BY-NC-4.0',
        weightsBytes: 894626254,
        dtype: 'q8',
        devices: ['wasm'],
    },
    'Xenova/whisper-tiny': {
        task: 'automatic-speech-recognition',
        revision: '5332fcc35e32a33b86612b9a57a89be7906102b1',
        license: 'Apache-2.0',
        weightsBytes: 40852675,
        dtype: 'q8',
        devices: ['wasm'],
    },
    'Xenova/paraphrase-multilingual-MiniLM-L12-v2': {
        task: 'embedding',
        revision: '2c4055b12046f11709e9df2c122e59ffbdc2f900',
        license: 'Apache-2.0 (upstream)',
        weightsBytes: 118308126,
        dtype: 'q8',
        devices: ['wasm'],
        dimensions: 384,
        pooling: 'mean',
        normalize: true,
    },
    'Xenova/all-MiniLM-L6-v2': {
        task: 'embedding',
        revision: '751bff37182d3f1213fa05d7196b954e230abad9',
        license: 'Apache-2.0',
        weightsBytes: 22972370,
        dtype: 'q8',
        devices: ['wasm'],
        dimensions: 384,
        pooling: 'mean',
        normalize: true,
    },
    'Xenova/modnet': {
        task: 'background-removal',
        revision: 'fa2fa546052fba4c08921230a26cc69a333fca12',
        license: 'Apache-2.0',
        weightsBytes: 25888640,
        dtype: 'fp32',
        devices: ['webgpu', 'wasm'],
    },
    'BritishWerewolf/U-2-Netp': {
        task: 'background-removal',
        revision: '7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8',
        license: 'Apache-2.0',
        weightsBytes: 4574861,
        dtype: 'fp32',
        devices: ['wasm'],
    },
    'briaai/RMBG-1.4': {
        task: 'background-removal',
        revision: 'da1d078376e6691105a5530a374a010627fc60b5',
        license: 'BRIA RMBG 1.4 (commercial agreement required)',
        weightsBytes: 176153355,
        dtype: 'fp32',
        devices: ['webgpu', 'wasm'],
    },
} as const

export type ClipTower = 'clip-vision' | 'clip-text'
export const clipInfo = (tower: ClipTower) => {
    const model = models[clipModel]
    return { repository: clipModel, revision: model.revision, weightsBytes: tower === 'clip-vision' ? model.visionBytes : model.textBytes }
}

export type ModelId = keyof typeof models
type ModelsFor<Task extends (typeof models)[ModelId]['task']> = { [K in ModelId]: (typeof models)[K]['task'] extends Task ? K : never }[ModelId]
export type ImageModel = ModelsFor<'background-removal'>
export type EmbeddingModel = ModelsFor<'embedding'>
export type EmbeddingOptions = RuntimeOptions & { model: EmbeddingModel }
export type TranscriptionModel = ModelsFor<'automatic-speech-recognition'>
export type TranscriptionOptions = RuntimeOptions & { model: TranscriptionModel }
export type Device = 'wasm' | 'webgpu'
export type RuntimeOptions = {
    device?: Device | 'auto'
    modelBaseUrl?: string
    wasmBaseUrl?: string
}
export type ImageOptions = RuntimeOptions & { model?: ImageModel }

export const modelInfo = (id: string) => Object.hasOwn(models, id) ? models[id as ModelId] : undefined

export const vectorSpace = (model: EmbeddingModel) => {
    const { revision, dtype, pooling, normalize, dimensions } = models[model]
    return [model, revision, dtype, pooling, normalize, dimensions]
}

/** Portable identity for encoders using the exact catalog assets and pooling. */
export const embeddingIdentity = (model: EmbeddingModel) => JSON.stringify(vectorSpace(model))

export const runtimeOptions = (options: RuntimeOptions) => ({
    device: options.device,
    modelBaseUrl: options.modelBaseUrl,
    wasmBaseUrl: options.wasmBaseUrl,
})

export const getInferenceCapabilities = async (id: string, requested: RuntimeOptions['device'] = 'auto') => {
    const model = modelInfo(id)
    const supported: readonly Device[] = model?.devices ?? ['wasm']
    const wasm = typeof WebAssembly !== 'undefined'
    let webgpu = false
    // ONNX Runtime Web also requires WebAssembly for its WebGPU backend.
    if (wasm && requested !== 'wasm' && supported.includes('webgpu')) {
        try {
            webgpu = !!await globalThis.navigator?.gpu?.requestAdapter()
        }
        catch {
            webgpu = false
        }
    }
    const fallback = requested !== 'webgpu' && wasm ? 'wasm' : null
    const device = webgpu ? 'webgpu' : fallback
    return { model, device, wasm, webgpu } as const
}
