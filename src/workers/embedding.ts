import type { FeatureExtractionPipeline } from '@huggingface/transformers'
import type { EmbeddingModel } from '../models'
import type { EmbeddingInputEvent } from '../types'
import { pipeline } from '@huggingface/transformers'
import { modelInfo, models } from '../models'
import { WorkerStatus } from '../types'
import { loadOptions, reportProgress } from './runtime'

let extract: FeatureExtractionPipeline
let model: EmbeddingModel
const active = new Set<string>()

const embed = async (texts: string[], key: string) => {
    active.add(key)
    const { pooling, normalize, dimensions } = models[model]
    const { data, dims } = await extract(texts, { pooling, normalize })
    if (!active.has(key)) {
        return
    }
    if (!(data instanceof Float32Array) || dims.length !== 2 || dims[0] !== texts.length || dims[1] !== dimensions || data.length !== texts.length * dimensions) {
        throw new TypeError('Unexpected embedding tensor shape or type')
    }
    // Transfer a private buffer, not memory owned by the inference runtime.
    const vectors = data.slice()
    const output = texts.map((_, i) => vectors.subarray(i * dimensions, (i + 1) * dimensions))
    postMessage({ status: WorkerStatus.Result, output, key }, { transfer: [vectors.buffer] })
}

addEventListener('message', async ({ data }: MessageEvent<EmbeddingInputEvent>) => {
    if (data.action === 'cancel') {
        active.delete(data.key)
        return
    }
    try {
        if (data.action === 'init') {
            model = data.options.model
            if (modelInfo(model)?.task !== 'embedding') {
                throw new TypeError('Unknown embedding model')
            }
            extract = await pipeline('feature-extraction', model, {
                ...await loadOptions(model, data.options),
                progress_callback: reportProgress,
            })
            postMessage({ status: WorkerStatus.Ready })
        }
        else {
            await embed(data.texts, data.key)
        }
    }
    catch (error) {
        postMessage({ status: WorkerStatus.Error, error, key: data.action === 'embed' ? data.key : undefined })
    }
    finally {
        if (data.action === 'embed') {
            active.delete(data.key)
        }
    }
})
