import type { RuntimeOptions } from '../models.js'

export type LanguagePrediction = { detectedLanguage: string, confidence: number }
export type TranslationPair = { from: string, to: string }
export type TranslationEngine = 'native' | 'transformers'
export type TranslationGlossary = Readonly<Record<string, string>>
export type GlossaryOptions = {
    glossary?: TranslationGlossary
    calendarGlossary?: boolean
}
export type TranslationOptions = RuntimeOptions & GlossaryOptions & (
    | { provider?: 'transformers', model?: string, from?: string, to?: string }
    | (TranslationPair & { provider: 'native', model?: never })
    | (TranslationPair & { provider: 'auto', model?: string, allowFallback?: boolean })
)

export type TranslationAvailability = 'available' | 'downloadable' | 'downloading' | 'unavailable'
export type TranslationCapabilities = TranslationPair & {
    provider: TranslationEngine | null
    native: TranslationAvailability | 'missing' | 'blocked' | 'unknown' | 'unchecked'
    model?: string
    device?: 'wasm' | 'webgpu'
    download: 'none' | 'browser' | 'model-or-cache' | null
}
