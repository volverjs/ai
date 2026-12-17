import { VolverPlugin } from '@volverjs/ui-vue'
import { VvCombobox } from '@volverjs/ui-vue/components'
import { describe, expect, it, vi } from 'vitest'
import { createApp, effectScope, h, ref, watchEffect } from 'vue'
import { embeddingIdentity, SemanticSearch } from '../src'
import { useEmbedding, useSemanticCombobox } from '../src/vue'
import { controlWorkers } from './controlledWorker'

const workerOf = controlWorkers()
const model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
const selection = { id: 'id', fields: ['title'] } as const
const config = { ...selection, model, global: true, topK: 1 } as const
const items = [
    { id: 0, title: 'Rimborso', note: 'hidden' },
    { id: '0', title: 'Caffè AX-204', note: 'hidden' },
    { id: 'lamp', title: 'Lamp LX-317', note: 'hidden' },
]
type Product = typeof items[number]
const vec = (n: number) => {
    const v = new Float32Array(384)
    v[n] = 1
    return v
}
const fixture = async () => {
    const index = new SemanticSearch<Product>({
        indexIdentity: embeddingIdentity(model),
        embed: async texts => ({ output: texts.map((_, n) => vec(n)) }),
    })
    await index.index(items, selection)
    return index.exportIndex()
}
const setup = () => {
    const scope = effectScope()
    const selected = ref<(string | number)[]>(['lamp'])
    const { api, worker } = scope.run(() => ({
        api: useSemanticCombobox<Product>({ ...config, selected }),
        worker: workerOf(useEmbedding(config).embedding),
    }))!
    api.setItems(items)
    return { api, worker, scope, selected }
}

describe('semantic combobox', () => {
    it('serves bounded keyword results and keeps the selected labels without model messages', async () => {
        const { api, selected, worker, scope } = setup()
        expect(await api.searchFunction('')).toEqual([items[0]])
        expect(api.options.value).toEqual([items[0], items[2]])
        selected.value = [0, '0']
        expect(await api.searchFunction('CAFFE')).toEqual([items[1]])
        expect(api.options.value).toEqual([items[1], items[0]])
        expect(await api.searchFunction('hidden')).toEqual([])
        expect(api.options.value).toEqual([items[0], items[1]])
        expect(worker.messages).toEqual([])
        api.clear()
        expect(api.options.value).toEqual([])
        scope.stop()
        expect(worker.terminate).toHaveBeenCalledOnce()
    })

    it('requires explicit consent after import and keeps short queries local', async () => {
        const { api, worker, scope } = setup()
        await api.importIndex(await fixture(), items)
        expect(api.indexStats.value.reused).toBe(3)
        expect(await api.searchFunction('refund')).toEqual([])
        await api.enableSemantic()
        expect(await api.searchFunction('AI')).toEqual([])
        expect(worker.messages).toEqual([])
        const pending = api.searchFunction('refund')
        expect(api.searchFunction(' refund ')).toBe(pending)
        await vi.waitFor(() => expect(worker.messages[0]?.action).toBe('init'))
        worker.emit({ status: 'ready' })
        await vi.waitFor(() => expect(worker.messages[1]?.texts).toEqual(['refund']))
        worker.emit({ status: 'result', key: worker.messages[1].key, output: [vec(0)] })
        expect(await pending).toEqual([items[0]])
        api.disableSemantic()
        expect(await api.searchFunction('refund')).toEqual([])
        expect(worker.messages).toHaveLength(2)
        scope.stop()
    })

    it('shares the same inference for automatic keyboard capitalization and uppercase input', async () => {
        const { api, worker, scope } = setup()
        try {
            await api.importIndex(await fixture(), items)
            await api.enableSemantic()
            const first = api.searchFunction('Lampada per leggere')
            expect(api.searchFunction(' LAMPADA   PER LEGGERE ')).toBe(first)
            await vi.waitFor(() => expect(worker.messages[0]?.action).toBe('init'))
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.texts).toEqual(['lampada per leggere']))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: [vec(2)] })
            expect(await first).toEqual([items[2]])
            expect(api.searchFunction('lampada per leggere')).toBe(first)
            expect(worker.messages).toHaveLength(2)
        }
        finally {
            scope.stop()
        }
    })

    it('cancels superseded queries and falls back on inference errors without retrying on each keystroke', async () => {
        const { api, worker, scope } = setup()
        const build = api.enableSemantic()
        worker.emit({ status: 'ready' })
        await vi.waitFor(() => expect(worker.messages[1]?.texts).toEqual(items.map(item => item.title)))
        worker.emit({ status: 'result', key: worker.messages[1].key, output: [vec(0), vec(1), vec(2)] })
        await build
        const stale = api.searchFunction('refund')
        await vi.waitFor(() => expect(worker.messages[2]?.action).toBe('embed'))
        const fresh = api.searchFunction('AX-204')
        await vi.waitFor(() => expect(worker.messages.at(-1)?.texts).toEqual(['AX-204']))
        expect(worker.messages[3]).toEqual({ action: 'cancel', key: worker.messages[2].key })
        worker.emit({ status: 'result', key: worker.messages[2].key, output: [vec(0)] })
        worker.emit({ status: 'error', key: worker.messages[4].key, error: new Error('inference failed') })
        expect(await stale).toEqual([])
        expect(await fresh).toEqual([items[1]])
        expect(api.searchError.value?.message).toContain('inference failed')
        expect(api.semanticEnabled.value).toBe(false)
        expect(await api.searchFunction('lamp')).toEqual([items[2]])
        expect(worker.messages).toHaveLength(5)
        scope.stop()
    })

    it('keeps the previous keyword catalog after failed activation or an invalid file', async () => {
        const { api, worker, scope } = setup()
        const build = api.enableSemantic()
        worker.emit({ status: 'error', error: new Error('offline') })
        expect(await build).toBeUndefined()
        expect(api.indexError.value?.message).toBe('offline')
        expect(await api.importIndex(new Uint8Array(0), items)).toBeUndefined()
        expect(await api.searchFunction('lamp')).toEqual([items[2]])
        expect(worker.messages).toHaveLength(1)
        scope.stop()
    })

    it.each(['replace', 'clear', 'clearCache'])('does not republish a stale first page on %s with a synchronous filter', async (action) => {
        const { api, scope, selected } = setup()
        selected.value = []
        const next = [{ id: 'new', title: 'New catalog', note: '' }]
        try {
            await api.importIndex(await fixture(), items)
            await api.enableSemantic()
            scope.run(() => watchEffect(() => {
                void api.searchFunction('')
            }, { flush: 'sync' }))
            await api.searchFunction('')
            if (action === 'replace') {
                api.setItems(next)
            }
            else if (action === 'clear') {
                api.clear()
            }
            else {
                await api.clearCache()
            }
            await new Promise(resolve => setTimeout(resolve, 0))
            expect(api.options.value).toEqual(action === 'replace' ? next : [])
        }
        finally {
            scope.stop()
        }
    })

    it('recomputes the same query when a local catalog becomes semantic', async () => {
        const { api, scope, worker, selected } = setup()
        selected.value = []
        try {
            scope.run(() => watchEffect(() => {
                void api.searchFunction('refund')
            }, { flush: 'sync' }))
            expect(await api.searchFunction('refund')).toEqual([])
            const building = api.enableSemantic()
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.action).toBe('embed'))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: [vec(0), vec(1), vec(2)] })
            await building
            await vi.waitFor(() => expect(worker.messages[2]?.texts).toEqual(['refund']))
            worker.emit({ status: 'result', key: worker.messages[2].key, output: [vec(0)] })
            expect(await api.searchFunction('refund')).toEqual([items[0]])
            expect(worker.messages).toHaveLength(3)
        }
        finally {
            scope.stop()
        }
    })

    it('preserves vowel signs and expands sharp s before model consent', async () => {
        const { api, worker, scope } = setup()
        try {
            api.setItems(['दान', 'दिन', 'Straße'].map(title => ({ id: title, title, note: '' })))
            expect((await api.searchFunction('दिन'))[0].id).toBe('दिन')
            expect((await api.searchFunction('STRASSE'))[0].id).toBe('Straße')
            expect(worker.messages).toEqual([])
        }
        finally {
            scope.stop()
        }
    })

    it('filters a real VvCombobox without filtering out paraphrases or losing its current value', async () => {
        const selected = ref('lamp')
        const root = document.createElement('div')
        document.body.append(root)
        const create = () => useSemanticCombobox<Product>({ ...config, selected })
        let api!: ReturnType<typeof create>
        let worker!: ReturnType<typeof workerOf>
        const app = createApp({
            setup() {
                api = create()
                worker = workerOf(useEmbedding(config).embedding)
                return () => h(VvCombobox, {
                    name: 'product',
                    label: 'Product',
                    searchable: true,
                    debounceSearch: 50,
                    modelValue: selected.value,
                    options: api.options.value,
                    labelKey: 'title',
                    valueKey: 'id',
                    searchFunction: api.searchFunction,
                })
            },
        })
        app.use(VolverPlugin)
        try {
            app.mount(root)
            await api.importIndex(await fixture(), items)
            await api.enableSemantic()
            const control = root.querySelector<HTMLElement>('[role="combobox"]')!
            control.click()
            await vi.waitFor(() => expect(document.querySelector('input[type="search"]')).toBeTruthy())
            const input = document.querySelector<HTMLInputElement>('input[type="search"]')!
            for (const value of ['ref', 'refun', 'refund']) {
                input.value = value
                input.dispatchEvent(new Event('input', { bubbles: true }))
            }
            await vi.waitFor(() => expect(worker.messages[0]?.action).toBe('init'))
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.texts).toEqual(['refund']))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: [vec(0)] })
            await vi.waitFor(() => expect(document.querySelector('.vv-dropdown-option')?.textContent).toContain('Rimborso'))
            expect(control.textContent).toContain('Lamp LX-317')
            expect(api.options.value).toHaveLength(2)
            expect(worker.messages).toHaveLength(2)
        }
        finally {
            app.unmount()
            root.remove()
        }
    })
})
