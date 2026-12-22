import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useI18nSuggestions } from '../docs/composables/useI18nSuggestions'
import { approveMessage, compareLocales, editMessage, exportLocale } from '../docs/utils/i18nCatalog'
import { captureWorkers } from './controlledWorker'

const languages = { from: 'en', to: 'it' }
const setup = () => {
    const workers = captureWorkers()
    vi.stubGlobal('Translator', undefined)
    const scope = effectScope()
    const api = scope.run(() => useI18nSuggestions())!
    const review = compareLocales(
        { code: 'en', format: 'yaml', text: 'greeting: Hello {name}\nwelcome: Hello {0}\naction: Open\nlink: "@:action"' },
        { code: 'it', format: 'json', text: '' },
    )
    return { api, scope, review, workers }
}

afterEach(() => vi.unstubAllGlobals())

describe('locale suggestions', () => {
    it('never loads a model on compare, reuses text, and keeps human edits out of a batch', async () => {
        const { api, scope, review, workers } = setup()
        try {
            await api.prepare(languages)
            expect(workers).toHaveLength(0)
            const [a, b, manual, link] = review.rows
            editMessage(manual, 'Apri')
            approveMessage(manual)
            const batch = api.suggest(review.rows)
            const worker = workers[0]
            expect(worker.messages[0]).toMatchObject({ action: 'init', model: 'Xenova/opus-mt-en-it' })
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.text).toBe('Hello'))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: 'Ciao' })
            await batch
            expect(worker.messages).toHaveLength(2)
            expect(a.draft).toBe('Ciao {name}')
            expect(b.draft).toBe('Ciao {0}')
            expect(link.draft).toBe('')
            expect(api.eligible(link)).toBe(false)
            expect(api.eligible({ ...link, source: 'See @:action' })).toBe(true)
            expect(api.eligible({ ...link, source: '{name} 42 https://example.org' })).toBe(false)
            expect(JSON.parse(exportLocale(review, 'json', 'changes'))).toEqual({ action: 'Apri' })
        }
        finally {
            scope.stop()
        }
        expect(workers[0].terminate).toHaveBeenCalledOnce()
    })

    it('recreates a failed worker on explicit retry without losing drafts or approvals', async () => {
        const { api, scope, review, workers } = setup()
        try {
            await api.prepare(languages)
            const [a, b, manual] = review.rows
            editMessage(manual, 'Apri')
            approveMessage(manual)
            editMessage(b, 'Salve {0}')
            const first = api.suggest(review.rows)
            workers[0].dispatchEvent(new ErrorEvent('error', { message: 'worker unavailable' }))
            await first
            expect(api.message.value).toBe('worker unavailable')
            expect(workers[0].terminate).toHaveBeenCalledOnce()
            expect(workers).toHaveLength(1)
            const retry = api.suggest(review.rows)
            expect(workers).toHaveLength(2)
            const second = workers[1]
            second.emit({ status: 'ready' })
            await vi.waitFor(() => expect(second.messages[1]?.text).toBe('Hello'))
            second.emit({ status: 'result', key: second.messages[1].key, output: 'Ciao' })
            await retry
            expect(a.draft).toBe('Ciao {name}')
            expect(b.draft).toBe('Salve {0}')
            expect(JSON.parse(exportLocale(review, 'json', 'changes'))).toEqual({ action: 'Apri' })
        }
        finally {
            scope.stop()
        }
    })

    it('skips invalid suggestions with a row error but still drafts later messages', async () => {
        const { api, scope, review, workers } = setup()
        try {
            await api.prepare(languages)
            const [a, , b] = review.rows
            const batch = api.suggest([a, b])
            const worker = workers[0]
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.text).toBe('Hello'))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: 'Ciao {other}' })
            await vi.waitFor(() => expect(worker.messages[2]?.text).toBe('Open'))
            worker.emit({ status: 'result', key: worker.messages[2].key, output: 'Apri' })
            await batch
            expect(a.draft).toBe('')
            expect(a.suggestionError).toContain('placeholders')
            expect(b.draft).toBe('Apri')
            expect(api.message.value).toContain('1 skipped')
            editMessage(a, 'Salve {name}')
            expect(a.suggestionError).toBeUndefined()
            expect(() => exportLocale(review, 'json', 'changes')).toThrow('Approve')
        }
        finally {
            scope.stop()
        }
    })

    it('ignores stale success and failure for repeated probes of the same pair object', async () => {
        const { api, scope } = setup()
        const old = Promise.withResolvers<string>()
        const stale = Promise.withResolvers<string>()
        const availability = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce('unavailable').mockReturnValueOnce(stale.promise).mockResolvedValueOnce('available')
        vi.stubGlobal('Translator', { availability, create: vi.fn() })
        try {
            const first = api.prepare(languages)
            await api.prepare(languages)
            old.resolve('available')
            await first
            expect(api.native.value).toBe('unavailable')
            const third = api.prepare(languages)
            await api.prepare(languages)
            stale.reject(new Error('late error'))
            await third
            expect(api.native.value).toBe('ready')
        }
        finally {
            scope.stop()
        }
    })

    it('cancels the outstanding key without losing earlier drafts or approving late completions', async () => {
        const { api, scope, review, workers } = setup()
        try {
            await api.prepare(languages)
            const batch = api.suggest(review.rows)
            const worker = workers[0]
            worker.emit({ status: 'ready' })
            await vi.waitFor(() => expect(worker.messages[1]?.text).toBe('Hello'))
            worker.emit({ status: 'result', key: worker.messages[1].key, output: 'Ciao' })
            await vi.waitFor(() => expect(worker.messages[2]?.text).toBe('Open'))
            api.cancel()
            expect(worker.messages.at(-1)).toEqual({ action: 'cancel', key: worker.messages[2].key })
            worker.emit({ status: 'result', key: worker.messages[2].key, output: 'Late' })
            await batch
            expect(api.busy.value).toBe(false)
            expect(review.rows.map(r => r.draft)).toEqual(['Ciao {name}', 'Ciao {0}', '', ''])
            expect(() => exportLocale(review, 'yaml', 'changes')).toThrow('Approve')
        }
        finally {
            scope.stop()
        }
    })

    it('ignores a stale availability probe and leaves unsupported directions manual', async () => {
        const { api, scope, review, workers } = setup()
        const probe = Promise.withResolvers<string>()
        vi.stubGlobal('Translator', { availability: vi.fn().mockReturnValueOnce(probe.promise).mockResolvedValue('unavailable'), create: vi.fn() })
        try {
            const old = api.prepare(languages)
            await api.prepare({ from: 'de', to: 'fr' })
            probe.resolve('available')
            await old
            expect(api.canTranslate.value).toBe(false)
            await api.suggest(review.rows)
            expect(workers).toHaveLength(0)
        }
        finally {
            scope.stop()
        }
    })

    it('only uses a selected native pair and never retries a rejection with OPUS', async () => {
        const { api, scope, review, workers } = setup()
        const create = vi.fn().mockRejectedValue(new Error('Native request denied'))
        vi.stubGlobal('Translator', { availability: async () => 'downloadable', create })
        try {
            await api.prepare(languages)
            expect(create).not.toHaveBeenCalled()
            api.engine.value = 'native'
            await api.suggest(review.rows)
            expect(create).toHaveBeenCalledOnce()
            expect(api.message.value).toContain('denied')
            expect(workers).toHaveLength(0)
        }
        finally {
            scope.stop()
        }
    })
})
