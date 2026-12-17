import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { env, LogLevel, pipeline } from '@huggingface/transformers'
import { embeddingIdentity, modelInfo } from '@volverjs/ai'

export const multilingual = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'

const verifyWeights = async (root, id, model) => {
    const path = resolve(root, 'onnx/model_quantized.onnx')
    if ((await stat(path)).size !== model.weightsBytes) {
        throw new Error('Unexpected size for the local embedding model')
    }
    if (id === multilingual) {
        const hash = createHash('sha256')
        for await (const chunk of createReadStream(path)) {
            hash.update(chunk)
        }
        if (hash.digest('hex') !== '66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc') {
            throw new Error('Unexpected MiniLM weights')
        }
    }
}

export const searchEncoder = (mirror, id = multilingual) => {
    const model = modelInfo(id)
    if (model?.task !== 'embedding') {
        throw new TypeError('Choose an embedding model from the catalog')
    }
    const { dimensions, pooling, normalize, dtype } = model
    let extract
    const init = async () => {
        if (!extract) {
            const root = resolve(await realpath(mirror), id, 'resolve', model.revision)
            if (await realpath(root) !== root) {
                throw new Error('Model directories must not be symbolic links')
            }
            const assets = await readdir(root, { recursive: true, withFileTypes: true })
            if (assets.some(entry => !entry.isDirectory() && !entry.isFile())) {
                throw new Error('Model assets must be regular files or directories')
            }
            await verifyWeights(root, id, model)
            env.allowRemoteModels = false
            env.useFSCache = false
            env.logLevel = LogLevel.NONE
            const start = performance.now()
            extract = await pipeline('feature-extraction', root, {
                local_files_only: true,
                device: 'cpu',
                dtype,
                session_options: { intraOpNumThreads: 4 },
            })
            return performance.now() - start
        }
        return 0
    }
    return {
        dimensions,
        indexIdentity: embeddingIdentity(id),
        init,
        async embed(texts) {
            await init()
            const { data, dims } = await extract(texts, { pooling, normalize })
            if (!(data instanceof Float32Array) || dims.length !== 2 || dims[0] !== texts.length || dims[1] !== dimensions || data.length !== texts.length * dimensions) {
                throw new TypeError('Unexpected embedding tensor shape or type')
            }
            return { output: texts.map((_, i) => data.subarray(i * dimensions, (i + 1) * dimensions)) }
        },
        dispose: () => extract?.dispose(),
    }
}
