import type { LanguageDetectionSource } from './LanguageDetector'
import type { GlossaryOptions, TranslationEngine, TranslationOptions, TranslationPair, WorkerOutputEvent, WorkerProgressEvent, WorkerResultEvent, WorkerUpdateEvent } from './types'
import { createGlossary, glossaryParts, translatorGlossaries } from './glossary'
import { getTranslationCapabilities } from './providers/capabilities'
import { modelPair, nativePair } from './providers/languages'
import { nativeBlocked } from './providers/native'
import { NativeTranslationProvider } from './providers/NativeTranslationProvider'
import { requireTranslationModel, TransformersTranslationProvider } from './providers/TransformersTranslationProvider'
import { resolveTranslationPair } from './translationSource'
import { WorkerStatus } from './types'
import { WorkerProxy } from './WorkerProxy'

export type TranslationRequest = GlossaryOptions & {
    from?: string | LanguageDetectionSource
    to?: string
    onProgress?: (progress: WorkerProgressEvent) => void
    onUpdate?: (update: WorkerUpdateEvent) => void
    signal?: AbortSignal
}

export class Translator extends WorkerProxy {
    private readonly options: TranslationOptions
    private native?: NativeTranslationProvider
    private transformers?: TransformersTranslationProvider

    constructor({ glossary, ...options }: TranslationOptions = {}) {
        super()
        this.options = options
        if (glossary !== undefined) {
            translatorGlossaries.set(this, createGlossary(glossary))
        }
        if (!options.provider || options.provider === 'transformers') {
            this.attachTransformers()
        }
    }

    get provider(): TranslationEngine | undefined {
        if (this.transformers) {
            return 'transformers'
        }
        return this.native ? 'native' : undefined
    }

    private attachTransformers() {
        const provider = new TransformersTranslationProvider(this.options)
        this.attachWorker(provider.worker)
        this.transformers = provider
        return provider
    }

    private async selectProvider() {
        const options = this.options
        if (options.provider !== 'native' && options.provider !== 'auto') {
            throw new DOMException('Missing translation provider', 'InvalidStateError')
        }
        const pair = nativePair(options)
        if (options.provider === 'auto') {
            const choice = await getTranslationCapabilities(options)
            if (!this.hasWaiters || this.terminated) {
                throw new DOMException('Provider selection cancelled', 'AbortError')
            }
            if (choice.native === 'blocked') {
                throw new DOMException('Translation is blocked by Permissions Policy', 'NotAllowedError')
            }
            if (!choice.provider) {
                throw new DOMException('No supported translation provider', 'NotSupportedError')
            }
            if (choice.provider === 'transformers') {
                if (options.allowFallback !== true) {
                    throw new DOMException(`Confirm the ${choice.model} model download with allowFallback`, 'NotAllowedError')
                }
                this.attachTransformers().init()
                return
            }
        }
        const native = new NativeTranslationProvider()
        this.native = native
        try {
            await native.init(pair, event => this.publish(event))
            this.publish({ status: WorkerStatus.Ready })
        }
        catch (error) {
            native.terminate()
            this.native = undefined
            throw error
        }
    }

    protected override publish(data: WorkerOutputEvent) {
        // Drop the failed automatic choice before an error handler can retry.
        if (data.status === WorkerStatus.Error && !data.key && this.initializing && this.options.provider === 'auto' && this.transformers) {
            this.detachWorker()
            this.transformers = undefined
        }
        super.publish(data)
    }

    public init(config?: {
        onProgress?: (progress: WorkerProgressEvent) => void
        signal?: AbortSignal
    }) {
        return this.initialize(() => {
            if (this.transformers) {
                this.transformers.init()
                return
            }
            this.selectProvider().catch(error => this.publish({ status: WorkerStatus.Error, error }))
        }, config)
    }

    private async detectSource(detector: LanguageDetectionSource, text: string, to: string, signal?: AbortSignal) {
        const request = this.lifetimeSignal(signal)
        request.throwIfAborted()
        const { output } = await detector.detect(text, { signal: request })
        request.throwIfAborted()
        const { provider, model } = this.options
        return resolveTranslationPair(output, { to, model: provider === 'auto' ? undefined : model }).from
    }

    private validatePair(pair: TranslationPair) {
        if (this.options.provider === 'native' || this.options.provider === 'auto') {
            const requested = nativePair(pair)
            const bound = nativePair(this.options)
            if (requested.from !== bound.from || requested.to !== bound.to) {
                throw new RangeError('Create a new translator for a different language pair')
            }
        }
        else {
            modelPair(pair, requireTranslationModel(this.options.model))
        }
    }

    public async translate(text: string, request: TranslationRequest = {}): Promise<WorkerResultEvent<string>> {
        const config = { ...request }
        const source = config.from ?? this.options.from
        const to = config.to ?? this.options.to
        if (!source || !to) {
            throw new TypeError('Provide source and target languages')
        }
        const signal = this.lifetimeSignal(config.signal)
        signal.throwIfAborted()
        const terms = config.glossary === undefined ? translatorGlossaries.get(this) : createGlossary(config.glossary)
        const calendar = config.calendarGlossary ?? this.options.calendarGlossary ?? true
        const from = typeof source === 'string' ? source : await this.detectSource(source, text, to, config.signal)
        const pair = { from, to }
        this.validatePair(pair)
        const parts = glossaryParts(text, pair, terms, calendar)
        if (!parts) {
            return this.translateText(text, pair, config)
        }
        if ((this.options.provider === 'native' || this.options.provider === 'auto') && nativeBlocked('translator')) {
            throw new DOMException('Translation is blocked by Permissions Policy', 'NotAllowedError')
        }
        const key = crypto.randomUUID()
        const cache = new Map<string, string>()
        let output = ''
        for (const part of parts) {
            const known = part.translate ? cache.get(part.text) : part.text
            if (known !== undefined) {
                output += known
                continue
            }
            const prefix = output
            const result = await this.translateText(part.text, pair, {
                ...config,
                signal,
                onUpdate: event => config.onUpdate?.({ ...event, key, output: prefix + event.output.trim() }),
            })
            signal.throwIfAborted()
            const translated = result.output.trim()
            if (!translated) {
                throw new Error('Empty translation for text next to a glossary term')
            }
            cache.set(part.text, translated)
            output += translated
        }
        signal.throwIfAborted()
        return { status: WorkerStatus.Result, key, output }
    }

    private async translateText(text: string, pair: TranslationPair, config: TranslationRequest) {
        await this.init(config)
        return this.request((key) => {
            if (this.native) {
                this.native.translate(text, config.signal).then(
                    output => this.publish({ status: WorkerStatus.Result, output, key }),
                    error => this.publish({ status: WorkerStatus.Error, error, key }),
                )
            }
            else {
                this.transformers!.translate(text, pair, key)
            }
        }, config)
    }

    public override terminate() {
        if (!this.terminated) {
            super.terminate()
            this.native?.terminate()
        }
    }
}
