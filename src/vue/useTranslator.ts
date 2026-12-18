import type { Ref } from 'vue'
import type { LanguageDetectionSource } from '../LanguageDetector'
import type { TranslationOptions } from '../types'
import { computed, onScopeDispose, unref, watch } from 'vue'
import { runtimeOptions } from '../models'
import { Translator } from '../Translator'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<Translator>()

export const useTranslator = (config: TranslationOptions & { global?: boolean, autoInit?: boolean } = {}) => {
    const { global, autoInit, ...options } = config
    const key = JSON.stringify([
        options.provider ?? 'transformers',
        options.model,
        options.from,
        options.to,
        options.provider === 'auto' && options.allowFallback === true,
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

    const translate = (text: Ref<string> | string | undefined, {
        from = options.from,
        to = options.to,
        immediate = true,
        debounce = 500,
    }: { from?: Ref<string> | string | LanguageDetectionSource, to?: Ref<string> | string, immediate?: boolean, debounce?: number } = {}) => {
        const { run, reset, cancel: abort, ...operation } = useLatest('')
        let timeout: ReturnType<typeof setTimeout> | undefined
        const cancel = () => {
            clearTimeout(timeout)
            abort()
        }
        const execute = (source = unref(text)) => {
            clearTimeout(timeout)
            if (!source) {
                return reset()
            }
            return run(async (signal, update) => {
                const result = await translator.translate(source, {
                    from: unref(from),
                    to: unref(to),
                    signal,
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
