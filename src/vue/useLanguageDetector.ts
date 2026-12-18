import type { LanguageDetectionOptions, LanguagePrediction } from '../LanguageDetector'
import { computed } from 'vue'
import { LanguageDetector } from '../LanguageDetector'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<LanguageDetector>()

export const useLanguageDetector = (options: LanguageDetectionOptions & { global?: boolean } = {}) => {
    const key = JSON.stringify([options.provider ?? 'native', options.provider === 'auto' && options.allowFallback === true])
    const detector = acquire(() => new LanguageDetector(options), options.global, key)
    const { init: initialize, ...state } = useWorkerState(detector)
    const provider = computed(() => state.isReady.value ? detector.provider : undefined)
    const init = () => initialize(signal => detector.init({ signal }))
    const { run, ...operation } = useLatest<LanguagePrediction[]>([])
    const detect = (text: string) => run(async signal => (await detector.detect(text, { signal })).output)
    return { detector, provider, init, detect, ...state, ...operation }
}
