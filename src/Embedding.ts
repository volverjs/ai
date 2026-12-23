import type { EmbeddingOptions } from './models'
import type { EmbeddingInputEvent, EmbeddingRequest } from './types'
import { embeddingIdentity, modelInfo, models, runtimeOptions, vectorSpace } from './models'
import { MAX_EMBEDDING_BATCH_SIZE } from './types'
import { WorkerProxy } from './WorkerProxy'
import EmbeddingWorker from './workers/embedding?worker'

export { embeddingIdentity } from './models'

export class Embedding extends WorkerProxy<Float32Array[]> {
    private readonly options: EmbeddingOptions

    constructor(options: EmbeddingOptions) {
        super()
        if (modelInfo(options.model)?.task !== 'embedding') {
            throw new TypeError('Choose an embedding model from the catalog')
        }
        this.options = { ...runtimeOptions(options), model: options.model }
        this.attachWorker(new EmbeddingWorker())
    }

    get dimensions() {
        return models[this.options.model].dimensions
    }

    get indexIdentity() {
        return embeddingIdentity(this.options.model)
    }

    get cacheIdentity() {
        const { model, modelBaseUrl, device } = this.options
        return JSON.stringify([...vectorSpace(model), modelBaseUrl, device])
    }

    public init(config?: EmbeddingRequest) {
        return this.initialize(() => {
            this.worker.postMessage({ action: 'init', options: this.options } satisfies EmbeddingInputEvent)
        }, config)
    }

    /** One normalized vector per input, in input order. */
    public async embed(input: string | readonly string[], config?: EmbeddingRequest) {
        config?.signal?.throwIfAborted()
        const texts = typeof input === 'string' ? [input] : [...input]
        if (!texts.length || texts.length > MAX_EMBEDDING_BATCH_SIZE) {
            throw new RangeError(`Provide 1 to ${MAX_EMBEDDING_BATCH_SIZE} texts per batch`)
        }
        if (texts.some(text => typeof text !== 'string' || !text.trim())) {
            throw new TypeError('Embedding inputs must be non-empty strings')
        }
        await this.init(config)
        return this.request((key) => {
            this.worker.postMessage({ action: 'embed', texts, key } satisfies EmbeddingInputEvent)
        }, config)
    }
}
