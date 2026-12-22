import type { Ref } from 'vue'
import type { LanguageDetectionSource } from '../LanguageDetector'
import type { OcrTranslation } from '../translateOcr'
import type { GlossaryOptions, OcrResult, TranslationOptions } from '../types'
import { computed, getCurrentScope, onScopeDispose, unref, watch } from 'vue'
import { createGlossary } from '../glossary'
import { runtimeOptions } from '../models'
import { translateOcr } from '../translateOcr'
import { Translator } from '../Translator'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<Translator>()

type TranslatorConfig = TranslationOptions & { global?: boolean, autoInit?: boolean }

const useTranslationSession = (config: TranslatorConfig, kind: 'text' | 'ocr') => {
    const { global, autoInit, ...options } = config
    if (options.glossary !== undefined) {
        options.glossary = createGlossary(options.glossary)
    }
    // The text composable exposes the raw translator. It must not own an OCR session.
    const key = JSON.stringify([
        kind,
        options.provider ?? 'transformers',
        options.model,
        options.from,
        options.to,
        options.provider === 'auto' && options.allowFallback === true,
        options.glossary,
        options.calendarGlossary !== false,
        runtimeOptions(options),
    ])
    const translator = acquire(() => new Translator(options), global, key)
    const { init: initialize, ...workerState } = useWorkerState(translator)
    const provider = computed(() => workerState.isReady.value ? translator.provider : undefined)
    const state = { ...workerState, provider }
    const init = () => initialize(signal => translator.init({ signal }))
    if (autoInit) {
        init()
    }
    return { init, translator, ...state }
}

export const useTranslator = (config: TranslatorConfig = {}) => {
    const { from: defaultFrom, to: defaultTo } = config
    const { init, translator, ...state } = useTranslationSession(config, 'text')
    const owner = new AbortController()
    onScopeDispose(() => owner.abort())
    const translate = (text: Ref<string> | string | undefined, {
        from = defaultFrom,
        to = defaultTo,
        immediate = true,
        debounce = 500,
    }: { from?: Ref<string> | string | LanguageDetectionSource, to?: Ref<string> | string, immediate?: boolean, debounce?: number } = {}) => {
        const scope = getCurrentScope()
        const { run, reset, cancel: abort, ...operation } = useLatest('')
        let timeout: ReturnType<typeof setTimeout> | undefined
        const cancel = () => {
            clearTimeout(timeout)
            abort()
        }
        const execute = (source = unref(text), glossaryOptions?: GlossaryOptions) => {
            clearTimeout(timeout)
            if (!source || owner.signal.aborted || (scope && !scope.active)) {
                return reset()
            }
            return run(async (signal, update) => {
                const result = await translator.translate(source, {
                    ...glossaryOptions,
                    from: unref(from),
                    to: unref(to),
                    signal: AbortSignal.any([owner.signal, signal]),
                    onUpdate: event => update(event.output),
                })
                return result.output
            })
        }
        watch([() => unref(text), () => unref(from), () => unref(to)], () => {
            clearTimeout(timeout)
            // A synchronous watcher triggered by reset may cancel or replace this timer.
            if (unref(text)) {
                timeout = setTimeout(execute, debounce)
            }
            void reset()
        }, { flush: 'sync' })
        onScopeDispose(() => clearTimeout(timeout))
        if (immediate) {
            void execute()
        }
        return { ...state, ...operation, execute, cancel }
    }

    return { init, translate, translator, ...state }
}

export const useOcrTranslator = (options: TranslationOptions & { to: string, global?: boolean }) => {
    const { from, to } = options
    const { translator, ...state } = useTranslationSession({ ...options, autoInit: false }, 'ocr')
    const { run, ...operation } = useLatest<OcrTranslation | undefined>(undefined)
    const scope = getCurrentScope()
    const translate = (source: Pick<OcrResult, 'language' | 'text'>, glossaryOptions?: GlossaryOptions) => run(async (signal) => {
        if (scope && !scope.active) {
            return undefined
        }
        return translateOcr(source, translator, { ...glossaryOptions, from, to, signal })
    })
    return { ...state, ...operation, translate }
}
