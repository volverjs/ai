import type { TranslationPart } from '../glossary.js'
import type { GlossaryOptions, LanguagePrediction, TranslationGlossary, TranslationPair } from '../types/translation.js'
import type { NodeTranslationModel } from './assets.js'
import type { Ready, Result } from './protocol.js'
import type { RuntimeOptions } from './runtime.js'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { appendProse, createGlossary, glossaryParts } from '../glossary.js'
import { detectionSample, modelPair } from '../providers/languages.js'
import { resolveSourceLanguage } from '../translationSource.js'
import { isNodeTranslationModel } from './assets.js'
import { ModelRuntime } from './runtime.js'

export type LanguageDetectionOptions = { provider?: 'local' }
export type LanguageDetectionResult = Result<LanguagePrediction[]>
export type TranslationOptions = RuntimeOptions & GlossaryOptions & Partial<TranslationPair> & {
    model: NodeTranslationModel
    provider?: 'transformers'
}
export type TranslationRequest = GlossaryOptions & {
    from?: string | LanguageDetector
    to?: string
    signal?: AbortSignal
}
export type TranslationResult = Result<string>
export const MAX_TRANSLATION_BYTES = 4096

export class LanguageDetector {
    readonly #lifetime = new AbortController()
    #detect?: typeof import('../providers/localDetection.js').detectLocally

    constructor({ provider = 'local' }: LanguageDetectionOptions = {}) {
        if (provider !== 'local') {
            throw new RangeError('Node language detection requires the local provider')
        }
    }

    get ready() { return !!this.#detect }
    get terminated() { return this.#lifetime.signal.aborted }
    get provider() { return this.ready ? 'local' as const : undefined }

    async init({ signal }: { signal?: AbortSignal } = {}): Promise<Ready> {
        signal?.throwIfAborted()
        this.#lifetime.signal.throwIfAborted()
        if (!this.#detect) {
            const { detectLocally } = await import('../providers/localDetection.js')
            signal?.throwIfAborted()
            this.#lifetime.signal.throwIfAborted()
            this.#detect = detectLocally
        }
        return { status: 'ready' }
    }

    async detect(text: string, { signal }: { signal?: AbortSignal } = {}): Promise<LanguageDetectionResult> {
        signal?.throwIfAborted()
        this.#lifetime.signal.throwIfAborted()
        const sample = typeof text === 'string' && detectionSample(text)
        if (!sample) {
            throw new TypeError('Provide non-empty text for language detection')
        }
        await this.init({ signal })
        signal?.throwIfAborted()
        this.#lifetime.signal.throwIfAborted()
        try {
            return { status: 'result', key: randomUUID(), output: this.#detect!(sample) }
        }
        catch {
            throw new Error('Language detection failed')
        }
    }

    terminate() {
        this.#lifetime.abort(new DOMException('Language detector terminated', 'InvalidStateError'))
        this.#detect = undefined
        return Promise.resolve()
    }
}

const checkCalendar = (enabled: boolean) => {
    if (typeof enabled !== 'boolean') {
        throw new TypeError('calendarGlossary must be a boolean')
    }
    return enabled
}

export class Translator extends ModelRuntime {
    readonly #model: NodeTranslationModel
    readonly #pair: TranslationPair
    readonly #glossary?: TranslationGlossary
    readonly #calendar: boolean
    readonly #sentences: Intl.Segmenter
    #detecting = 0

    constructor({ model, provider = 'transformers', from, to, glossary, calendarGlossary = true, ...runtime }: TranslationOptions) {
        if (!isNodeTranslationModel(model) || provider !== 'transformers') {
            throw new RangeError('Choose an explicit English-Italian or Italian-English OPUS model for Node')
        }
        super(model, runtime)
        this.#model = model
        const [source, target] = model.split('-').slice(-2)
        this.#pair = modelPair({ from: from ?? source, to: to ?? target }, model)
        this.#sentences = new Intl.Segmenter(this.#pair.from, { granularity: 'sentence' })
        this.#calendar = checkCalendar(calendarGlossary)
        this.#glossary = glossary === undefined ? undefined : createGlossary(glossary)
    }

    get provider() { return 'transformers' as const }

    #parts(text: string, terms: TranslationGlossary | undefined, calendar: boolean) {
        const parts = glossaryParts(text, this.#pair, terms, calendar) ?? [{ text, translate: true }]
        const result: TranslationPart[] = []
        // OPUS can skip an entire sentence in a multi-sentence input. Match terms before splitting prose.
        for (const part of parts) {
            if (!part.translate) {
                result.push(part)
                continue
            }
            for (const { segment } of this.#sentences.segment(part.text)) {
                appendProse(result, segment)
            }
        }
        return result
    }

    async translate(text: string, { from = this.#pair.from, to = this.#pair.to, signal, glossary, calendarGlossary = this.#calendar }: TranslationRequest = {}): Promise<TranslationResult> {
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        if (typeof text !== 'string') {
            throw new TypeError('Provide a string for translation')
        }
        const bytes = text.length > MAX_TRANSLATION_BYTES ? text.length : Buffer.byteLength(text)
        if (bytes > MAX_TRANSLATION_BYTES) {
            throw new RangeError(`Translation input must fit in ${MAX_TRANSLATION_BYTES} UTF-8 bytes`)
        }
        if (!text.trim()) {
            throw new TypeError('Provide non-empty text for translation')
        }
        this.checkCapacity(bytes, this.#detecting)
        const terms = glossary === undefined ? this.#glossary : createGlossary(glossary)
        const calendar = checkCalendar(calendarGlossary)
        if (from instanceof LanguageDetector) {
            const request = signal ? AbortSignal.any([signal, this.lifetime]) : this.lifetime
            this.#detecting++
            try {
                const result = await from.detect(text, { signal: request })
                request.throwIfAborted()
                from = resolveSourceLanguage(result.output)
            }
            finally {
                this.#detecting--
            }
        }
        modelPair({ from, to }, this.#model)
        const parts = this.#parts(text, terms, calendar)
        // Keep literals and dictionaries in the caller. All distinct spans share one queue slot and deadline.
        const texts = [...new Set(parts.filter(part => part.translate).map(part => part.text))]
        if (texts.length > 16) {
            throw new RangeError('Translate at most 16 distinct passages per request')
        }
        const { key, output } = texts.length
            ? await this.submit(bytes, signal, key => ({ action: 'translate', key, texts }))
            : { key: randomUUID(), output: [] }
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        if (!Array.isArray(output) || output.length !== texts.length || texts.some((_, i) => typeof output[i] !== 'string' || !output[i].trim())) {
            throw new TypeError('Expected one non-empty translation per passage')
        }
        const translations = new Map(texts.map((value, i) => [value, output[i]]))
        const translated = parts.map(part => part.translate ? translations.get(part.text) : part.text).join('')
        return { status: 'result', key, output: translated }
    }
}
