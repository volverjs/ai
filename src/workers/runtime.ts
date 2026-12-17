import type { ProgressInfo } from '@huggingface/transformers'
import type { RuntimeOptions } from '../models'
import { env, LogLevel } from '@huggingface/transformers'
import { getInferenceCapabilities } from '../models'

const assetRoot = (base: string) => {
    const url = new URL(base, globalThis.location.origin)
    if (!base.trim() || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
        throw new TypeError('Asset roots must be HTTP(S) directories without credentials, queries or fragments')
    }
    const href = url.href
    let end = href.length
    while (href[end - 1] === '/') {
        end--
    }
    return `${href.slice(0, end)}/`
}

export const configureModelSource = (revision?: string, base?: string) => {
    // Transformers.js logs the input tensors on inference errors by default.
    env.logLevel = LogLevel.NONE
    env.allowLocalModels = false
    env.allowRemoteModels = true
    // Metadata probes in 4.x do not always receive the pipeline revision.
    if (revision === '.' || revision === '..' || revision === '') {
        throw new TypeError('Invalid model revision')
    }
    env.remotePathTemplate = `{model}/resolve/${revision ? encodeURIComponent(revision) : '{revision}'}/`
    if (base !== undefined) {
        env.remoteHost = assetRoot(base)
    }
}

// Only forward public file events. The pipeline emits 'ready' before construction.
export const reportProgress = (event: ProgressInfo) => {
    if (event.status === 'initiate' || event.status === 'progress' || event.status === 'done') {
        postMessage(event)
    }
}

export const loadOptions = async (id: string, options: RuntimeOptions = {}, customRevision?: string) => {
    const { device, model } = await getInferenceCapabilities(id, options.device)
    if (!device) {
        throw new DOMException('The requested inference device is not available for this model', 'NotSupportedError')
    }
    const revision = model?.revision ?? customRevision
    configureModelSource(revision, options.modelBaseUrl)
    if (options.wasmBaseUrl !== undefined) {
        const wasm = env.backends.onnx.wasm
        if (!wasm) {
            throw new Error('ONNX WebAssembly runtime unavailable')
        }
        const prefix = `${assetRoot(options.wasmBaseUrl)}ort-wasm-simd-threaded`
        const suffix = typeof wasm.wasmPaths === 'object' && String(wasm.wasmPaths.wasm).endsWith('.asyncify.wasm') ? '.asyncify' : ''
        wasm.wasmPaths = { wasm: `${prefix}${suffix}.wasm`, mjs: `${prefix}${suffix}.mjs` }
    }
    return { revision, ...(model && { dtype: model.dtype }), device }
}
