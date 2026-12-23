import { MAX_AUDIO_SECONDS, TRANSCRIPTION_SAMPLE_RATE } from './types/transcription.js'

// The pinned multilingual Whisper generation config uses historical jw and tl tokens.
export const transcriptionLanguages: readonly string[] = Object.freeze(`af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu haw ha he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh`.split(' '))

const whisperAliases = new Map([['jv', 'jw'], ['fil', 'tl'], ['nb', 'no']])

export const transcriptionLanguage = (tag: string) => {
    if (!tag) {
        return undefined
    }
    const { language } = new Intl.Locale(tag)
    const code = whisperAliases.get(language) ?? language
    return transcriptionLanguages.includes(code) ? code : undefined
}

export const checkLength = (length: number, rate = TRANSCRIPTION_SAMPLE_RATE) => {
    if (!length || length > MAX_AUDIO_SECONDS * rate) {
        throw new RangeError(`Provide non-empty audio up to ${MAX_AUDIO_SECONDS} seconds`)
    }
}

export const checkSamples = (samples: Float32Array, normalized = false) => {
    let audible = false
    for (let i = 0; i < samples.length; i++) {
        const sample = samples[i]
        if (!Number.isFinite(sample)) {
            throw new TypeError(`Audio sample at index ${i} must be finite`)
        }
        if (normalized && Math.abs(sample) > 1) {
            throw new RangeError(`Audio sample at index ${i} must be normalized between -1 and 1`)
        }
        if (sample !== 0) {
            audible = true
        }
    }
    if (!audible) {
        throw new RangeError('The audio contains only silence')
    }
}
