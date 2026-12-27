import type { DocumentPage, DocumentReaderOptions } from '../src/documents'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { usePdfSearch } from '../docs/composables/usePdfSearch'
import { DocumentError, DocumentReader, splitDocumentPage } from '../src/documents'
import { Embedding } from '../src/Embedding'

const sample: DocumentPage = {
    number: 2,
    pageCount: 2,
    width: 300,
    height: 400,
    text: 'Example',
    source: 'ocr',
    blocks: [{ text: 'Example', x: 10, y: 20, width: 100, height: 20 }],
}
const setup = () => {
    const file = shallowRef<File | undefined>(new File(['test'], 'example.pdf'))
    const settings = shallowRef<DocumentReaderOptions>({ ocr: 'never' })
    const read = vi.spyOn(DocumentReader.prototype, 'readPassages').mockResolvedValue(splitDocumentPage('current', sample))
    const embed = vi.spyOn(Embedding.prototype, 'embed').mockResolvedValue({ output: [new Float32Array(384).fill(1)] } as Awaited<ReturnType<Embedding['embed']>>)
    const terminate = vi.spyOn(Embedding.prototype, 'terminate')
    const scope = effectScope()
    const ui = scope.run(() => usePdfSearch(file, settings))!
    ui.query.value = 'example'
    return { file, settings, read, embed, terminate, ui, scope }
}

afterEach(() => vi.restoreAllMocks())

it('searches once per file and settings, rechecks citations and loads embeddings only on request', async () => {
    const { ui, scope, read, file, embed, terminate, settings } = setup()
    try {
        await ui.search()
        const hit = ui.hits.value![0].item
        expect(ui.locate(hit, { ...sample, text: 'Changed' })).toBeUndefined()
        expect(ui.locate(hit, { ...sample, source: 'native' })).toBeUndefined()
        expect(ui.locate(hit, { ...sample, blocks: [{ ...sample.blocks[0], x: 80 }] })?.regions[0].x).toBe(80)
        ui.query.value = 'missing'
        expect(ui.selected.value).toBeUndefined()
        await ui.search()
        expect(ui.hits.value).toEqual([])
        expect(read).toHaveBeenCalledOnce()
        expect(embed).not.toHaveBeenCalled()
        ui.ranking.value = 'hybrid'
        await ui.search()
        expect(embed).toHaveBeenCalledTimes(2)
        expect(ui.hits.value![0].item).toBe(hit)
        ui.ranking.value = 'keyword'
        await ui.search()
        expect(ui.hits.value).toEqual([])
        expect(embed).toHaveBeenCalledTimes(2)
        settings.value = { ocr: 'auto', language: 'en' }
        expect(ui.hits.value).toBeUndefined()
        expect(terminate).toHaveBeenCalledOnce()
        ui.query.value = 'example'
        await ui.search()
        expect(read).toHaveBeenCalledTimes(2)
        file.value = undefined
        expect(ui.hits.value).toBeUndefined()
        expect(ui.locate(hit, sample)).toBeUndefined()
    }
    finally {
        scope.stop()
    }
})

it('drops the highlight if a later OCR reading cannot be split into passages', async () => {
    const { ui, scope } = setup()
    try {
        await ui.search()
        const hit = ui.hits.value![0].item
        expect(ui.locate(hit, sample)).toBeDefined()
        const changed = { ...sample, text: `Example\n\na${'\u0301'.repeat(385)}` }
        expect(ui.locate(hit, changed)).toBeUndefined()
        expect(ui.selected.value).toBeUndefined()
    }
    finally {
        scope.stop()
    }
})

it('keeps safe PDF diagnostics separate from model failures and clears errors on retry', async () => {
    const { ui, scope, read, embed } = setup()
    try {
        read.mockRejectedValueOnce(new DocumentError('invalid'))
        await ui.search()
        expect(ui.searchError.value).toBe('Cannot open this PDF')
        ui.ranking.value = 'hybrid'
        expect(ui.searchError.value).toBeUndefined()
        embed.mockImplementationOnce(async function (this: Embedding) {
            this.terminate()
            throw new Error('private input or URL')
        })
        await ui.search()
        expect(ui.searchError.value).toMatch(/MiniLM/)
        expect(ui.searchError.value).not.toContain('private')
        await ui.search()
        expect(embed.mock.contexts[1]).not.toBe(embed.mock.contexts[0])
        expect(read).toHaveBeenCalledTimes(2)
        expect(ui.searchError.value).toBeUndefined()
        expect(ui.hits.value).toHaveLength(1)
    }
    finally {
        scope.stop()
    }
})

it.each(['resolve', 'reject'])('allows keyword retry when an interrupted encoder later settles: %s', async (outcome) => {
    const { ui, scope, read, embed, terminate } = setup()
    try {
        const pending = Promise.withResolvers<Awaited<ReturnType<Embedding['embed']>>>()
        embed.mockReturnValueOnce(pending.promise)
        ui.ranking.value = 'hybrid'
        const search = ui.search()
        await vi.waitFor(() => expect(embed).toHaveBeenCalledOnce())
        ui.cancelSearch()
        expect(terminate).toHaveBeenCalledOnce()
        expect(embed.mock.calls[0][1]?.signal?.aborted).toBe(true)
        await search
        expect(ui.hits.value).toBeUndefined()
        ui.ranking.value = 'keyword'
        await ui.search()
        expect(read).toHaveBeenCalledOnce()
        expect(ui.hits.value?.[0].item.page).toBe(2)
        const status = ui.status.value
        if (outcome === 'resolve') {
            pending.resolve({ output: [new Float32Array(384).fill(1)] } as Awaited<ReturnType<Embedding['embed']>>)
        }
        else {
            pending.reject(new Error('late response'))
        }
        await Promise.resolve()
        expect(ui.status.value).toBe(status)
        expect(ui.hits.value?.[0].item.page).toBe(2)
    }
    finally {
        scope.stop()
    }
})

it.each(['cancel', 'replace', 'dispose'])('discards late document search results on %s', async (action) => {
    const { file, ui, scope, read, embed } = setup()
    const pending = Promise.withResolvers<ReturnType<typeof splitDocumentPage>>()
    read.mockReturnValueOnce(pending.promise)
    ui.ranking.value = 'semantic'
    const searching = ui.search()
    const { signal } = read.mock.calls[0][1]
    if (action === 'replace') {
        file.value = new File(['different'], 'example.pdf')
    }
    else if (action === 'dispose') {
        scope.stop()
    }
    else {
        ui.cancelSearch()
    }
    expect(signal?.aborted).toBe(true)
    pending.resolve(splitDocumentPage('current', sample))
    await searching
    expect(ui.searching.value).toBe(false)
    expect(ui.hits.value).toBeUndefined()
    expect(embed).not.toHaveBeenCalled()
    scope.stop()
})
