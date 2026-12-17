import type { TranslationCapabilities, TranslationOptions, TranslationPair } from '../types'
import { getInferenceCapabilities } from '../models'
import { modelPair, nativePair } from './languages'
import { NativeTranslationProvider } from './NativeTranslationProvider'

export const getTranslationCapabilities = async (options: TranslationOptions & TranslationPair): Promise<TranslationCapabilities> => {
    const forcedModel = !options.provider || options.provider === 'transformers'
    const pair = forcedModel ? { from: options.from, to: options.to } : nativePair(options)
    const native = forcedModel ? 'unchecked' : await NativeTranslationProvider.availability(pair)
    if (native === 'available' || native === 'downloadable' || native === 'downloading') {
        return { ...pair, native, provider: 'native', download: native === 'available' ? 'none' : 'browser' }
    }
    const unsupported: TranslationCapabilities = { ...pair, native, provider: null, download: null }
    if (options.provider === 'native' || native === 'blocked' || native === 'unknown' || !options.model || typeof Worker === 'undefined') {
        return unsupported
    }
    const { model, device } = await getInferenceCapabilities(options.model, options.device)
    if (!device || (model && model.task !== 'translation')) {
        return unsupported
    }
    try {
        modelPair(options, options.model)
    }
    catch (error) {
        if (error instanceof RangeError) {
            return unsupported
        }
        throw error
    }
    // A native alias can lose distinctions that matter to the fallback tokenizer.
    return { from: options.from, to: options.to, native, provider: 'transformers', model: options.model, device, download: 'model-or-cache' }
}
