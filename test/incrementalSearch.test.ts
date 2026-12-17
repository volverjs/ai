import { IDBFactory } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { embeddingIdentity, InvalidIndexError, SemanticSearch } from '../src'

type Item = { id: string | number, title: string, price: number }
const options = { id: 'id', fields: ['title'] } as const
const items: Item[] = [
    { id: 0, title: 'Alpha', price: 4 },
    { id: '0', title: 'Beta', price: 1 },
    { id: 'private-id', title: 'Gamma', price: 9 },
]
const vec = (n: number) => new Float32Array([n, 1])
const setup = (cacheKey?: string, identity = 'encoder-v1') => {
    const embed = vi.fn(async (texts: string[]) => ({ output: texts.map(text => vec(text.codePointAt(0)!)) }))
    const source = { embed, cacheIdentity: identity }
    const index = new SemanticSearch<Item>(source, { cacheKey })
    return { source, index, embed }
}

afterEach(() => vi.unstubAllGlobals())

describe('incremental index', () => {
    it('reuses only unchanged typed IDs and projections, replacing metadata and order', async () => {
        const { index, embed } = setup()
        const initial = items.map(item => ({ ...item }))
        await index.index(initial, options)
        initial[0].title = 'Delta'
        const fresh = { ...items[1], price: 100 }
        const current = [fresh, initial[0], { ...items[2], id: 2 }]
        embed.mockClear()
        const onIndexProgress = vi.fn()
        await index.index(current, { ...options, batchSize: 1, onIndexProgress })
        expect(embed.mock.calls.map(([texts]) => texts)).toEqual([['Delta'], ['Gamma']])
        expect(index.indexStats).toEqual({ reused: 1, encoded: 2 })
        expect(onIndexProgress.mock.calls).toEqual([[{ processed: 2, total: 3 }], [{ processed: 3, total: 3 }]])
        expect((await index.search('Beta', { mode: 'keyword' }))[0].item).toBe(fresh)
        expect(await index.search('Alpha', { mode: 'keyword' })).toEqual([])
        const clean = setup().index
        await clean.index(current, options)
        expect(await index.compare('Delta')).toEqual(await clean.compare('Delta'))
    })

    it('keeps positions on upsert, appends new IDs and removes without encoding', async () => {
        const { index, embed } = setup()
        await expect(index.update({ remove: [0] })).rejects.toThrow('Build or import')
        await index.index(items, options)
        embed.mockClear()
        const upsert = [{ ...items[0], title: 'Beta' }, { ...items[1], id: 'new' }]
        await index.update({ remove: ['private-id', 'missing'], upsert })
        expect(embed.mock.calls).toEqual([[['Beta', 'Beta'], expect.anything()]])
        expect((await index.search('beta', { mode: 'keyword' })).map(x => x.id)).toEqual([0, '0', 'new'])
        await expect(index.update({ remove: [0], upsert })).rejects.toThrow('both')
        await expect(index.update({ upsert: [upsert[0], upsert[0]] })).rejects.toThrow('Duplicate')
        expect(index.size).toBe(3)
        expect(await index.update({ remove: [0, '0', 'new'] })).toBe(0)
        expect(index.vectorBytes).toBe(0)
        expect(embed).toHaveBeenCalledOnce()
        expect(await index.update({ upsert: [items[0]] })).toBe(1)
    })

    it('invalidates changed encoders, field selections and explicit rebuilds', async () => {
        const { index, source } = setup()
        await index.index(items, options)
        await index.index([...items].reverse(), options)
        expect(index.indexStats.reused).toBe(3)
        await index.index(items, { ...options, rebuild: true })
        expect(index.indexStats.encoded).toBe(3)
        source.cacheIdentity = 'encoder-v2'
        await index.index(items, options)
        expect(index.indexStats.encoded).toBe(3)
        await index.index(items, { ...options, fields: ['price', 'title'] })
        expect(index.indexStats.encoded).toBe(3)
    })

    it('never mixes vector spaces during a build or a query', async () => {
        const { index, source, embed } = setup()
        await index.index(items, options)
        const pending = index.compare('Alpha')
        source.cacheIdentity = 'new'
        await expect(pending).rejects.toThrow('encoder')
        embed.mockClear()
        await expect(index.search('Beta')).rejects.toThrow('encoder')
        expect(embed).not.toHaveBeenCalled()
        expect((await index.search('Alpha', { mode: 'keyword' }))[0].id).toBe(0)
        await expect(index.index(items, {
            ...options,
            batchSize: 1,
            onIndexProgress: () => { source.cacheIdentity = 'third' },
        })).rejects.toThrow('encoder')
        expect(embed).toHaveBeenCalledOnce()
    })

    it('rejects inconsistent dimensions and keeps both rankings on error or cancellation', async () => {
        const { index, embed } = setup()
        await index.index(items, options)
        const original = await index.compare('Beta')
        const changes = { upsert: [{ ...items[0], title: 'Delta' }, { ...items[1], title: 'Epsilon' }] }
        embed.mockResolvedValueOnce({ output: [new Float32Array([1])] })
        await expect(index.update(changes, { batchSize: 1 })).rejects.toThrow('dimensions')
        const controller = new AbortController()
        await expect(index.update(changes, { batchSize: 1, signal: controller.signal, onIndexProgress: () => controller.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        expect(await index.compare('Beta')).toEqual(original)
        expect(index.indexStats).toEqual({ encoded: 3, reused: 0 })
    })

    it('restores partial matches across instances and commits a complete replacement to IndexedDB', async () => {
        vi.stubGlobal('indexedDB', new IDBFactory())
        const first = setup('products')
        await first.index.index(items, options)
        const second = setup('products')
        const changed = [{ ...items[2], title: 'New' }, items[0]]
        await second.index.index(changed, options)
        expect(second.embed.mock.calls[0][0]).toEqual(['New'])
        expect(second.index.cacheHit).toBe(false)
        expect(second.index.indexStats).toEqual({ encoded: 1, reused: 1 })
        const third = setup('products')
        await third.index.index([...changed].reverse(), options)
        expect(third.index.cacheHit).toBe(true)
        expect(third.embed).not.toHaveBeenCalled()
        await third.index.update({ remove: [0] })
        third.index.clear()
        await third.index.index([changed[0]], options)
        expect(third.index.cacheHit).toBe(true)
        expect(third.embed).not.toHaveBeenCalled()
    })
})

describe('portable index', () => {
    it('reconstructs hybrid rankings without document inference or plaintext in the file', async () => {
        const { index } = setup()
        await index.index(items, options)
        const data = await index.exportIndex()
        expect(data.byteLength).toBe(80 + items.length * (32 + 2 * 4))
        const bytes = new TextDecoder().decode(data)
        for (const value of ['Alpha', 'private-id', 'encoder-v1']) {
            expect(bytes).not.toContain(value)
        }
        const { index: other, embed } = setup()
        const padded = new Uint8Array(data.byteLength + 5)
        padded.set(new Uint8Array(data), 3)
        const records = [...items].reverse().map(item => ({ ...item, price: 42 }))
        const pending = other.importIndex(padded.subarray(3, -2), records, options)
        padded.fill(0)
        expect(await pending).toBe(3)
        expect(other.indexStats).toEqual({ encoded: 0, reused: 3 })
        expect((await other.search('Gamma', { mode: 'keyword' }))[0].item).toBe(records[0])
        expect(embed).not.toHaveBeenCalled()
        await index.index(records, options)
        expect(await other.compare('Gamma')).toEqual(await index.compare('Gamma'))
        expect(embed).toHaveBeenCalledOnce()
        expect(await other.exportIndex()).toEqual(await index.exportIndex())
    })

    it('rejects stale inputs by default and reconciles them only when requested', async () => {
        const { index } = setup()
        await index.index(items, options)
        const data = await index.exportIndex()
        const { index: other, embed } = setup()
        const changed = [items[1], { ...items[2], title: 'Changed' }]
        await expect(other.importIndex(data, changed, options)).rejects.toThrow(InvalidIndexError)
        await expect(other.importIndex(data, items.slice(1), options)).rejects.toThrow(InvalidIndexError)
        expect(embed).not.toHaveBeenCalled()
        await other.importIndex(data, changed, { ...options, allowUpdates: true })
        expect(embed.mock.calls.map(([texts]) => texts)).toEqual([['Changed']])
        expect(other.indexStats).toEqual({ encoded: 1, reused: 1 })
        expect(await other.search('Alpha', { mode: 'keyword' })).toEqual([])
    })

    it('rejects bad versions, truncation, invalid vectors and mismatched schema without changing the last good index', async () => {
        const { index, embed } = setup()
        await index.index(items, options)
        const data = await index.exportIndex()
        embed.mockClear()
        for (const offset of [0, 4, 8, 12, 16, 48, 80, data.byteLength - 1]) {
            const bytes = new Uint8Array(data.slice(0))
            bytes[offset] ^= 1
            await expect(index.importIndex(bytes, items, options)).rejects.toThrow(InvalidIndexError)
        }
        const corrupt = new Uint8Array(data.slice(0))
        new DataView(corrupt.buffer).setFloat32(80, Number.NaN, true)
        corrupt.set(new Uint8Array(await crypto.subtle.digest('SHA-256', corrupt.subarray(0, -32))), corrupt.length - 32)
        await expect(index.importIndex(corrupt, items, options)).rejects.toThrow('unit vectors')
        await expect(index.importIndex(data.slice(1), items, options)).rejects.toThrow(InvalidIndexError)
        await expect(index.importIndex(data, items, { ...options, fields: ['price'], allowUpdates: true })).rejects.toThrow(InvalidIndexError)
        await expect(setup(undefined, 'different').index.importIndex(data, items, { ...options, allowUpdates: true })).rejects.toThrow(InvalidIndexError)
        const wrongWidth = new SemanticSearch<Item>({ embed, indexIdentity: 'encoder-v1', dimensions: 384 })
        await expect(wrongWidth.importIndex(data, items, options)).rejects.toThrow('dimensions')
        expect(await index.exportIndex()).toEqual(data)
        expect(embed).not.toHaveBeenCalled()
    })

    it('does not publish interrupted snapshots and supports an explicitly empty collection', async () => {
        const { index } = setup()
        await index.index(items, options)
        const data = await index.exportIndex()
        const exporting = index.exportIndex()
        const importing = index.importIndex(data, items, options)
        index.clear()
        await expect(exporting).rejects.toMatchObject({ name: 'AbortError' })
        await expect(importing).rejects.toMatchObject({ name: 'AbortError' })
        expect(index.size).toBe(0)
        await expect(index.exportIndex()).rejects.toThrow('built index')
        await index.index([], options)
        expect(await index.importIndex(await index.exportIndex(), [], options)).toBe(0)
    })

    it('requires an identity and separates local runtime settings from the portable vector space', async () => {
        const { embed } = setup()
        const anonymous = new SemanticSearch<Item>({ embed })
        await anonymous.index(items, options)
        await expect(anonymous.exportIndex()).rejects.toThrow('identity')
        const indexIdentity = embeddingIdentity('Xenova/paraphrase-multilingual-MiniLM-L12-v2')
        const cpu = new SemanticSearch<Item>({ embed, indexIdentity, cacheIdentity: 'cpu' })
        await cpu.index(items, options)
        const data = await cpu.exportIndex()
        const wasm = new SemanticSearch<Item>({ embed, indexIdentity, cacheIdentity: 'wasm' })
        await expect(anonymous.importIndex(data, items, options)).rejects.toThrow('identity')
        await wasm.importIndex(data, items, options)
        expect(wasm.indexStats.reused).toBe(3)
    })
})
