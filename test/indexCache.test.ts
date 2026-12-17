import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Embedding, models, SemanticSearch } from '../src'
import { IndexCache } from '../src/indexCache'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const id = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const rows = [{ key: 'id-1', title: 'Private product', body: 'Private product', price: 99 }]
const options = { id: 'key', fields: ['title'] } as const
const cache = { cacheKey: 'products' }
const create = (cacheIdentity = 'model-a') => {
    const embed = vi.fn(async () => ({ output: [new Float32Array([1, 0])] }))
    return { embed, store: new SemanticSearch<typeof rows[number]>({ embed, cacheIdentity }, cache) }
}

beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())

describe('opt-in search persistence', () => {
    it('reuses vectors for unchanged projections and returns the current objects', async () => {
        const a = create()
        await a.store.index(rows, options)
        expect(a.store.cacheHit).toBe(false)
        a.store.clear()
        const b = create()
        const current = [{ ...rows[0], price: 123 }]
        await b.store.index(current, options)
        expect(b.embed).not.toHaveBeenCalled()
        expect(b.store.cacheHit).toBe(true)
        expect((await b.store.search('private', { mode: 'keyword' }))[0].item).toBe(current[0])
        expect(await b.store.search('123', { mode: 'keyword' })).toEqual([])
        expect(b.embed).not.toHaveBeenCalled()
        expect((await b.store.search('q'))[0].item).toBe(current[0])
        await b.store.clearCache()
        expect(b.store.size).toBe(0)
        await b.store.index(rows, options)
        expect(b.store.cacheHit).toBe(false)
    })

    it('invalidates changes in encoder identity, fields, contents and IDs with unchanged dimensions', async () => {
        const first = create()
        await first.store.index(rows, options)
        const { store, embed } = create('model-b')
        await store.index(rows, options)
        await store.index(rows, { ...options, fields: ['body'] })
        const changed = { ...rows[0], body: 'Edited' }
        await store.index([changed], { ...options, fields: ['body'] })
        await store.index([{ ...changed, key: 'id-2' }], { ...options, fields: ['body'] })
        expect(embed).toHaveBeenCalledTimes(4)
    })

    it('keeps the previous persisted index on cancellation and never writes without opt-in', async () => {
        const spy = vi.spyOn(indexedDB, 'open')
        const { store, embed } = create()
        await new SemanticSearch<typeof rows[number]>({ embed }).index(rows, options)
        expect(spy).not.toHaveBeenCalled()
        await store.index(rows, options)
        const controller = new AbortController()
        await expect(store.index([{ ...rows[0], title: 'Other' }], {
            ...options,
            signal: controller.signal,
            onIndexProgress: () => controller.abort(),
        })).rejects.toMatchObject({ name: 'AbortError' })
        store.clear()
        await store.index(rows, options)
        expect(store.cacheHit).toBe(true)
    })

    it.each(['read', 'write'])('settles an aborted %s before a queued open succeeds and closes the late connection', async (operation) => {
        const close = vi.fn()
        const request = { result: { close } } as unknown as IDBOpenDBRequest
        vi.spyOn(indexedDB, 'open').mockReturnValueOnce(request)
        const storage = new IndexCache('test', 'model')
        const controller = new AbortController()
        const pending = operation === 'read' ? storage.read(controller.signal) : storage.write(new ArrayBuffer(0), controller.signal)
        controller.abort()
        const result = await Promise.race([pending.catch(error => error), new Promise(resolve => setTimeout(resolve, 0))])
        request.onsuccess?.(new Event('success'))
        await expect(pending).rejects.toBe(controller.signal.reason)
        expect(close).toHaveBeenCalledOnce()
        expect(result).toBe(controller.signal.reason)
    })

    it('refuses to publish a stale encoder after the cache write', async () => {
        const source = { cacheIdentity: 'a', embed: create().embed }
        const store = new SemanticSearch<typeof rows[number]>(source, cache)
        await store.index(rows, options)
        const started = Promise.withResolvers<void>()
        const pending = Promise.withResolvers<void>()
        const write = vi.spyOn(IndexCache.prototype, 'write').mockImplementationOnce(() => {
            started.resolve()
            return pending.promise
        })
        try {
            const build = store.index([{ ...rows[0], title: 'Changed' }], options)
            await started.promise
            source.cacheIdentity = 'b'
            pending.resolve()
            await expect(build).rejects.toThrow('encoder')
            expect((await store.search('private', { mode: 'keyword' }))[0].item).toBe(rows[0])
        }
        finally {
            write.mockRestore()
        }
    })

    it('keys catalog embeddings by model, revision, dtype, pooling and normalization', () => {
        const encoder = new Embedding({ model: id })
        const info = models[id]
        expect(JSON.parse(encoder.cacheIdentity).slice(0, 6)).toEqual([id, info.revision, 'q8', 'mean', true, 384])
        expect(workerOf(encoder).messages).toEqual([])
        encoder.terminate()
    })

    it('stores no plaintext record fields and rebuilds malformed snapshots', async () => {
        const { store, embed } = create()
        await store.index(rows, options)
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('@volverjs/ai:semantic-search')
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
        })
        try {
            const tx = db.transaction('snapshots', 'readwrite')
            const snapshots = tx.objectStore('snapshots')
            const read = snapshots.get(cache.cacheKey)
            read.onsuccess = () => {
                const damaged = new Uint8Array(read.result.slice(0))
                damaged[damaged.length - 1] ^= 1
                snapshots.put(damaged.buffer, cache.cacheKey)
            }
            await new Promise<void>((resolve, reject) => {
                tx.oncomplete = () => resolve()
                tx.onabort = () => reject(tx.error)
            })
            expect(read.result).toBeInstanceOf(ArrayBuffer)
            const binary = new TextDecoder().decode(read.result)
            expect(binary).not.toContain(rows[0].title)
            expect(binary).not.toContain(rows[0].key)
            store.clear()
            await store.index(rows, options)
            expect(store.cacheHit).toBe(false)
            expect(embed).toHaveBeenCalledTimes(2)
        }
        finally {
            db.close()
        }
    })

    it('requires a namespace and a model identity when persistence is enabled', () => {
        expect(() => create('')).toThrow(TypeError)
        expect(() => new SemanticSearch({ embed: vi.fn(), cacheIdentity: 'a' }, { cacheKey: '' })).toThrow(TypeError)
    })
})
