// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { ImageEmbedding as BrowserEmbedding, ImageSearch as BrowserSearch } from '../src/ImageEmbedding'
import { serializeIndex } from '../src/indexSnapshot'
import { clipModel, models } from '../src/models'
import { ImageEmbedding, ImageSearch, InvalidIndexError, SemanticSearch } from '../src/node'
import { imageIdentity } from '../src/visual'

const vector = (i: number) => new Float32Array(512).fill(1, i, i + 1)
const photos = [1, 0, 1].map((feature, id) => ({ id, photo: Uint8Array.of(feature), revision: `private-revision-${id}` }))
const config = { id: 'id', image: 'photo', fingerprint: 'revision' } as const
const setup = () => {
    const encoder = {
        indexIdentity: imageIdentity,
        embedImage: vi.fn(async (input: Uint8Array) => ({ output: vector(input[0]) })),
        embedText: vi.fn(async (_text: string) => ({ output: vector(1) })),
    }
    const search = new ImageSearch<typeof photos[number]>(encoder)
    return { encoder, search }
}

it('ranks both modalities by cosine, breaking ties in catalog order without changing the query', async () => {
    const { encoder, search } = setup()
    expect(await search.search('empty')).toEqual([])
    expect(encoder.embedText).not.toHaveBeenCalled()
    const progress: number[] = []
    expect(await search.index(photos, {
        ...config,
        onIndexProgress: ({ processed }) => {
            progress.push(processed)
        },
    })).toBe(3)
    expect(progress).toEqual([1, 2, 3])
    expect(search.vectorBytes).toBe(6144)
    expect((await search.search('Red AX-204', { minScore: 0.1 })).map(hit => hit.id)).toEqual([0, 2])
    expect(encoder.embedText.mock.calls[0][0]).toBe('Red AX-204')
    expect(await search.search(Uint8Array.of(0), { topK: 1 })).toEqual([{ id: 1, item: photos[1], score: 1 }])
    await expect(search.search('  ')).rejects.toThrow(TypeError)
    await expect(search.search('x', { minScore: Number.NaN })).rejects.toThrow(RangeError)
    await expect(search.search('x', { topK: 0 })).rejects.toThrow(RangeError)
    expect(encoder.embedText).toHaveBeenCalledTimes(1)
})

it('imports a Node snapshot with metadata alone, validates every revision and never mixes text indexes', async () => {
    const { search } = setup()
    await search.index(photos, config)
    const data = await search.exportIndex()
    expect(new TextDecoder().decode(data)).not.toContain('private-revision')
    const records = photos.map(({ id, revision }) => ({ id, revision })).reverse()
    const embedImage = vi.fn()
    const browser = new BrowserSearch<typeof records[number]>({ indexIdentity: imageIdentity, embedImage, embedText: async () => ({ output: vector(1) }) })
    expect(await browser.importIndex(data, records, config)).toBe(3)
    expect((await browser.search('blue')).map(hit => hit.id)).toEqual([2, 0, 1])
    const changed = records.map(item => ({ ...item, revision: 'v2' }))
    for (const invalid of [changed, records.slice(1)]) {
        await expect(browser.importIndex(data, invalid, config)).rejects.toThrow(InvalidIndexError)
    }
    const bad = new Uint8Array(data.slice(0))
    bad[100] ^= 1
    await expect(browser.importIndex(bad, records, config)).rejects.toThrow(InvalidIndexError)
    const nonUnit = new Uint8Array(data.slice(0))
    new DataView(nonUnit.buffer).setFloat32(80, 2, true)
    nonUnit.set(new Uint8Array(await crypto.subtle.digest('SHA-256', nonUnit.subarray(0, -32))), nonUnit.length - 32)
    await expect(browser.importIndex(nonUnit, records, config)).rejects.toThrow('unit vectors')
    const semantic = new SemanticSearch<typeof records[number]>({ indexIdentity: imageIdentity, dimensions: 512, embed: async items => ({ output: items.map(() => vector(1)) }) })
    const fields = { id: 'id', fields: ['revision'] } as const
    await semantic.index(records, fields)
    await expect(semantic.importIndex(data, records, fields)).rejects.toThrow(InvalidIndexError)
    await expect(browser.importIndex(await semantic.exportIndex(), records, config)).rejects.toThrow(InvalidIndexError)
    expect(browser.size).toBe(3)
    expect(embedImage).not.toHaveBeenCalled()
})

it('pins fit and padding across runtimes and refuses incompatible snapshots without inference', async () => {
    const options = { fit: 'contain', background: '#Aa03FF' } as const
    const node = new ImageEmbedding(options)
    const browser = new BrowserEmbedding({ fit: 'contain', background: '#aa03ff' })
    const cover = new BrowserEmbedding({ fit: 'cover' })
    const white = new ImageEmbedding({ fit: 'contain' })
    const other = new BrowserEmbedding({ fit: 'contain', background: '#FFFFFF' })
    try {
        expect(cover.indexIdentity).toBe(imageIdentity)
        expect(node.indexIdentity).toBe(browser.indexIdentity)
        expect(white.indexIdentity).toBe(other.indexIdentity)
        expect(white.indexIdentity).not.toBe(node.indexIdentity)
        const source = new ImageSearch<typeof photos[number]>({ ...setup().encoder, indexIdentity: node.indexIdentity })
        await source.index(photos, config)
        const data = await source.exportIndex()
        const target = new BrowserSearch<typeof photos[number]>(browser)
        expect(await target.importIndex(data, photos, config)).toBe(3)
        expect(await target.exportIndex()).toEqual(data)
        for (const encoder of [cover, other]) {
            await expect(new BrowserSearch<typeof photos[number]>(encoder).importIndex(data, photos, config)).rejects.toThrow(InvalidIndexError)
            expect(encoder.visionReady || encoder.textReady).toBe(false)
        }
        expect(browser.visionReady || browser.textReady).toBe(false)
    }
    finally {
        cover.terminate()
        browser.terminate()
        other.terminate()
        await Promise.all([node.terminate(), white.terminate()])
    }
})

it('does not publish mixed vectors if a borrowed encoder changes framing during indexing', async () => {
    const { encoder, search } = setup()
    await search.index(photos, config)
    const current = await search.exportIndex()
    const contain = new BrowserEmbedding({ fit: 'contain' })
    encoder.embedImage.mockImplementationOnce(async () => {
        encoder.indexIdentity = contain.indexIdentity
        return { output: vector(0) }
    })
    await expect(search.index(photos, config)).rejects.toThrow('framing changed')
    await expect(search.search('blue')).rejects.toThrow('framing changed')
    expect(encoder.embedText).not.toHaveBeenCalled()
    encoder.indexIdentity = imageIdentity
    expect(await search.exportIndex()).toEqual(current)
    contain.terminate()
})

it('rejects unknown framing and malformed or irrelevant padding before starting an encoder', () => {
    for (const options of [{ fit: 'stretch' }, { fit: null }, { background: '#ffffff' }, ...['red', '#fff', '#aabbcc00', '#gg0000', ' #123456', null, 123].map(background => ({ fit: 'contain', background }))]) {
        expect(() => new ImageEmbedding(options as never)).toThrow(TypeError)
        expect(() => new BrowserEmbedding(options as never)).toThrow(TypeError)
    }
})

it('rejects old white-matte snapshots before inference without replacing an active index', async () => {
    const { encoder, search } = setup()
    await search.index(photos, config)
    const current = await search.exportIndex()
    const model = models[clipModel]
    const legacy = JSON.stringify([clipModel, model.revision, model.dtype, 512, 'white-center-224-v1', 'l2'])
    const schema = JSON.stringify(['visual-v1', legacy, 'id', 'revision'])
    const rows = photos.map(({ id, revision }) => ({ id, text: revision, vector: vector(1) }))
    const old = await serializeIndex(schema, rows, new AbortController().signal)
    await expect(search.importIndex(old, photos, config)).rejects.toThrow(InvalidIndexError)
    expect(await search.exportIndex()).toEqual(current)
    expect(encoder.embedImage).toHaveBeenCalledTimes(3)
})

it('rejects duplicate IDs, wrong input types and missing revisions before inference', async () => {
    const { search, encoder } = setup()
    await expect(search.index([photos[0], photos[0]], config)).rejects.toThrow('Duplicate ID')
    await expect(search.index([{ ...photos[0], revision: ' ' }], config)).rejects.toThrow('fingerprint')
    await expect(search.index(photos, { ...config, image: 'revision' })).rejects.toThrow('local image')
    expect(encoder.embedImage).not.toHaveBeenCalled()
    await search.index(photos, { id: 'id', image: item => item.photo })
    await expect(search.exportIndex()).rejects.toThrow('fingerprint')
})

it('rejects malformed or non-unit projections without replacing a working index', async () => {
    const { encoder, search } = setup()
    await search.index(photos, config)
    const snapshot = await search.exportIndex()
    const outsideSnapshotTolerance = vector(0)
    outsideSnapshotTolerance[0] = 1.000075
    for (const output of [new Float32Array(384), new Float32Array(512), vector(0).fill(Number.NaN), vector(0).fill(1), outsideSnapshotTolerance]) {
        encoder.embedImage.mockResolvedValueOnce({ output: vector(0) }).mockResolvedValueOnce({ output })
        await expect(search.index(photos, config)).rejects.toThrow()
        encoder.embedText.mockResolvedValueOnce({ output })
        await expect(search.search('square')).rejects.toThrow()
        expect(await search.exportIndex()).toEqual(snapshot)
    }
})

it('cancels ignored work and suspended progress, keeps the old snapshot, and invalidates outstanding queries', async () => {
    const { search, encoder } = setup()
    await search.index(photos, config)
    const control = new AbortController()
    const reason = { stop: true }
    const hung = new Promise<never>(() => {})
    await expect(search.index(photos, { ...config, signal: control.signal, onIndexProgress: () => {
        control.abort(reason)
        return hung
    } })).rejects.toBe(reason)
    expect(search.size).toBe(3)
    const interrupted = search.index(photos, { ...config, image: () => hung })
    const previous = expect(interrupted).rejects.toMatchObject({ name: 'AbortError' })
    await search.index(photos.slice(0, 1), config)
    await previous
    expect(search.size).toBe(1)
    encoder.embedText.mockReturnValueOnce(hung)
    const pending = search.search('blue')
    search.clear()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(search.size).toBe(0)
    await expect(search.exportIndex()).rejects.toThrow()
})

it('does not start a child for a path, empty bytes, an invalid header, a blank query or an aborted request', async () => {
    const encoder = new ImageEmbedding()
    try {
        for (const input of ['https://example.invalid' as unknown as Uint8Array, new Uint8Array(), Uint8Array.of(1)]) {
            await expect(encoder.embedImage(input)).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_INVALID' })
        }
        await expect(encoder.embedText(' ')).rejects.toThrow(TypeError)
        await expect(encoder.embedText('x'.repeat(1025))).rejects.toThrow(RangeError)
        await expect(encoder.embedImage(photos[0].photo, { signal: AbortSignal.abort('stop') })).rejects.toBe('stop')
        expect(encoder.visionReady || encoder.textReady).toBe(false)
    }
    finally {
        await encoder.terminate()
    }
    await expect(encoder.embedText('blue')).rejects.toMatchObject({ name: 'InvalidStateError' })
})
