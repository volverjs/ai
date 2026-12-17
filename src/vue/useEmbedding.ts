import type { EmbeddingOptions } from '../models'
import { Embedding } from '../Embedding'
import { runtimeOptions } from '../models'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<Embedding>()

export const useEmbedding = (options: EmbeddingOptions & { global?: boolean }) => {
    const key = JSON.stringify([options.model, runtimeOptions(options)])
    const embedding = acquire(() => new Embedding(options), options.global, key)
    const { init: initialize, ...state } = useWorkerState(embedding)
    const init = () => initialize(signal => embedding.init({ signal }))
    const { run, reset, ...operation } = useLatest<Float32Array[]>([])
    const embed = (input: string | readonly string[]) => run(async signal => (await embedding.embed(input, { signal })).output)
    return { embedding, init, embed, reset, ...state, ...operation }
}
