// @vitest-environment node
import { Buffer } from 'node:buffer'
import { mkdtemp, readdir, readFile, rm, stat, symlink, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { expect, it, vi } from 'vitest'
import { Embedding, InvalidIndexError, SemanticSearch } from '../src/node/index'
import { SemanticSearch as CoreSearch } from '../src/SemanticSearch'

vi.mock('node:fs/promises', async (importOriginal) => {
    const fs = await importOriginal<typeof import('node:fs/promises')>()
    return { ...fs, unlink: vi.fn(fs.unlink) }
})

const rows = [{ id: 1, title: 'Desk lamp' }, { id: 2, title: 'Chair' }]
const config = { id: 'id', fields: ['title'] } as const
const fixture = () => ({
    dimensions: 2,
    indexIdentity: 'test-v1',
    embed: vi.fn(async (texts: string[]) => ({ output: texts.map((_, i) => new Float32Array([1, i])) })),
})

it('publishes a private complete snapshot once and never replaces an existing path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'search index-'))
    const file = join(root, 'catalog.vvai')
    const index = new SemanticSearch<typeof rows[number]>(fixture())
    try {
        await expect(index.saveIndex(file)).rejects.toThrow('built index')
        await index.index(rows, config)
        await expect(index.saveIndex(join(root, 'wrong.json'))).rejects.toThrow('.vvai')
        await expect(index.saveIndex(file, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        expect(await readdir(root)).toEqual([])
        const writers = await Promise.allSettled([index.saveIndex(file), index.saveIndex(file)])
        expect(writers.filter(w => w.status === 'fulfilled')).toHaveLength(1)
        expect(writers.find(w => w.status === 'rejected')?.reason).toMatchObject({ code: 'EEXIST' })
        expect(await readdir(root)).toEqual(['catalog.vvai'])
        const bytes = Buffer.from(await index.exportIndex())
        expect(await readFile(file)).toEqual(bytes)
        await index.update({ remove: [1] })
        await expect(index.saveIndex(file)).rejects.toMatchObject({ code: 'EEXIST' })
        if (process.platform !== 'win32') {
            expect((await stat(file)).mode & 0o077).toBe(0)
            const alias = join(root, 'alias.vvai')
            await symlink(file, alias)
            await expect(index.saveIndex(alias)).rejects.toMatchObject({ code: 'EEXIST' })
        }
        expect(await readFile(file)).toEqual(bytes)
    }
    finally {
        await rm(root, { force: true, recursive: true })
    }
})

it('does not turn a published snapshot into a failed save or mask EEXIST when cleanup fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'search cleanup-'))
    const warn = vi.spyOn(process, 'emitWarning').mockImplementation(() => {})
    try {
        const file = join(root, 'catalog.vvai')
        const index = new SemanticSearch<typeof rows[number]>(fixture())
        await index.index(rows, config)
        const expected = Buffer.from(await index.exportIndex())
        vi.mocked(unlink).mockRejectedValueOnce(new Error('private path'))
        await expect(index.saveIndex(file)).resolves.toBe(expected.byteLength)
        vi.mocked(unlink).mockRejectedValueOnce(new Error('private path'))
        await expect(index.saveIndex(file)).rejects.toMatchObject({ code: 'EEXIST' })
        expect(await readFile(file)).toEqual(expected)
        expect(warn).toHaveBeenCalledTimes(2)
        expect(JSON.stringify(warn.mock.calls)).not.toContain('private path')
    }
    finally {
        warn.mockRestore()
        await rm(root, { force: true, recursive: true })
    }
})

it('restores a misaligned Buffer without inference and rejects damage or a different space', async () => {
    const original = new CoreSearch<typeof rows[number]>(fixture())
    await original.index(rows, config)
    const bytes = Buffer.from(await original.exportIndex())
    const storage = Buffer.alloc(bytes.length + 5)
    bytes.copy(storage, 3)
    const view = storage.subarray(3, -2)
    const source = fixture()
    const index = new SemanticSearch<typeof rows[number]>(source)
    const loading = index.importIndex(view, rows, config)
    view.fill(0)
    await loading
    expect(Buffer.from(await index.exportIndex())).toEqual(bytes)
    await expect(index.importIndex(view, rows, config)).rejects.toBeInstanceOf(InvalidIndexError)
    await expect(index.importIndex(bytes, rows.slice(1), config)).rejects.toBeInstanceOf(InvalidIndexError)
    expect(index.size).toBe(2)
    expect(source.embed).not.toHaveBeenCalled()
    await index.importIndex(bytes, [rows[1], { id: 1, title: 'Floor lamp' }], { ...config, allowUpdates: true })
    expect(index.indexStats).toEqual({ reused: 1, encoded: 1 })
    const english = new Embedding({ model: 'Xenova/all-MiniLM-L6-v2' })
    const multilingual = new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
    const other = new CoreSearch<typeof rows[number]>({
        indexIdentity: multilingual.indexIdentity,
        embed: async texts => ({ output: texts.map(() => new Float32Array(384).fill(1)) }),
    })
    await other.index(rows, config)
    const incompatible = new SemanticSearch<typeof rows[number]>(english)
    await expect(incompatible.importIndex(await other.exportIndex(), rows, { ...config, allowUpdates: true })).rejects.toBeInstanceOf(InvalidIndexError)
    expect(english.ready).toBe(false)
    await Promise.all([english.terminate(), multilingual.terminate()])
})

it('rejects a superseded update and keeps queries on the last complete snapshot until publication', async () => {
    const source = fixture()
    const index = new SemanticSearch<typeof rows[number]>(source)
    await index.index(rows, config)
    source.embed.mockImplementationOnce(() => new Promise(() => {}))
    const first = index.update({ upsert: [{ id: 3, title: 'Unfinished' }] })
    expect((await index.search('lamp', { mode: 'keyword' }))[0].id).toBe(1)
    const last = index.update({ remove: [1] })
    await expect(first).rejects.toMatchObject({ name: 'AbortError' })
    expect(await last).toBe(1)
    expect(await index.search('lamp', { mode: 'keyword' })).toEqual([])
})
