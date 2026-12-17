import { describe, expect, it, vi } from 'vitest'
import { SemanticSearch } from '../src'

const options = { id: 'id', fields: ['title'] } as const
const items = [
    { id: 'internal', title: 'Caffè AX-204', secret: 'private' },
    { id: 'a', title: 'Caffetteria AX-205', secret: 'private' },
    { id: 'b', title: 'USB_H42 AC/771 2.1', secret: 'private' },
]
const setup = async () => {
    const embed = vi.fn(async (texts: string[]) => ({ output: texts.map(() => new Float32Array([1, 0])) }))
    const index = new SemanticSearch<typeof items[number]>({ embed })
    await index.index(items, options)
    embed.mockClear()
    return { index, embed }
}

describe('hybrid search', () => {
    it('matches selected terms, retaining compound codes without running inference', async () => {
        const { index, embed } = await setup()
        const keyword = (q: string) => index.search(q, { mode: 'keyword' })
        expect(await keyword('CAFFE caffe')).toEqual([{ id: 'internal', item: items[0], score: 1 }])
        expect((await keyword('ax-205'))[0].id).toBe('a')
        expect((await keyword('USB_H42 AC/771 2.1'))[0].score).toBe(1)
        for (const q of ['AX', '205', 'AC/77', 'private', 'internal', '!?']) {
            expect(await keyword(q)).toEqual([])
        }
        expect(embed).not.toHaveBeenCalled()
    })

    it('preserves vowel signs when folding Latin accents', async () => {
        const { index } = await setup()
        const titles = ['दिन', 'दान', 'दन', 'caffè', 'は', 'ば']
        await index.index(titles.map(title => ({ id: title, title, secret: '' })), options)
        for (const title of titles) {
            const hits = await index.search(title, { mode: 'keyword' })
            expect(hits.map(hit => hit.id)).toEqual([title])
        }
        expect((await index.search('CAFFE ⚙️', { mode: 'keyword' }))[0]).toMatchObject({ id: 'caffè', score: 1 })
    })

    it('folds keyword case on both sides without changing semantic input', async () => {
        const { index, embed } = await setup()
        const titles = ['Straße', 'STRASSE', 'STRAẞE', 'Σίγμας']
        await index.index(titles.map(title => ({ id: title, title, secret: '' })), options)
        for (const title of titles.slice(0, 3)) {
            const hits = await index.search(title, { mode: 'keyword' })
            expect(hits.map(hit => hit.id)).toEqual(titles.slice(0, 3))
        }
        const hits = await index.compare('ΣΊΓΜΑΣ', { queryNormalization: 'preserve' })
        expect(hits.keyword[0].id).toBe('Σίγμας')
        expect(embed.mock.calls.at(-1)?.[0]).toEqual(['ΣΊΓΜΑΣ'])
    })

    it('normalizes keyboard case and whitespace without changing stored text or identifiers', async () => {
        const { index, embed } = await setup()
        for (const query of ['lampada per leggere', ' Lampada  per\tleggere ', 'LAMPADA PER LEGGERE']) {
            await index.compare(query)
        }
        await index.search('CAFFÈ per iPhone AX-204 USB_H42 AC/771', { mode: 'hybrid' })
        expect(embed.mock.calls.map(([texts]) => texts[0])).toEqual([
            'lampada per leggere',
            'lampada per leggere',
            'lampada per leggere',
            'caffè per iPhone AX-204 USB_H42 AC/771',
        ])
        expect((await index.search('ax-204', { mode: 'keyword' }))[0].item.title).toBe('Caffè AX-204')
        expect(embed).toHaveBeenCalledTimes(4)
    })

    it('supports case-sensitive encoders and explicit full lowercasing without extra inference', async () => {
        const { index, embed } = await setup()
        await index.search('  Orion  Vale  ', { queryNormalization: 'preserve' })
        await index.compare('AC/771  iPhone', { queryNormalization: 'lowercase' })
        await expect(index.search('q', { queryNormalization: 'unknown' as never })).rejects.toThrow('queryNormalization')
        expect(embed.mock.calls.map(([texts]) => texts[0])).toEqual(['Orion  Vale', 'ac/771 iphone'])
    })

    it('scores candidates before truncating, even when the winner is not first in either ranking', async () => {
        const rows = [{ id: 's', title: 'unrelated' }, { id: 'k', title: 'red blue' }, { id: 'h', title: 'red' }]
        const embed = vi.fn(async () => ({ output: [new Float32Array([1, 0])] }))
        embed.mockResolvedValueOnce({ output: [new Float32Array([1, 0]), new Float32Array([0, 1]), new Float32Array([4, 3])] })
        const index = new SemanticSearch<typeof rows[number]>({ embed })
        await index.index(rows, options)
        const result = await index.compare('red blue', { topK: 1, semanticWeight: 0.5 })
        expect(embed).toHaveBeenCalledTimes(2)
        expect(result.semantic[0].id).toBe('s')
        expect(result.keyword[0].id).toBe('k')
        expect(result.hybrid[0].id).toBe('h')
        expect(result.hybrid[0].score).toBeGreaterThan(0.5)
        expect(result.hybrid[0].score).toBeLessThan(0.65)
        expect(await index.search('red blue', { mode: 'hybrid', topK: 1, semanticWeight: 0.5 })).toEqual(result.hybrid)
    })

    it('respects cutoff, weights, defaults and insertion order across modes', async () => {
        const { index, embed } = await setup()
        const text = 'AX-205'
        const exact = await index.search(text, { mode: 'keyword' })
        expect(await index.search(text, { mode: 'hybrid', semanticWeight: 0 })).toEqual(exact)
        expect(embed).not.toHaveBeenCalled()
        const all = await index.compare(text)
        expect(all.keyword).toEqual(exact)
        expect(all.semantic).toEqual(await index.search(text))
        expect(all.semantic.map(hit => hit.id)).toEqual(['internal', 'a', 'b'])
        expect(all.hybrid.map(hit => hit.id)).toEqual(['a', 'internal', 'b'])
        expect(all.hybrid[1].score).toBeCloseTo(0.65)
        expect(await index.search(text, { mode: 'hybrid', semanticWeight: 1 })).toEqual(all.semantic)
        expect(await index.search(text, { mode: 'hybrid', minScore: 0.7 })).toEqual(exact)
        expect((await index.compare(text, { semanticWeight: 0 })).hybrid).toEqual(exact)
        expect((await index.compare(text, { semanticWeight: 1 })).hybrid).toEqual(all.semantic)
    })

    it('validates options and skips work on empty or cancelled comparisons', async () => {
        const { index, embed } = await setup()
        for (const semanticWeight of [-0.1, 1.1, Number.NaN, Infinity]) {
            await expect(index.compare('q', { semanticWeight })).rejects.toThrow(RangeError)
        }
        await expect(index.search('q', { mode: 'invalid' as never })).rejects.toThrow(TypeError)
        await expect(index.compare('q', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        expect(await index.compare('  ')).toEqual({ semantic: [], keyword: [], hybrid: [] })
        index.clear()
        expect(await index.search('AX-205', { mode: 'keyword' })).toEqual([])
        expect(embed).not.toHaveBeenCalled()
    })

    it('keeps the previous lexical snapshot on failed reindex and invalidates pending comparisons on replacement', async () => {
        const { index, embed } = await setup()
        const next = [{ id: 'new', title: 'New entry', secret: '' }]
        embed.mockRejectedValueOnce(new Error('offline'))
        await expect(index.index(next, options)).rejects.toThrow('offline')
        expect((await index.search('caffe', { mode: 'keyword' }))[0].id).toBe('internal')
        const deferred = Promise.withResolvers<Awaited<ReturnType<typeof embed>>>()
        embed.mockReturnValueOnce(deferred.promise)
        const pending = index.compare('q')
        await index.index(next, options)
        deferred.resolve({ output: [new Float32Array([1, 0])] })
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        expect(await index.search('caffe', { mode: 'keyword' })).toEqual([])
    })
})
