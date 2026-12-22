import type { PreTrainedModel, ProgressInfo } from '@huggingface/transformers'
import type { RuntimeOptions } from '../models'
import { env, LogLevel } from '@huggingface/transformers'
import { assetRoot } from '../assetRoot'
import { getInferenceCapabilities } from '../models'

export { reportError } from './common'

// Warm WASM can run every decoder step as a microtask. Only a task boundary lets cancel messages in.
export const allowCancellation = (model: Pick<PreTrainedModel, 'forward'>) => {
    const forward = model.forward.bind(model)
    let lastYield = performance.now()
    model.forward = async (inputs) => {
        if (performance.now() - lastYield >= 50) {
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            lastYield = performance.now()
        }
        return forward(inputs)
    }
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
