import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { Embedding, getTranslationCapabilities, Translator } from '../src'
import { useEmbedding, useSemanticSearch } from '../src/vue'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const options = { model, global: true } as const

describe('embeddings', () => {
    it('does not download on construction, invalid input or pre-aborted requests', async () => {
        const embedding = new Embedding(options)
        const worker = workerOf(embedding)
        await expect(embedding.embed('  ')).rejects.toThrow(TypeError)
        await expect(embedding.embed([])).rejects.toThrow(RangeError)
        await expect(embedding.embed(Array.from<string>({ length: 17 }).fill('a'))).rejects.toThrow(RangeError)
        await expect(embedding.embed('hello', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
        expect(worker.messages).toEqual([])
        embedding.terminate()
    })

    it('does not accept an embedding model for translation or a translation model for embeddings', async () => {
        expect(() => new Embedding({ model: 'Xenova/opus-mt-en-it' as never })).toThrow(TypeError)
        const translator = new Translator({ model })
        await expect(translator.init()).rejects.toThrow(TypeError)
        await expect(getTranslationCapabilities({ model, from: 'en', to: 'it' })).resolves.toMatchObject({ provider: null })
        expect(workerOf(translator).messages).toEqual([])
        translator.terminate()
    })

    it('shares model loading, snapshots input and cancels just one keyed batch', async () => {
        const embedding = new Embedding({ model, modelBaseUrl: '/weights/', wasmBaseUrl: '/ort/' })
        const worker = workerOf(embedding)
        const controller = new AbortController()
        const input = ['first']
        const first = embedding.embed(input, { signal: controller.signal })
        input[0] = 'changed'
        const second = embedding.embed('second')
        expect(worker.messages).toEqual([{ action: 'init', options: { model, modelBaseUrl: '/weights/', wasmBaseUrl: '/ort/' } }])
        worker.emit({ status: 'ready' })
        await Promise.resolve()
        const [, a, b] = worker.messages
        expect(a.texts).toEqual(['first'])
        controller.abort()
        await expect(first).rejects.toMatchObject({ name: 'AbortError' })
        expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key: a.key })
        worker.emit({ status: 'result', key: b.key, output: [new Float32Array([1, 0])] })
        await expect(second).resolves.toMatchObject({ key: b.key })
        embedding.terminate()
    })

    it('shares the Vue worker but never the indexed records, and drops late search results', async () => {
        const scope = effectScope()
        const { api, other, shared } = scope.run(() => ({
            api: useSemanticSearch<{ id: number, title: string }>(options),
            other: useSemanticSearch<{ id: number, title: string }>(options),
            shared: useEmbedding(options),
        }))!
        const worker = workerOf(shared.embedding)
        const build = api.index([{ id: 1, title: 'Hello' }], { id: 'id', fields: ['title'] })
        worker.emit({ status: 'ready' })
        await vi.waitFor(() => expect(worker.messages).toHaveLength(2))
        const finish = (key: string) => worker.emit({ status: 'result', key, output: [new Float32Array(384).fill(1)] })
        finish(worker.messages[1].key)
        expect(await build).toBe(1)
        expect(api.size.value).toBe(1)
        expect(api.vectorBytes.value).toBe(384 * 4)
        expect(other.size.value).toBe(0)
        const data = await api.exportIndex()
        const row = { id: 1, title: 'Hello' }
        expect(await other.importIndex(data, [row], { id: 'id', fields: ['title'] })).toBe(1)
        expect(other.indexStats.value).toEqual({ encoded: 0, reused: 1 })
        expect(await other.update({ remove: [1] })).toBe(0)
        expect(other.size.value).toBe(0)
        expect(api.size.value).toBe(1)
        expect(worker.messages).toHaveLength(2)
        expect(api.indexProgress.value).toEqual({ processed: 1, total: 1 })
        const search = api.compare('hello', { semanticWeight: 0.6 })
        await vi.waitFor(() => expect(worker.messages).toHaveLength(3))
        finish(worker.messages[2].key)
        const comparison = await search
        expect(api.comparison.value).toBe(comparison)
        expect(api.results.value).toEqual(comparison?.hybrid)
        expect(api.results.value[0].id).toBe(1)
        await api.search('hello', { mode: 'keyword' })
        expect(api.comparison.value).toBeUndefined()
        expect(worker.messages).toHaveLength(3)
        const pending = api.search('goodbye')
        await vi.waitFor(() => expect(worker.messages).toHaveLength(4))
        api.clear()
        finish(worker.messages[3].key)
        await expect(pending).resolves.toBeUndefined()
        expect(api.results.value).toEqual([])
        expect(api.size.value).toBe(0)
        expect(api.searchError.value).toBeUndefined()
        scope.stop()
        expect(worker.terminate).toHaveBeenCalledOnce()
    })
})
