import { availableParallelism } from 'node:os'
import { env, LogLevel, pipeline } from '@huggingface/transformers'
import { models } from '../models.js'
import { isNodeEmbeddingModel, verifiedDirectory } from './assets.js'

export const load = async (modelPath: string, id: string) => {
    if (!isNodeEmbeddingModel(id)) {
        throw new RangeError('Unsupported embedding model')
    }
    const info = models[id]
    const directory = await verifiedDirectory(modelPath, id, info)
    env.allowRemoteModels = false
    env.useFSCache = false
    env.logLevel = LogLevel.NONE
    const extract = await pipeline('feature-extraction', directory, {
        local_files_only: true,
        device: 'cpu',
        dtype: info.dtype,
        session_options: { intraOpNumThreads: Math.min(4, availableParallelism()) },
    })
    const { pooling, normalize, dimensions } = info
    return async (texts: string[]) => {
        const tensor = await extract(texts, { pooling, normalize })
        try {
            const { data, dims } = tensor
            if (!(data instanceof Float32Array) || dims.length !== 2 || dims[0] !== texts.length || dims[1] !== dimensions || data.length !== texts.length * dimensions) {
                throw new TypeError('Unexpected embedding tensor shape or type')
            }
            return data.slice()
        }
        finally {
            tensor.dispose()
        }
    }
}
