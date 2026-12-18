import type { LanguageDetectionOptions, LanguageDetectionSource, LanguagePrediction } from '../LanguageDetector'
import { computed, onScopeDispose } from 'vue'
import { LanguageDetector } from '../LanguageDetector'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<LanguageDetector>()

export const useLanguageDetector = (options: LanguageDetectionOptions & { global?: boolean } = {}) => {
    const key = JSON.stringify([options.provider ?? 'native', options.provider === 'auto' && options.allowFallback === true])
    const session = acquire(() => new LanguageDetector(options), options.global, key)
    const { init: initialize, ...state } = useWorkerState(session)
    const provider = computed(() => state.isReady.value ? session.provider : undefined)
    const init = () => initialize(signal => session.init({ signal }))
    const scope = new AbortController()
    onScopeDispose(() => scope.abort())
    const detector: LanguageDetectionSource = {
        detect: (text, { signal } = {}) => session.detect(text, {
            signal: signal ? AbortSignal.any([scope.signal, signal]) : scope.signal,
        }),
    }
    const { run, ...operation } = useLatest<LanguagePrediction[]>([])
    const detect = (text: string) => run(async signal => (await detector.detect(text, { signal })).output)
    return { detector, provider, init, detect, ...state, ...operation }
}
