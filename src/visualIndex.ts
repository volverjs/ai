import type { IndexData } from './indexSnapshot.js'
import type { Row } from './searchRecords.js'
import type { IndexProgress, SearchId, SearchResult } from './SemanticSearch.js'
import type { EmbeddingRequest } from './types/embedding.js'
import { InvalidIndexError, restoreIndex, serializeIndex } from './indexSnapshot.js'
import { recordId, topMatches, validateRanking } from './searchRecords.js'
import { abortable, combinedSignal, similarity } from './searchVectors.js'
import { checkedVector, checkPrompt, dimensions, isImageSpace } from './visual.js'

type Field<T> = keyof T & string
type Catalog<T> = { id: Field<T>, fingerprint: Field<T> }
type Request<Input> = { signal?: AbortSignal, onProgress?: Input extends Uint8Array ? never : EmbeddingRequest['onProgress'] }
type IndexOptions<T, Input> = Request<Input> & {
    id: Field<T>
    image: Field<T> | ((item: T, signal: AbortSignal) => Input | Promise<Input>)
    /** A stable, trusted revision of the image, required for portable indexes. */
    fingerprint?: Field<T>
    onIndexProgress?: (progress: IndexProgress) => void | Promise<void>
}
type SearchOptions<Input> = Request<Input> & { topK?: number, minScore?: number }
type Projection = Promise<{ output: Float32Array }>
type Encoder<Input> = {
    readonly indexIdentity: string
    embedImage: (input: Input, request: EmbeddingRequest) => Projection
    embedText: (text: string, request: EmbeddingRequest) => Projection
}
type Entry<T> = Row<T> & { vector: Float32Array }

const catalog = <T extends object>(items: readonly T[], identity: string, id: Field<T>, fingerprint?: Field<T>) => {
    const ids = new Set<SearchId>()
    const rows = Array.from(items, (item, index) => {
        const key = recordId(item, id, ids, index)
        if (fingerprint === undefined) {
            return { id: key, item, text: '' }
        }
        const value = Object.hasOwn(item, fingerprint) ? item[fingerprint] : undefined
        if (typeof value !== 'string' || value.length > 256 || !value.trim()) {
            throw new TypeError(`Invalid image fingerprint at row ${index + 1}`)
        }
        return { id: key, item, text: value }
    })
    const schema = fingerprint === undefined ? undefined : JSON.stringify(['visual-v1', identity, id, fingerprint])
    return { rows, schema }
}

/** An experimental exact cosine index. The caller owns the encoder and the catalog. */
export class VisualIndex<T extends object, Input> {
    private entries: Entry<T>[] = []
    private schema?: string
    private snapshot = new AbortController()
    private building?: AbortController
    private readonly identity: string

    constructor(private readonly encoder: Encoder<Input>) {
        this.identity = encoder.indexIdentity
        if (!isImageSpace(this.identity)) {
            throw new TypeError('Expected a matching image encoder')
        }
    }

    private checkIdentity() {
        if (this.encoder.indexIdentity !== this.identity) {
            throw new TypeError('Image framing changed. Create a new image index.')
        }
    }

    get size() { return this.entries.length }
    get vectorBytes() { return this.size * dimensions * Float32Array.BYTES_PER_ELEMENT }

    /** Read one image at a time. A failed or interrupted build leaves the previous index intact. */
    async index(items: readonly T[], { id, image, fingerprint, signal, onProgress, onIndexProgress }: IndexOptions<T, Input>) {
        signal?.throwIfAborted()
        const { rows, schema } = catalog(items, this.identity, id, fingerprint)
        return this.build(schema, signal, async (active) => {
            const entries: Entry<T>[] = []
            for (const row of rows) {
                active.throwIfAborted()
                const input = typeof image === 'function'
                    ? await abortable(Promise.resolve(image(row.item, active)), active)
                    : Object.hasOwn(row.item, image) && row.item[image]
                active.throwIfAborted()
                if (!input || typeof input !== 'object') {
                    throw new TypeError(`Expected a local image at row ${entries.length + 1}`)
                }
                this.checkIdentity()
                const result = await abortable(this.encoder.embedImage(input as Input, { signal: active, onProgress }), active)
                active.throwIfAborted()
                this.checkIdentity()
                entries.push({ ...row, vector: checkedVector(result.output) })
                const pending = onIndexProgress?.({ processed: entries.length, total: rows.length })
                if (pending) {
                    await abortable(pending, active)
                }
            }
            return entries
        })
    }

    async exportIndex({ signal }: { signal?: AbortSignal } = {}) {
        signal?.throwIfAborted()
        if (!this.schema) {
            throw new TypeError('Build an image index with a fingerprint field before exporting')
        }
        return serializeIndex(this.schema, this.entries, combinedSignal(this.snapshot, signal))
    }

    /** Import only matching IDs and revisions. No image bytes or inference are needed. */
    async importIndex(data: IndexData, items: readonly T[], { id, fingerprint, signal }: Catalog<T> & { signal?: AbortSignal }) {
        signal?.throwIfAborted()
        const { rows, schema } = catalog(items, this.identity, id, fingerprint)
        if (!schema || !(data instanceof ArrayBuffer || data instanceof Uint8Array)) {
            throw new TypeError('Provide a binary image index and a fingerprint field')
        }
        return this.build(schema, signal, async (active) => {
            const { complete, vectors } = await restoreIndex(data, schema, rows, dimensions, active)
            if (!complete) {
                throw new InvalidIndexError('Image index does not match the catalog')
            }
            return rows.map((row, i) => ({ ...row, vector: vectors[i]! }))
        })
    }

    private async build(schema: string | undefined, signal: AbortSignal | undefined, prepare: (active: AbortSignal) => Promise<Entry<T>[]>) {
        const current = new AbortController()
        const previous = this.building
        const active = combinedSignal(current, signal)
        this.building = current
        previous?.abort()
        try {
            active.throwIfAborted()
            this.checkIdentity()
            const entries = await prepare(active)
            active.throwIfAborted()
            this.checkIdentity()
            this.replace(entries, schema)
            return entries.length
        }
        finally {
            if (this.building === current) {
                this.building = undefined
            }
        }
    }

    async search(query: Input | string, options: SearchOptions<Input> = {}): Promise<SearchResult<T>[]> {
        const signal = combinedSignal(this.snapshot, options.signal)
        signal.throwIfAborted()
        const { topK, minScore } = validateRanking(options)
        if (typeof query === 'string') {
            checkPrompt(query)
        }
        if (!this.size) {
            return []
        }
        this.checkIdentity()
        const request = { signal, onProgress: options.onProgress }
        const pending = typeof query === 'string' ? this.encoder.embedText(query, request) : this.encoder.embedImage(query, request)
        const result = await abortable(pending, signal)
        signal.throwIfAborted()
        this.checkIdentity()
        const vector = checkedVector(result.output)
        const scores = Float64Array.from(this.entries, entry => similarity(vector, entry.vector))
        return topMatches(this.entries, scores.entries(), topK, minScore)
    }

    private replace(entries: Entry<T>[], schema?: string) {
        const old = this.snapshot
        this.entries = entries
        this.schema = schema
        this.snapshot = new AbortController()
        old.abort()
    }

    clear() {
        const current = this.building
        this.building = undefined
        this.replace([])
        current?.abort()
    }
}
