import type { TranslationPair } from '../../src'
import type { LocaleRow } from '../utils/i18nCatalog'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { getTranslationCapabilities, Translator } from '../../src'
import { changed, editable, editMessage } from '../utils/i18nCatalog'
import { canSuggest, SuggestionValidationError, suggestMessage } from '../utils/i18nMessages'
import { useGlossary } from './useGlossary'

const opus = {
    'en-it': 'Xenova/opus-mt-en-it',
    'it-en': 'Xenova/opus-mt-it-en',
} as const

export const useI18nSuggestions = () => {
    const glossary = useGlossary()
    const model = ref<string>()
    const native = ref<'ready' | 'download' | 'checking' | 'unavailable'>('unavailable')
    const engine = ref<'opus' | 'native'>('opus')
    const message = ref('')
    const progress = ref<Record<string, number>>({})
    const current = shallowRef<AbortController>()
    const busy = computed(() => !!current.value)
    const canTranslate = computed(() => engine.value === 'opus' ? !!model.value : ['ready', 'download'].includes(native.value))
    let pair: TranslationPair | undefined
    let translator: Translator | undefined

    const release = () => {
        const previous = current.value
        current.value = undefined
        previous?.abort()
        translator?.terminate()
        translator = undefined
        progress.value = {}
        message.value = ''
    }
    watch(engine, release, { flush: 'sync' })
    const reset = () => {
        release()
        glossary.reset()
        pair = undefined
        model.value = undefined
        native.value = 'unavailable'
    }
    onScopeDispose(reset)
    const prepare = async ({ from, to }: TranslationPair) => {
        reset()
        const languages = { from, to }
        pair = languages
        const direction = `${new Intl.Locale(pair.from).language}-${new Intl.Locale(pair.to).language}`
        if (typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && (direction === 'en-it' || direction === 'it-en')) {
            model.value = opus[direction]
        }
        engine.value = model.value ? 'opus' : 'native'
        native.value = 'checking'
        try {
            const info = await getTranslationCapabilities({ ...languages, provider: 'native' })
            if (pair !== languages) {
                return
            }
            if (!info.provider) {
                native.value = 'unavailable'
                return
            }
            native.value = info.download === 'browser' ? 'download' : 'ready'
        }
        catch {
            if (pair === languages) {
                native.value = 'unavailable'
            }
        }
    }

    const createBatchTranslator = (languages: TranslationPair, signal: AbortSignal) => {
        const cache = new Map<string, string>()
        const terms = glossary.options.value
        return async (text: string) => {
            signal.throwIfAborted()
            const previous = cache.get(text)
            if (previous !== undefined) {
                return previous
            }
            if (translator?.terminated) {
                translator = undefined
            }
            translator ??= new Translator(engine.value === 'native'
                ? { ...languages, provider: 'native' }
                : { ...languages, provider: 'transformers', model: model.value })
            const { output } = await translator.translate(text, {
                ...terms,
                signal,
                onProgress: (event) => {
                    if (!signal.aborted) {
                        progress.value[event.file] = event.progress
                    }
                },
            })
            cache.set(text, output)
            return output
        }
    }

    const eligible = (row: LocaleRow) => editable(row) && !changed(row) && canSuggest(row.source)
    const suggestRow = async (row: LocaleRow, translate: (text: string) => Promise<string>, signal: AbortSignal) => {
        try {
            const draft = await suggestMessage(row.source, translate, signal)
            signal.throwIfAborted()
            if (eligible(row)) {
                editMessage(row, draft)
            }
        }
        catch (error) {
            if (signal.aborted || !(error instanceof SuggestionValidationError)) {
                throw error
            }
            if (eligible(row)) {
                row.suggestionError = error.message
            }
        }
    }
    const suggest = async (rows: LocaleRow[]) => {
        if (!pair || busy.value || !canTranslate.value || glossary.error.value) {
            return
        }
        const pending = rows.filter(eligible)
        if (!pending.length) {
            return
        }
        const controller = new AbortController()
        const { signal } = controller
        const translate = createBatchTranslator(pair, signal)
        current.value = controller
        try {
            for (const [index, row] of pending.entries()) {
                signal.throwIfAborted()
                if (!eligible(row)) {
                    continue
                }
                message.value = `Suggesting ${index + 1} of ${pending.length}: ${row.label}`
                await suggestRow(row, translate, signal)
            }
            signal.throwIfAborted()
            const skipped = pending.filter(row => row.suggestionError).length
            const summary = skipped ? `${skipped} skipped. Check the flagged messages. ` : ''
            message.value = `${summary}Suggestions are drafts. Review each change before exporting.`
        }
        catch (error) {
            if (!signal.aborted) {
                message.value = error instanceof Error ? error.message : 'Could not suggest a translation.'
            }
        }
        finally {
            if (current.value === controller) {
                current.value = undefined
                progress.value = {}
            }
        }
    }
    const cancel = () => {
        release()
        message.value = 'Stopped. Completed drafts are still available for review.'
    }
    return { prepare, reset, suggest, cancel, eligible, busy, canTranslate, engine, native, model, message, progress, glossary }
}
