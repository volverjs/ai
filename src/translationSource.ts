import type { LanguagePrediction } from './LanguageDetector'
import type { TranslationPair } from './types'
import { modelInfo } from './models'
import { defaultModel, modelPair, nativePair } from './providers/languages'

export const resolveSourceLanguage = (predictions: readonly LanguagePrediction[]) => {
    const best = predictions[0]
    const invalid = predictions.some(({ confidence }) => !Number.isFinite(confidence) || confidence < 0 || confidence > 1)
    if (!best || invalid || best.confidence < 0.7
        || predictions.slice(1).some(other => best.confidence - other.confidence < 0.05 - Number.EPSILON)) {
        throw new RangeError('Uncertain language. Choose the source language manually.')
    }
    const locale = new Intl.Locale(best.detectedLanguage)
    if (!locale.language || ['und', 'mul', 'zxx', 'mis'].includes(locale.language)) {
        throw new RangeError('Choose a specific source language')
    }
    return locale.baseName
}

export const resolveTranslationPair = (
    predictions: readonly LanguagePrediction[],
    { to, model }: { to: string, model?: string },
): TranslationPair => {
    const info = model && modelInfo(model)
    if (info && info.task !== 'translation') {
        throw new RangeError('Choose a translation model')
    }
    const pair = { from: resolveSourceLanguage(predictions), to }
    // Distinct NLLB tokens such as aka_Latn and twi_Latn can share a native language tag.
    if (model === defaultModel) {
        return modelPair(pair, model)
    }
    const native = nativePair(pair)
    return model ? modelPair(pair, model) : native
}
