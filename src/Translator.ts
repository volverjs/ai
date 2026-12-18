import type { LanguageDetectionSource } from './LanguageDetector'
import type { TranslationEngine, TranslationOptions, WorkerOutputEvent, WorkerProgressEvent, WorkerUpdateEvent } from './types'
import { getTranslationCapabilities } from './providers/capabilities'
import { modelPair, nativePair } from './providers/languages'
import { NativeTranslationProvider } from './providers/NativeTranslationProvider'
import { TransformersTranslationProvider } from './providers/TransformersTranslationProvider'
import { resolveTranslationPair } from './translationSource'
import { WorkerStatus } from './types'
import { WorkerProxy } from './WorkerProxy'

export class Translator extends WorkerProxy {
    private readonly options: TranslationOptions
    private native?: NativeTranslationProvider
    private transformers?: TransformersTranslationProvider

    constructor(options: TranslationOptions = {}) {
        super()
        this.options = { ...options }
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

    public async translate(text: string, config: {
        from?: string | LanguageDetectionSource
        to?: string
        onProgress?: (progress: WorkerProgressEvent) => void
        onUpdate?: (update: WorkerUpdateEvent) => void
        signal?: AbortSignal
    } = {}) {
        const source = config.from ?? this.options.from
        const to = config.to ?? this.options.to
        if (!source || !to) {
            throw new TypeError('Provide source and target languages')
        }
        const from = typeof source === 'string' ? source : await this.detectSource(source, text, to, config.signal)
        const pair = { from, to }
        if (this.options.provider === 'native' || this.options.provider === 'auto') {
            const requested = nativePair(pair)
            const bound = nativePair(this.options)
            if (requested.from !== bound.from || requested.to !== bound.to) {
                throw new RangeError('Create a new translator for a different language pair')
            }
        }
        else {
            modelPair(pair, this.options.model)
        }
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
