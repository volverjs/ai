import type { DocumentPage, DocumentPassage } from '../src/documents'
import { expect, it, vi } from 'vitest'
import { splitDocumentPage } from '../src/documents'
import { InvalidIndexError } from '../src/indexSnapshot'
import { createKeywordSearch, SemanticSearch } from '../src/SemanticSearch'

const page = (text: string, number = 1): DocumentPage => ({
    number,
    pageCount: 2,
    text,
    source: 'native',
    width: 900,
    height: 600,
    blocks: [...text.matchAll(/\S+/gu)].map(([text], i) => ({ text, x: i * 10, y: 1, width: 9, height: 8 })),
})
const fields = { id: 'id', fields: ['text'] } as const
const encoder = () => ({
    indexIdentity: 'test-v1',
    embed: vi.fn(async (texts: string[]) => ({ output: texts.map(t => Float32Array.of(1, /refund|reimburse/iu.test(t) ? 1 : 0)) })),
})

it('cites exact original UTF-16 slices, excluding whitespace only at the edges', () => {
    const input = page('  💡 Plan\tA\r\n\r\n  Cafe\u0301\nAX-204\t  ')
    input.preview = new Uint8ClampedArray(16)
    const passages = splitDocumentPage('manual:2', input)
    expect(passages.map(p => p.text)).toEqual(['💡 Plan\tA', 'Cafe\u0301\nAX-204'])
    for (const p of passages) {
        expect(p).toMatchObject({ documentId: 'manual:2', page: 1, source: 'native', width: 900, height: 600, coverage: 'full' })
        expect(p).not.toHaveProperty('preview')
        expect(p.text).toBe(input.text.slice(p.start, p.end))
    }
    expect(passages[1].regions.map(r => r.x)).toEqual([30, 40])
    input.blocks[3].x = 0
    expect(passages[1].regions[0].x).toBe(30)
    expect(splitDocumentPage('manual:2', page(' \n'))).toEqual([])
})

it('recognizes blank lines without turning one CRLF into a paragraph boundary', () => {
    const input = page('A\r\nB\r \rC\u2028\u2028D\n\t\nE\u0085\u0085F')
    const parts = splitDocumentPage('manual', input)
    expect(parts.map(p => p.text)).toEqual(['A\r\nB', 'C', 'D', 'E', 'F'])
    for (const part of parts) {
        expect(part.text).toBe(input.text.slice(part.start, part.end))
    }
})

it('keeps UTF-16 offsets and word boxes aligned across next-line and JavaScript whitespace', () => {
    const input = page('💡 Code AX-204. End')
    input.text = '\uFEFF💡\u0085Code\u00A0AX-204.\u0085\u0085End'
    const [first, second] = splitDocumentPage('manual', input)
    expect(first).toMatchObject({ start: 1, end: 16, text: '💡\u0085Code\u00A0AX-204.', coverage: 'full' })
    expect(first.regions.map(r => r.x)).toEqual([0, 10, 20])
    expect(second).toMatchObject({ start: 18, end: 21, text: 'End', coverage: 'full' })
    expect(second.regions.map(r => r.x)).toEqual([30])
})

it('never assigns the wrong occurrence when geometry is missing or ambiguous', () => {
    const input = page('due due total due')
    input.blocks.shift()
    const [result] = splitDocumentPage('report', input)
    expect(result.coverage).toBe('partial')
    expect(result.regions.map(r => r.x)).toEqual([20, 30])
    input.source = 'ocr'
    input.blocks[0].text = 'other'
    expect(splitDocumentPage('report', input)[0]).toMatchObject({ source: 'ocr', regions: [], coverage: 'none' })
})

it('does not place a partial OCR token on an unrelated occurrence or conflate two readings', () => {
    const input = page('foobar foo')
    const [native] = splitDocumentPage('report', input)
    input.source = 'ocr'
    const [ocr] = splitDocumentPage('report', input)
    expect(ocr.coverage).toBe('full')
    input.blocks = [{ ...input.blocks[0], text: 'foo' }]
    expect(splitDocumentPage('report', input)[0].regions).toEqual([])
    expect(ocr.id).not.toBe(native.id)
})

it('bounds unspaced input without splitting graphemes or citing an entire oversized word', () => {
    const input = page(`foo ${'👩‍💻e\u0301東京'.repeat(65)} end`)
    const hits = splitDocumentPage('a', input, { maxLength: 16 })
    expect(hits.every(hit => hit.text.length <= 16 && hit.text === input.text.slice(hit.start, hit.end))).toBe(true)
    expect(hits.map(hit => hit.text).join('').replaceAll(' ', '')).toBe(input.text.replaceAll(' ', ''))
    const boundaries = new Set(Array.from(new Intl.Segmenter('und').segment(input.text), part => part.index))
    boundaries.add(input.text.length)
    expect(hits.every(hit => boundaries.has(hit.start) && boundaries.has(hit.end))).toBe(true)
    expect(hits.flatMap(hit => hit.regions.map(r => r.x))).toEqual([0, 20])
    expect(() => splitDocumentPage('a', page(`a${'\u0301'.repeat(20)}`), { maxLength: 16 })).toThrow(RangeError)
})

it('keeps stable identities across reads, not across documents, pages or splitting policies', () => {
    const input = page('one two three four five six seven eight')
    const split = (id: string, n: number, maxLength = 16) => splitDocumentPage(id, { ...input, number: n }, { maxLength })
    const parts = split('a:2', 1)
    expect(parts.map(p => p.text)).toEqual(['one two three', 'four five six', 'seven eight'])
    expect(parts).toEqual(split('a:2', 1))
    const all = [...parts, ...split('a:2', 2), ...split('a', 2), ...split('a:2', 1, 17)]
    expect(new Set(all.map(p => p.id)).size).toBe(all.length)
    for (const maxLength of [0, 15, 42.5, 481, Number.NaN]) {
        expect(() => splitDocumentPage('a', input, { maxLength })).toThrow(RangeError)
    }
    expect(() => splitDocumentPage(' ', input)).toThrow(TypeError)
    expect(() => split('a', 0)).toThrow(RangeError)
})

it('ranks keywords without a model and returns the same hits as the combined index', async () => {
    const rows = [...splitDocumentPage('a', page('REFUND AX-204')), ...splitDocumentPage('b', page('caffè AX-204', 2))]
    const keyword = createKeywordSearch(rows, fields)
    expect(keyword('caffe')[0].item).toBe(rows[1])
    expect(keyword('absent')).toEqual([])
    expect(() => keyword('test', { topK: 0 })).toThrow(RangeError)
    expect(() => createKeywordSearch([...rows, ...rows], fields)).toThrow(TypeError)
    const source = encoder()
    const search = new SemanticSearch<DocumentPassage>(source)
    await search.index(rows, fields)
    for (const query of [' AX-204 ', 'CAFFÈ', 'refund', '   ', 'absent']) {
        expect(keyword(query, { topK: 1 })).toEqual(await search.search(query, { topK: 1, mode: 'keyword' }))
    }
    expect(source.embed).toHaveBeenCalledTimes(1)
    const result = await search.compare('reimbursement')
    expect(result.keyword).toEqual([])
    expect(result.hybrid[0].item).toBe(rows[0])
})

it('replaces a shorter document atomically, reuses unchanged vectors and never imports stale citations', async () => {
    const first = splitDocumentPage('manual', page('local refund policy'))
    const old = [...first, ...splitDocumentPage('manual', page('expired', 2))]
    const other = splitDocumentPage('terms', page('terms'))
    const source = encoder()
    const search = new SemanticSearch<DocumentPassage>(source)
    await search.index([...old, ...other], fields)
    const snapshot = await search.exportIndex()
    const updated = splitDocumentPage('manual', page('local return policy'))
    source.embed.mockRejectedValueOnce(new Error('interrupted'))
    await expect(search.index([...updated, ...other], fields)).rejects.toThrow('interrupted')
    expect((await search.search('expired', { mode: 'keyword' }))[0].item.page).toBe(2)
    await search.index([...updated, ...other], fields)
    expect(search.indexStats).toEqual({ encoded: 1, reused: 1 })
    expect(await search.search('expired', { mode: 'keyword' })).toEqual([])
    await search.update({ remove: other.map(p => p.id) })
    expect(search.size).toBe(1)
    const changed = splitDocumentPage('manual', page('local refund policy'), { maxLength: 100 })
    await expect(search.importIndex(snapshot, [...changed, old[1], ...other], fields)).rejects.toThrow(InvalidIndexError)
    await expect(search.importIndex(snapshot, [...updated, old[1], ...other], fields)).rejects.toThrow(InvalidIndexError)
    const fresh = page('local refund policy')
    fresh.blocks[0].x = 400
    await search.importIndex(snapshot, [...splitDocumentPage('manual', fresh), old[1], ...other], fields)
    expect((await search.search('refund', { mode: 'keyword' }))[0].item.regions[0].x).toBe(400)
    expect(search.indexStats).toEqual({ encoded: 0, reused: 3 })
    const calls = source.embed.mock.calls.length
    const normalized = await search.search('REFUND', { mode: 'keyword', queryNormalization: 'lowercase' })
    expect(await search.search('REFUND', { mode: 'keyword', queryNormalization: 'preserve' })).toEqual(normalized)
    expect(source.embed).toHaveBeenCalledTimes(calls)
    expect(await search.exportIndex()).toEqual(snapshot)
})
