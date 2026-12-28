import type { DocumentBlock, DocumentPage } from './stream.js'

export type PassageOptions = { maxLength?: number }
export type PassageRequest = PassageOptions & {
    /** Use a stable, opaque ID for one revision of a document. */
    documentId: string
    signal?: AbortSignal
    /** A returned promise delays the next page. Rejection stops collection. */
    onProgress?: (page: number, pageCount: number) => void | Promise<void>
}
export type DocumentPassage = {
    id: string
    documentId: string
    page: number
    source: 'native' | 'ocr'
    /** Half-open UTF-16 offsets into the original page text. */
    start: number
    end: number
    text: string
    width: number
    height: number
    regions: Pick<DocumentBlock, 'x' | 'y' | 'width' | 'height'>[]
    coverage: 'full' | 'partial' | 'none'
}

type Word = { text: string, start: number, block?: DocumentBlock }

export const checkDocumentId = (documentId: string) => {
    if (typeof documentId !== 'string' || !documentId.trim() || documentId.length > 256) {
        throw new TypeError('Supply a nonblank document ID of at most 256 characters')
    }
}

export const passageLength = (documentId: string, maxLength = 384) => {
    checkDocumentId(documentId)
    if (!Number.isInteger(maxLength) || maxLength < 16 || maxLength > 480) {
        throw new RangeError('Passage length must be an integer from 16 to 480')
    }
    return maxLength
}

// Native runs can lack geometry. A repeated word is safe only if every ordered alignment agrees.
const align = (words: Word[], blocks: DocumentBlock[]) => {
    const first: number[] = []
    let next = 0
    for (const block of blocks) {
        while (next < words.length && words[next].text !== block.text) {
            next++
        }
        if (next === words.length) {
            return
        }
        first.push(next++)
    }
    let last = words.length - 1
    for (let i = blocks.length - 1; i >= 0; i--) {
        while (last > first[i] && words[last].text !== blocks[i].text) {
            last--
        }
        if (last === first[i]) {
            words[last].block = blocks[i]
        }
        last--
    }
}

// JavaScript whitespace excludes U+0085. Substitute one code unit only when locating words.
export const passageWords = (text: string): Word[] => Array.from(text.replaceAll('\u0085', ' ').matchAll(/\S+/gu), match => ({ text: match[0], start: match.index }))

export const pageWords = (page: DocumentPage) => {
    const words = passageWords(page.text)
    // OCR text and boxes come from separate outputs: a missing token may be a word fragment.
    if (page.source === 'native' || words.length === page.blocks.length) {
        align(words, page.blocks)
    }
    return words
}

function* boundedWords(page: DocumentPage, limit: number): Generator<Word> {
    for (const word of pageWords(page)) {
        if (word.text.length <= limit) {
            yield word
            continue
        }
        // A box covering the entire run would highlight text outside the cited range.
        const clusters = new Intl.Segmenter('und', { granularity: 'grapheme' }).segment(word.text)
        for (let i = 0; i < word.text.length;) {
            const end = clusters.containing(i + limit)?.index ?? word.text.length
            if (end === i) {
                throw new RangeError('A single grapheme exceeds the passage length')
            }
            yield { start: word.start + i, text: word.text.slice(i, end) }
            i = end
        }
    }
}

const hasBlankLine = (gap: string) => gap.length > 1 && /\n\s*\n/u.test(gap.replace(/\r\n?|[\u0085\u2028\u2029]/gu, '\n'))

/** Split one original reading, never a corrected draft. No preview buffers are retained. */
export const splitDocumentPage = (documentId: string, page: DocumentPage, { maxLength }: PassageOptions = {}): DocumentPassage[] => {
    const limit = passageLength(documentId, maxLength)
    const { number, width, height, source, text } = page
    if (!Number.isSafeInteger(number) || number < 1 || number > page.pageCount) {
        throw new RangeError('Expected a one-based document page')
    }
    if (source === 'none') {
        return []
    }
    const passages: DocumentPassage[] = []
    let start = 0
    let end = 0
    let count = 0
    let regions: DocumentPassage['regions'] = []
    const flush = () => {
        const incompleteCoverage = regions.length ? 'partial' : 'none'
        passages.push({
            id: JSON.stringify(['passage-v1', limit, documentId, number, source, start, end]),
            documentId,
            page: number,
            source,
            start,
            end,
            text: text.slice(start, end),
            width,
            height,
            regions,
            coverage: regions.length === count ? 'full' : incompleteCoverage,
        })
        count = 0
        regions = []
    }
    for (const word of boundedWords(page, limit)) {
        const stop = word.start + word.text.length
        if (count && (stop - start > limit || hasBlankLine(text.slice(end, word.start)))) {
            flush()
        }
        if (!count) {
            start = word.start
        }
        count++
        end = stop
        if (word.block) {
            const { x, y, width, height } = word.block
            regions.push({ x, y, width, height })
        }
    }
    if (count) {
        flush()
    }
    return passages
}
