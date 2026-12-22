import type { TranslationOptions, TranslationPair, TranslatorInputEvent } from '../types'
import { modelInfo, runtimeOptions } from '../models'
import { TranslatorAction } from '../types'
import TranslatorWorker from '../workers/translator?worker'
import { modelPair } from './languages'

export const requireTranslationModel = (model: string | undefined) => {
    const info = model && modelInfo(model)
    if (!model || (info && info.task !== 'translation')) {
        throw new TypeError('Select a translation model explicitly before loading Transformers.js')
    }
    return model
}

export class TransformersTranslationProvider {
    readonly worker = new TranslatorWorker()

    constructor(private readonly options: TranslationOptions) {}

    init() {
        const model = requireTranslationModel(this.options.model)
        // Explicit model sessions validate the effective pair per translation.
        if (this.options.provider === 'auto') {
            modelPair(this.options, model)
        }
        this.worker.postMessage({
            action: TranslatorAction.Init,
            model,
            runtime: runtimeOptions(this.options),
        } satisfies TranslatorInputEvent)
    }

    translate(text: string, pair: TranslationPair, key: string) {
        const { from, to } = modelPair(pair, this.options.model)
        if (this.options.provider === 'auto') {
            // Some distinct tokenizer codes share the same canonical browser tag.
            const bound = modelPair(this.options, this.options.model)
            if (from !== bound.from || to !== bound.to) {
                throw new RangeError('Create a new translator for a different language pair')
            }
        }
        this.worker.postMessage({
            action: TranslatorAction.Translate,
            text,
            config: { src_lang: from, tgt_lang: to },
            key,
        } satisfies TranslatorInputEvent)
    }
}
