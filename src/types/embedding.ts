import type { EmbeddingOptions } from '../models.js'
import type { WorkerProgressEvent } from './worker.js'

export const MAX_EMBEDDING_BATCH_SIZE = 16

export type EmbeddingRequest = {
    signal?: AbortSignal
    onProgress?: (event: WorkerProgressEvent) => void
}

export type EmbeddingInputEvent
    = | { action: 'init', options: EmbeddingOptions }
        | { action: 'embed', key: string, texts: string[] }
        | { action: 'cancel', key: string }
