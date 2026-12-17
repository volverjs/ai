import { describe, expect, it, vi } from 'vitest'
import { SemanticSearch } from '../src'

type Item = { id: string | number, title: string, details?: string, private?: string }
const options = { id: 'id', fields: ['title', 'details'], batchSize: 2 } as const
const items: Item[] = [
    { id: 0, title: 'Rimborso', details: 'Restituzione', private: 'do not embed' },
    { id: 'a', title: 'Password' },
    { id: 'b', title: 'Refund' },
]
const vec = (...values: number[]) => new Float32Array(values)
const encode = async (texts: string[]) => ({ output: texts.map(text => text.toLowerCase() === 'password' ? vec(0, 6) : vec(4, 0)) })
const setup = () => {
    const embed = vi.fn(encode)
    return { embed, store: new SemanticSearch<Item>({ embed }) }
}

describe('local cosine search', () => {
    it('sends only selected fields in batches and preserves IDs and insertion order on ties', async () => {
        const { store, embed } = setup()
        const onIndexProgress = vi.fn()
        await expect(store.index(items, { ...options, onIndexProgress })).resolves.toBe(3)
        expect(embed.mock.calls.map(([texts]) => texts)).toEqual([['Rimborso\nRestituzione', 'Password'], ['Refund']])
        expect(onIndexProgress.mock.calls).toEqual([[{ processed: 2, total: 3 }], [{ processed: 3, total: 3 }]])
        expect(store.vectorBytes).toBe(24)
        expect(await store.search('Money', { topK: 2 })).toEqual([
            { id: 0, item: items[0], score: 1 },
            { id: 'b', item: items[2], score: 1 },
        ])
        expect(await store.search('Password', { minScore: 0.1 })).toEqual([{ id: 'a', item: items[1], score: 1 }])
        expect((await store.search('Password', { topK: 1 }))[0].id).toBe('a')
    })

    it('does not embed empty queries, an empty collection or invalid items', async () => {
        const { store, embed } = setup()
        expect(await store.search('query')).toEqual([])
        await store.index([], options)
        await expect(store.index([items[0], items[0]], options)).rejects.toThrow('Duplicate ID')
        await expect(store.index([{ id: '', title: 'foo' }], options)).rejects.toThrow('Invalid ID')
        await expect(store.index([{ id: 1, title: ' ' }], options)).rejects.toThrow('No searchable text')
        await expect(store.index(items, { ...options, fields: [] })).rejects.toThrow('field')
        await expect(store.index(items, { ...options, batchSize: 0 })).rejects.toThrow('batchSize')
        await expect(store.index(items, { ...options, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        await expect(store.search('q', { topK: -1 })).rejects.toThrow('topK')
        await expect(store.search('q', { minScore: Number.NaN })).rejects.toThrow('minScore')
        expect(embed).not.toHaveBeenCalled()
        await store.index(items, options)
        embed.mockClear()
        expect(await store.search('  ')).toEqual([])
        expect(embed).not.toHaveBeenCalled()
    })

    it('keeps the previous complete snapshot on failure and cancellation between batches', async () => {
        const { store, embed } = setup()
        await store.index([items[1]], options)
        embed.mockResolvedValueOnce({ output: [vec(1, 0), vec(0, 1)] }).mockRejectedValueOnce(new Error('offline'))
        await expect(store.index(items, { ...options, rebuild: true })).rejects.toThrow('offline')
        const controller = new AbortController()
        embed.mockClear()
        await expect(store.index(items, { ...options, rebuild: true, signal: controller.signal, onIndexProgress: () => controller.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        expect(embed).toHaveBeenCalledOnce()
        expect((await store.search('Money')).map(item => item.id)).toEqual(['a'])
    })

    it.each(['index', 'search', 'compare'] as const)('stops waiting for an uncooperative encoder during %s', async (operation) => {
        const { store, embed } = setup()
        await store.index([items[0]], options)
        const pending = Promise.withResolvers<Awaited<ReturnType<typeof encode>>>()
        embed.mockReturnValueOnce(pending.promise)
        const controller = new AbortController()
        const { signal } = controller
        const work = operation === 'index' ? store.index(items, { ...options, signal }) : store[operation]('Refund', { signal })
        const reason = new Error('stop waiting')
        controller.abort(reason)
        const result = await Promise.race([work.catch(error => error), new Promise(resolve => setTimeout(resolve, 0))])
        pending.reject(new Error('late error'))
        expect(result).toBe(reason)
        expect(store.size).toBe(1)
    })

    it.each([true, false])('aborts pending progress on reused and newly encoded rows (reuse: %s)', async (reuse) => {
        const { store, embed } = setup()
        await store.index(items, options)
        embed.mockClear()
        const started = Promise.withResolvers<void>()
        const pending = Promise.withResolvers<void>()
        const controller = new AbortController()
        const build = store.index(items, {
            ...options,
            rebuild: !reuse,
            signal: controller.signal,
            onIndexProgress: () => {
                started.resolve()
                return pending.promise
            },
        })
        await started.promise
        controller.abort()
        const result = await Promise.race([build.catch(error => error), new Promise(resolve => setTimeout(resolve, 0))])
        pending.resolve()
        expect(result).toBe(controller.signal.reason)
        expect(embed).toHaveBeenCalledTimes(reuse ? 0 : 1)
        expect(store.size).toBe(3)
    })

    it('does not publish late vectors after a newer build or after clear', async () => {
        const { store, embed } = setup()
        const pending = Promise.withResolvers<Awaited<ReturnType<typeof encode>>>()
        embed.mockReturnValueOnce(pending.promise)
        const slow = store.index([items[0]], options)
        await store.index([items[1]], options)
        pending.resolve({ output: [vec(1, 0)] })
        await expect(slow).rejects.toMatchObject({ name: 'AbortError' })
        expect((await store.search('q'))[0].id).toBe('a')
        const active = store.search('q')
        const building = store.index(items, options)
        store.clear()
        await expect(active).rejects.toMatchObject({ name: 'AbortError' })
        await expect(building).rejects.toMatchObject({ name: 'AbortError' })
        expect(store.size).toBe(0)
        expect(store.vectorBytes).toBe(0)
    })

    it('does not silently omit unsupported values from selected fields', async () => {
        const { store, embed } = setup()
        for (const value of [false, ['tag'], {}, Infinity, Number.NaN]) {
            await expect(store.index([{ id: 1, title: 'Title', details: value as never }], options)).rejects.toThrow('selected field')
        }
        expect(embed).not.toHaveBeenCalled()
    })

    it('does not deliver completed keyword scores after cancellation or clear', async () => {
        const { store } = setup()
        await store.index(items, options)
        const controller = new AbortController()
        const cancelled = store.search('Refund', { mode: 'keyword', signal: controller.signal })
        controller.abort()
        await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
        const stale = store.search('Password', { mode: 'hybrid', semanticWeight: 0 })
        store.clear()
        await expect(stale).rejects.toMatchObject({ name: 'AbortError' })
    })

    it('rejects an invalid vector type from a custom encoder', async () => {
        const { store, embed } = setup()
        embed.mockResolvedValueOnce({ output: [[1, 0] as never] })
        await expect(store.index([items[0]], options)).rejects.toThrow(TypeError)
        expect(store.size).toBe(0)
    })

    it('rejects invalid counts, dimensions and values instead of returning NaN scores', async () => {
        const { store, embed } = setup()
        for (const output of [[], [vec(0, 0)], [vec(Number.NaN, 1)], [vec()], [vec(Infinity)]]) {
            embed.mockResolvedValueOnce({ output })
            await expect(store.index([items[0]], options)).rejects.toThrow(RangeError)
        }
        embed.mockResolvedValueOnce({ output: [vec(1), vec(0, 1)] })
        await expect(store.index(items, options)).rejects.toThrow('dimensions')
        await store.index(items, options)
        embed.mockResolvedValueOnce({ output: [vec(1)] })
        await expect(store.search('q')).rejects.toThrow('dimensions')
    })
})
