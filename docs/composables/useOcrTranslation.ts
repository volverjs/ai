import type { Ref } from 'vue'
import type { OcrLanguage, OcrResult } from '../../src'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { getTranslationCapabilities, models, translateOcr, Translator } from '../../src'
import { useGlossary } from './useGlossary'
import { useReviewedText } from './useReviewedText'

type Source = Pick<OcrResult, 'text' | 'language'>
type Engine = 'opus' | 'native'

export const useOcrTranslation = (
    source: Readonly<Ref<Source | undefined>>,
    reading: Readonly<Ref<boolean>>,
    image: Readonly<Ref<Blob | undefined>>,
) => {
    const glossary = useGlossary()
    const from = ref<OcrLanguage>('it')
    const to = computed(() => from.value === 'it' ? 'en' : 'it')
    const model = computed(() => from.value === 'it' ? 'Xenova/opus-mt-it-en' : 'Xenova/opus-mt-en-it')
    const modelSize = computed(() => (models[model.value].weightsBytes / 1e6).toFixed(1))
    const native = ref<'ready' | 'download' | 'checking' | 'unavailable'>('unavailable')
    const opus = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined'
    const canUseNative = computed(() => native.value === 'ready' || native.value === 'download')
    const active = shallowRef<AbortController>()
    const busy = computed(() => !!active.value)
    const engine = ref<Engine>()
    const progress = ref<Record<string, number>>({})
    const status = ref('')
    const error = ref('')
    const review = useReviewedText(computed(() => !!source.value && !!engine.value && !reading.value && !busy.value))
    let translator: Translator | undefined
    let idle: ReturnType<typeof setTimeout> | undefined
    const warm = ref(false)

    const release = () => {
        clearTimeout(idle)
        const previous = translator
        translator = undefined
        warm.value = false
        previous?.terminate()
    }
    const finish = (reuse: boolean) => {
        if (reuse && translator?.ready && !document.hidden) {
            idle = setTimeout(release, 60000)
            warm.value = true
        }
        else {
            release()
        }
        progress.value = {}
        status.value = ''
        active.value = undefined
    }
    const cancel = () => {
        if (active.value) {
            active.value.abort()
            finish(false)
        }
    }
    const close = () => {
        cancel()
        release()
    }
    const reset = () => {
        cancel()
        review.invalidate()
        review.draft.value = ''
        error.value = ''
        engine.value = undefined
    }
    let dictionary: OcrLanguage | undefined
    watch(image, () => {
        dictionary = undefined
    }, { flush: 'sync' })
    watch(source, (approved) => {
        reset()
        // Reapproving an edit is not a new language hint.
        if (approved && approved.language !== dictionary) {
            dictionary = approved.language
            from.value = approved.language
        }
    }, { immediate: true, flush: 'sync' })
    watch(from, () => {
        reset()
        glossary.reset()
        release()
    }, { flush: 'sync' })
    watch(reading, (value) => {
        if (value) {
            cancel()
        }
    }, { flush: 'sync' })
    const hide = () => {
        if (document.hidden) {
            close()
        }
    }
    let disposed = false
    document.addEventListener('visibilitychange', hide)
    onScopeDispose(() => {
        disposed = true
        document.removeEventListener('visibilitychange', hide)
        close()
    })

    const direction = computed(() => source.value ? from.value : undefined)
    watch(direction, async (language, _, onCleanup) => {
        if (!language) {
            native.value = 'unavailable'
            return
        }
        let current = true
        onCleanup(() => current = false)
        native.value = 'checking'
        try {
            const support = await getTranslationCapabilities({ from: language, to: to.value, provider: 'native' })
            if (current) {
                if (support.provider === 'native') {
                    native.value = support.download === 'browser' ? 'download' : 'ready'
                }
                else {
                    native.value = 'unavailable'
                }
            }
        }
        catch {
            if (current) {
                native.value = 'unavailable'
            }
        }
    }, { immediate: true, flush: 'sync' })

    const translate = async (choice: Engine) => {
        const approved = source.value
        if (disposed || !approved || reading.value || busy.value || glossary.error.value || !(choice === 'opus' ? opus : canUseNative.value)) {
            return
        }
        const previousDraft = review.draft.value
        const controller = new AbortController()
        const { signal } = controller
        const pair = { from: from.value, to: to.value }
        let reuse = false
        clearTimeout(idle)
        if (choice !== 'opus' || !translator?.ready) {
            release()
        }
        warm.value = false
        active.value = controller
        error.value = ''
        status.value = translator ? 'Translating…' : 'Preparing translation…'
        try {
            translator ??= new Translator(choice === 'native'
                ? { ...pair, provider: 'native' }
                : { ...pair, provider: 'transformers', model: model.value })
            const result = await translateOcr(approved, translator, {
                ...pair,
                ...glossary.options.value,
                signal,
                onProgress: (event) => {
                    if (!signal.aborted) {
                        progress.value[event.file] = event.progress
                    }
                },
                onSegment: (completed, total) => {
                    status.value = `Translated ${completed} of ${total} segments.`
                },
            })
            signal.throwIfAborted()
            if (review.draft.value !== previousDraft) {
                return
            }
            review.invalidate()
            review.draft.value = result.text
            engine.value = choice
            reuse = choice === 'opus'
        }
        catch (cause) {
            if (!signal.aborted) {
                error.value = cause instanceof Error ? cause.message : 'Translation failed.'
            }
        }
        finally {
            if (active.value === controller) {
                finish(reuse)
            }
        }
    }
    return { ...review, from, to, engine, native, canUseNative, opus, warm, modelSize, busy, progress, status, error, translate, cancel, close, glossary }
}
