import type { IndexData } from './indexSnapshot.js'
import type { Row, Selection } from './searchRecords.js'
import type { EmbeddingRequest } from './types/embedding.js'
import { IndexCache } from './indexCache.js'
import { InvalidIndexError, restoreIndex, serializeIndex } from './indexSnapshot.js'
import { KeywordIndex } from './keywordIndex.js'
import { normalizeQuery, project, topMatches, validateRanking } from './searchRecords.js'
import { MAX_EMBEDDING_BATCH_SIZE } from './types/embedding.js'

export type SearchId = string | number
export type SearchResult<T> = { id: SearchId, item: T, score: number }
export type IndexProgress = { processed: number, total: number }
export type IndexStats = { readonly encoded: number, readonly reused: number }
export type IndexChanges<T> = { upsert?: readonly T[], remove?: readonly SearchId[] }
export type UpdateOptions = EmbeddingRequest & {
    batchSize?: number
    onIndexProgress?: (progress: IndexProgress) => void | Promise<void>
}
export type IndexOptions<T> = UpdateOptions & Selection<T> & { rebuild?: boolean }
export type ImportOptions<T> = UpdateOptions & Selection<T> & { allowUpdates?: boolean }
export type SearchMode = 'semantic' | 'keyword' | 'hybrid'
export type QueryNormalization = 'auto' | 'lowercase' | 'preserve'
export type SearchComparison<T> = Record<SearchMode, SearchResult<T>[]>
export { DEFAULT_SEMANTIC_WEIGHT } from './searchRecords.js'
export type ComparisonOptions = EmbeddingRequest & {
    topK?: number
    minScore?: number
    /** Normalize only the query, not documents. Defaults to automatic folding of ordinary words. */
    queryNormalization?: QueryNormalization
    /** Cosine weight in the hybrid score, from 0 (keyword) to 1 (semantic). */
    semanticWeight?: number
}
export type SearchOptions = ComparisonOptions & { mode?: SearchMode }
export interface EmbeddingSource {
    /** Required for opt-in persistence. Change whenever the vector space changes. */
    readonly cacheIdentity?: string
    /** Portable vector space identifier. Defaults to cacheIdentity. */
    readonly indexIdentity?: string
    readonly dimensions?: number
    embed: (texts: string[], config: EmbeddingRequest) => Promise<{ output: readonly Float32Array[] }>
}

type Entry<T> = Row<T> & { vector: Float32Array }
type Schema<T> = Selection<T> & { local: string, portable?: string, dimensions?: number }
type Precompiled = { data: IndexData, identity: string, allowUpdates?: boolean }

const emptyStats: IndexStats = { encoded: 0, reused: 0 }

const fromFile = async <T>(file: Precompiled, rows: Row<T>[], dimensions: number | undefined, signal: AbortSignal) => {
    const imported = await restoreIndex(file.data, file.identity, rows, dimensions, signal)
    if (!imported.complete && file.allowUpdates !== true) {
        throw new InvalidIndexError('Search index does not match the supplied records')
    }
    return imported.vectors
}

const schemaFor = <T>(source: EmbeddingSource, { id, fields }: Selection<T>): Schema<T> => {
    const identity = source.indexIdentity ?? source.cacheIdentity
    const local = JSON.stringify([source.cacheIdentity, identity, source.dimensions, id, fields])
    const portable = identity?.trim() ? JSON.stringify([identity, id, fields]) : undefined
    return { id, fields: [...fields], local, portable, dimensions: source.dimensions }
}

const reuse = <T>(rows: Row<T>[], entries: Entry<T>[]) => {
    const byId = new Map(entries.map(entry => [entry.id, entry]))
    return rows.map(({ id, text }) => {
        const previous = byId.get(id)
        return previous?.text === text ? previous.vector : undefined
    })
}

const unitVector = (vector: Float32Array, dimensions?: number) => {
    if (!(vector instanceof Float32Array)) {
        throw new TypeError('Expected Float32Array embeddings')
    }
    if (!vector.length || (dimensions !== undefined && dimensions !== vector.length)) {
        throw new RangeError('Inconsistent embedding dimensions')
    }
    let squared = 0
    for (const value of vector) {
        squared += value * value
    }
    if (!Number.isFinite(squared) || !squared) {
        throw new RangeError('Embeddings must be finite and non-zero')
    }
    const norm = Math.sqrt(squared)
    return vector.map(value => value / norm)
}

const similarity = (a: Float32Array, b: Float32Array) => {
    let dot = 0
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i]
    }
    return Math.max(-1, Math.min(1, dot))
}

const combinedSignal = (controller: AbortController, signal?: AbortSignal) => signal
    ? AbortSignal.any([controller.signal, signal])
    : controller.signal

// Custom encoders and progress callbacks may ignore cancellation or abort synchronously.
const abortable = async <T>(pending: Promise<T>, signal: AbortSignal) => {
    let abort: () => void
    const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason)
        if (signal.aborted) {
            abort()
        }
        else {
            signal.addEventListener('abort', abort, { once: true })
        }
    })
    try {
        return await Promise.race([cancelled, pending])
    }
    finally {
        signal.removeEventListener('abort', abort!)
    }
}

/** Build a reusable keyword-only search without creating an embedding model. */
export const createKeywordSearch = <T extends object>(items: readonly T[], selection: Selection<T>) => {
    const rows = project(items, selection)
    const keywords = new KeywordIndex(rows)
    return (query: string, options: Pick<SearchOptions, 'topK' | 'minScore' | 'queryNormalization'> = {}) => {
        const { topK, minScore, queryNormalization } = validateRanking(options)
        const scores = keywords.scores(normalizeQuery(query, queryNormalization))
        return topMatches(rows, scores.entries(), topK, minScore)
    }
}

/** An in-memory vector and keyword index. Its embedding source is borrowed, not owned. */
export class SemanticSearch<T extends object> {
    private entries: Entry<T>[] = []
    private keywords = new KeywordIndex([])
    private building?: AbortController
    private snapshot = new AbortController()
    private readonly cache?: IndexCache
    private restored = false
    private schema?: Schema<T>
    private stats = emptyStats

    get indexStats() {
        return { ...this.stats }
    }

    constructor(private readonly source: EmbeddingSource, options: { cacheKey?: string } = {}) {
        if (options.cacheKey !== undefined) {
            this.cache = new IndexCache(options.cacheKey, source.cacheIdentity ?? '')
        }
    }

    get cacheHit() {
        return this.restored
    }

    get size() {
        return this.entries.length
    }

    get vectorBytes() {
        return this.size * (this.entries[0]?.vector.byteLength ?? 0)
    }

    /** The supplied collection is authoritative, including its order and removals. */
    async index(items: readonly T[], options: IndexOptions<T>) {
        options.signal?.throwIfAborted()
        const schema = schemaFor(this.source, options)
        return this.build(project(items, schema), schema, options)
    }

    /** Replace existing items in place, append new IDs and remove obsolete ones. */
    async update(changes: IndexChanges<T>, options: UpdateOptions = {}) {
        options.signal?.throwIfAborted()
        if (!this.schema) {
            throw new Error('Build or import an index before updating it')
        }
        const schema = schemaFor(this.source, this.schema)
        const rows = new Map<SearchId, Row<T>>(this.entries.map(entry => [entry.id, entry]))
        const removed = new Set(changes.remove)
        for (const id of removed) {
            rows.delete(id)
        }
        for (const row of project(changes.upsert ?? [], schema)) {
            if (removed.has(row.id)) {
                throw new TypeError('An ID cannot be both removed and upserted')
            }
            rows.set(row.id, row)
        }
        return this.build([...rows.values()], schema, options)
    }

    /** Export the last complete snapshot without plaintext records, IDs or queries. */
    async exportIndex(options: { signal?: AbortSignal } = {}) {
        const signal = combinedSignal(this.snapshot, options.signal)
        signal.throwIfAborted()
        if (!this.schema?.portable) {
            throw new TypeError('Export requires a built index and an embedding identity')
        }
        return serializeIndex(this.schema.portable, this.entries, signal)
    }

    /** Strict by default: a stale or incompatible file never triggers inference. */
    async importIndex(data: IndexData, items: readonly T[], options: ImportOptions<T>) {
        options.signal?.throwIfAborted()
        if (!(data instanceof ArrayBuffer || data instanceof Uint8Array)) {
            throw new TypeError('Expected a binary search index')
        }
        const schema = schemaFor(this.source, options)
        if (!schema.portable) {
            throw new TypeError('Import requires an embedding identity')
        }
        return this.build(project(items, schema), schema, options, { data, identity: schema.portable, allowUpdates: options.allowUpdates })
    }

    private async fromCache(rows: Row<T>[], schema: Schema<T>, signal: AbortSignal) {
        const data = await this.cache?.read(signal)
        if (!data) {
            return undefined
        }
        try {
            return await restoreIndex(data, schema.local, rows, schema.dimensions, signal)
        }
        catch (error) {
            if (error instanceof InvalidIndexError) {
                return undefined
            }
            throw error
        }
    }

    private async build(rows: Row<T>[], schema: Schema<T>, options: UpdateOptions & { rebuild?: boolean }, file?: Precompiled) {
        const { batchSize = 8, rebuild } = options
        if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_EMBEDDING_BATCH_SIZE) {
            throw new RangeError(`batchSize must be between 1 and ${MAX_EMBEDDING_BATCH_SIZE}`)
        }
        const previous = this.building
        const current = new AbortController()
        const signal = combinedSignal(current, options.signal)
        this.building = current
        previous?.abort()
        try {
            signal.throwIfAborted()
            const incremental = !file && !rebuild && this.schema?.local === schema.local
            let vectors: (Float32Array | undefined)[]
            let cacheHit = false
            if (file) {
                vectors = await fromFile(file, rows, schema.dimensions, signal)
            }
            else if (incremental) {
                vectors = reuse(rows, this.entries)
            }
            else {
                const cached = this.cache && !rebuild ? await this.fromCache(rows, schema, signal) : undefined
                cacheHit = cached?.complete ?? false
                vectors = cached?.vectors ?? rows.map(() => undefined)
            }
            signal.throwIfAborted()
            const stats = await this.encode(rows, vectors, schema, batchSize, options, signal)
            signal.throwIfAborted()
            const entries = rows.map((row, i) => ({ ...row, vector: vectors[i]! }))
            const keywords = new KeywordIndex(rows, incremental ? this.keywords : undefined)
            const unchanged = incremental && !stats.encoded && this.size === rows.length
            if (this.cache && !cacheHit && !unchanged) {
                const snapshot = await serializeIndex(schema.local, entries, signal)
                this.assertEncoder(schema)
                await this.cache.write(snapshot, signal)
            }
            signal.throwIfAborted()
            this.assertEncoder(schema)
            this.replace(entries, keywords, schema, stats, cacheHit)
            return rows.length
        }
        finally {
            if (this.building === current) {
                this.building = undefined
            }
        }
    }

    private assertEncoder(schema: Schema<T>) {
        if (schema.local !== schemaFor(this.source, schema).local) {
            throw new Error('The embedding encoder changed. Rebuild the index before searching.')
        }
    }

    private async encode(rows: Row<T>[], vectors: (Float32Array | undefined)[], schema: Schema<T>, batchSize: number, options: UpdateOptions, signal: AbortSignal) {
        const missing: number[] = []
        vectors.forEach((vector, i) => {
            if (!vector) {
                missing.push(i)
            }
        })
        const reused = rows.length - missing.length
        let width = schema.dimensions ?? vectors.find(vector => vector !== undefined)?.length
        const report = (processed: number) => {
            const pending = options.onIndexProgress?.({ processed, total: rows.length })
            return pending && abortable(pending, signal)
        }
        if (!missing.length) {
            await report(reused)
        }
        for (let offset = 0; offset < missing.length; offset += batchSize) {
            signal.throwIfAborted()
            this.assertEncoder(schema)
            const batch = missing.slice(offset, offset + batchSize)
            const request = this.source.embed(batch.map(i => rows[i].text), { signal, onProgress: options.onProgress })
            const { output } = await abortable(request, signal)
            signal.throwIfAborted()
            this.assertEncoder(schema)
            if (output.length !== batch.length) {
                throw new RangeError('Expected one embedding per item')
            }
            for (const [j, i] of batch.entries()) {
                const vector = unitVector(output[j], width)
                width ??= vector.length
                vectors[i] = vector
            }
            await report(reused + offset + batch.length)
        }
        return { encoded: missing.length, reused }
    }

    async search(query: string, options: SearchOptions = {}): Promise<SearchResult<T>[]> {
        const { mode = 'semantic' } = options
        if (mode !== 'semantic' && mode !== 'keyword' && mode !== 'hybrid') {
            throw new TypeError('Unknown search mode')
        }
        const signal = combinedSignal(this.snapshot, options.signal)
        const scores = await this.rank(query, options, mode, signal)
        signal.throwIfAborted()
        return scores[mode]
    }

    /** Score all three modes using a single query embedding and the same index snapshot. */
    compare(query: string, options: ComparisonOptions = {}): Promise<SearchComparison<T>> {
        return this.rank(query, options, 'all', combinedSignal(this.snapshot, options.signal))
    }

    private async rank(query: string, options: ComparisonOptions, mode: SearchMode | 'all', signal: AbortSignal) {
        signal.throwIfAborted()
        const ranking = validateRanking(options)
        const { topK, minScore, semanticWeight, queryNormalization } = ranking
        const hits: SearchComparison<T> = { semantic: [], keyword: [], hybrid: [] }
        const text = normalizeQuery(query, queryNormalization)
        if (!this.schema || !this.size || !text) {
            return hits
        }
        const keywordOnly = mode === 'keyword' || (mode === 'hybrid' && semanticWeight === 0)
        const lexical = mode === 'semantic' || (mode === 'hybrid' && semanticWeight === 1)
            ? undefined
            : this.keywords.scores(text)
        if (keywordOnly || mode === 'all') {
            hits.keyword = topMatches(this.entries, lexical!.entries(), topK, minScore)
        }
        if (keywordOnly) {
            hits.hybrid = hits.keyword
            return hits
        }
        this.assertEncoder(this.schema)
        const request = this.source.embed([text], { signal, onProgress: options.onProgress })
        const { output } = await abortable(request, signal)
        signal.throwIfAborted()
        this.assertEncoder(this.schema)
        if (output.length !== 1) {
            throw new RangeError('Expected one query embedding')
        }
        const vector = unitVector(output[0], this.entries[0].vector.length)
        const scores = Float64Array.from(this.entries, entry => similarity(vector, entry.vector))
        if (mode !== 'hybrid' || semanticWeight === 1) {
            hits.semantic = topMatches(this.entries, scores.entries(), topK, minScore)
        }
        if (mode === 'all' || mode === 'hybrid') {
            hits.hybrid = this.hybridMatches(hits, scores, lexical, ranking)
        }
        return hits
    }

    private hybridMatches(hits: SearchComparison<T>, scores: Float64Array, lexical: Map<number, number> | undefined, ranking: ReturnType<typeof validateRanking>) {
        const { semanticWeight, topK, minScore } = ranking
        if (semanticWeight === 0) {
            return hits.keyword
        }
        if (semanticWeight === 1) {
            return hits.semantic
        }
        // Fuse before truncation: a winner may be below topK in both individual rankings.
        for (let i = 0; i < scores.length; i++) {
            scores[i] = semanticWeight * scores[i] + (1 - semanticWeight) * (lexical?.get(i) ?? 0)
        }
        return topMatches(this.entries, scores.entries(), topK, minScore)
    }

    private replace(entries: Entry<T>[], keywords: KeywordIndex, schema?: Schema<T>, stats = emptyStats, restored = false) {
        const old = this.snapshot
        this.entries = entries
        this.keywords = keywords
        this.schema = schema
        this.stats = stats
        this.restored = restored
        this.snapshot = new AbortController()
        old.abort()
    }

    /** Clear both the in-memory index and the optional persisted snapshot. */
    async clearCache() {
        this.clear()
        await this.cache?.delete()
    }

    clear() {
        const pending = this.building
        this.building = undefined
        this.replace([], new KeywordIndex([]))
        pending?.abort()
    }
}
