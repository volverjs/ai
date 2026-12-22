import type { Translator } from './Translator'
import type { GlossaryOptions, OcrResult, TranslationPair, WorkerProgressEvent } from './types'
import { createGlossary, glossaryWords, isDocumentLiteral, translatorGlossaries } from './glossary'
import { nativePair } from './providers/languages'

export type OcrTranslationOptions = GlossaryOptions & {
    from?: string
    to: string
    signal?: AbortSignal
    onProgress?: (progress: WorkerProgressEvent) => void
    onSegment?: (completed: number, total: number) => void
}

export type OcrTranslation = TranslationPair & { text: string }

type Span = { start: number, end: number }

const translationSpans = (text: string, glossary: GlossaryOptions['glossary']) => {
    if (text.length > 32768) {
        throw new RangeError('Translate at most 32,768 characters at a time')
    }
    const spans: Span[] = []
    let sentenceEnded = false
    for (const { start, end } of glossaryWords(text, glossary, true)) {
        const word = text.slice(start, end)
        if (isDocumentLiteral(word)) {
            continue
        }
        if (word.length > 300) {
            throw new RangeError('Split words longer than 300 characters before translating')
        }
        const previous = spans.at(-1)
        // A tab, line break, column gap or protected token must stay outside the model input.
        if (previous && !sentenceEnded && end - previous.start <= 300 && text.slice(previous.end, start) === ' ') {
            previous.end = end
        }
        else {
            spans.push({ start, end })
        }
        // OPUS can stop decoding after the first sentence even on a short line.
        sentenceEnded = /[.!?…]["'»”’)]*$/u.test(word)
    }
    if (!spans.length) {
        throw new RangeError('No translatable text. Check the recognized words first.')
    }
    if (spans.length > 256) {
        throw new RangeError('Too many text segments. Translate a smaller selection.')
    }
    return spans
}

export const translateOcr = async (
    source: Pick<OcrResult, 'language' | 'text'>,
    translator: Pick<Translator, 'translate'>,
    { from = source.language, to, signal, onProgress, onSegment, glossary, calendarGlossary }: OcrTranslationOptions,
): Promise<OcrTranslation> => {
    signal?.throwIfAborted()
    const pair = nativePair({ from, to })
    const terms = glossary === undefined ? undefined : createGlossary(glossary)
    const { text } = source
    const spans = translationSpans(text, terms ?? translatorGlossaries.get(translator))
    const cache = new Map<string, string>()
    const parts: string[] = []
    let cursor = 0
    for (const [index, { start, end }] of spans.entries()) {
        signal?.throwIfAborted()
        const input = text.slice(start, end)
        let translated = cache.get(input)
        if (translated === undefined) {
            const { output } = await translator.translate(input, { ...pair, signal, onProgress, glossary: terms, calendarGlossary })
            signal?.throwIfAborted()
            translated = output.replace(/\s+/gu, ' ').trim()
            if (!translated) {
                throw new Error('Empty translation. Check the source text and try again.')
            }
            cache.set(input, translated)
        }
        parts.push(text.slice(cursor, start), translated)
        cursor = end
        onSegment?.(index + 1, spans.length)
    }
    signal?.throwIfAborted()
    return { ...pair, text: parts.join('') + text.slice(cursor) }
}
