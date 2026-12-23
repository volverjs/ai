import type { TranslationGlossary, TranslationPair } from './types/translation.js'

const weekdays = [
    ['Lunedì', 'Monday'],
    ['Martedì', 'Tuesday'],
    ['Mercoledì', 'Wednesday'],
    ['Giovedì', 'Thursday'],
    ['Venerdì', 'Friday'],
    ['Sabato', 'Saturday'],
    ['Domenica', 'Sunday'],
]
const months = [
    ['Gennaio', 'January'],
    ['Febbraio', 'February'],
    ['Marzo', 'March'],
    ['Aprile', 'April'],
    ['Maggio', 'May'],
    ['Giugno', 'June'],
    ['Luglio', 'July'],
    ['Agosto', 'August'],
    ['Settembre', 'September'],
    ['Ottobre', 'October'],
    ['Novembre', 'November'],
    ['Dicembre', 'December'],
]
const fold = (text: string) => text.normalize('NFC').toLowerCase()
const calendar = (entries: string[][]) => new Map(entries.flatMap(([it, en]) => [
    [`it:${fold(it)}`, en],
    [`en:${fold(en)}`, it],
]))
const days = calendar(weekdays)
const names = calendar(months)
const language = (code: string) => {
    if (code === 'ita_Latn' || code === 'eng_Latn') {
        return code.slice(0, 2)
    }
    return code.split('-')[0].toLowerCase()
}

const calendarLabel = (text: string, pair: TranslationPair) => {
    const from = language(pair.from)
    const to = language(pair.to)
    if (!((from === 'it' && to === 'en') || (from === 'en' && to === 'it'))) {
        return
    }
    const match = /^(\s*)([\p{L}\p{M}]+)[.,:]?(?:[ \t]+([0-9:.]+))?\s*$/u.exec(text)
    if (!match) {
        return
    }
    const [, prefix, label, number] = match
    const key = `${from}:${fold(label)}`
    const day = days.get(key)
    const replacement = day ?? names.get(key)
    if (!replacement) {
        return
    }
    if (number && !(day ? /^(?:[01]?\d|2[0-3])[:.][0-5]\d$/ : /^\d{4}$/).test(number)) {
        return
    }
    // These can be a verb, a personal name or an adjective outside a dated heading.
    if (!number && ['en:may', 'en:march', 'en:august'].includes(key)) {
        return
    }
    const value = label === label.toUpperCase() ? replacement.toUpperCase() : replacement
    return prefix + value + text.slice(prefix.length + label.length)
}

type Dictionary = { terms: Map<string, string>, prefixes: Set<string>, longest: number }
const compiled = new WeakMap<TranslationGlossary, Dictionary>()
// OCR needs the same immutable defaults before it splits a document into translation requests.
export const translatorGlossaries = new WeakMap<object, TranslationGlossary>()

export const createGlossary = (entries: TranslationGlossary): TranslationGlossary => {
    if (!entries || typeof entries !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(entries))) {
        throw new TypeError('Provide a dictionary of source terms and translations')
    }
    if (compiled.has(entries)) {
        return entries
    }
    const terms = new Map<string, string>()
    const prefixes = new Set<string>()
    const pairs = Object.entries(entries)
    if (pairs.length > 256) {
        throw new RangeError('A glossary can contain at most 256 terms')
    }
    for (const [source, target] of pairs) {
        if (typeof target !== 'string' || !source.trim() || !target.trim() || source !== source.trim() || target !== target.trim()
            || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(source + target)) {
            throw new TypeError('Use non-empty, trimmed, single-line glossary entries')
        }
        if (source.length > 120 || target.length > 300) {
            throw new RangeError('Use at most 120 characters per term and 300 per translation')
        }
        const key = fold(source)
        if (terms.has(key)) {
            throw new RangeError('Duplicate glossary term')
        }
        terms.set(key, target)
        for (const { index } of key.matchAll(/ /g)) {
            prefixes.add(key.slice(0, index))
        }
    }
    const snapshot = Object.freeze(Object.fromEntries(pairs))
    compiled.set(snapshot, { terms, prefixes, longest: Math.max(0, ...Array.from(terms.keys(), key => key.length)) })
    return snapshot
}

type Match = { start: number, end: number, value: string }

const isAddress = (word: string) => /@|:\/\/|^www\./iu.test(word)
const isIdentifier = (word: string) => /[\p{N}_]/u.test(word) || /^(?:SKU|ISBN|EAN|EUR|USD|GBP)\b/u.test(word)
export const isDocumentLiteral = (word: string) => isAddress(word) || isIdentifier(word) || !/\p{L}/u.test(word)

const matchEnding = (key: string, { terms, longest }: Dictionary) => {
    // Try the literal spelling first: the period in "Art." may belong to the term.
    for (let end = key.length; end > 0; end--) {
        if (end <= longest) {
            const value = terms.get(key.slice(0, end))
            if (value !== undefined) {
                return { value, trailing: key.length - end }
            }
        }
        if (!'"”»)]}.,:;!?…'.includes(key[end - 1])) {
            break
        }
    }
    return undefined
}

const matchFrom = (text: string, tokens: RegExpExecArray[], i: number, start: number, dictionary: Dictionary, ocr: boolean) => {
    let best: Match | undefined
    for (let j = i; j < tokens.length; j++) {
        const { 0: word, index } = tokens[j]
        if (isAddress(word) || (ocr && isIdentifier(word))) {
            break
        }
        const end = index + word.length
        const key = fold(text.slice(start, end))
        const hit = matchEnding(key, dictionary)
        if (hit) {
            best = { start, end: end - hit.trailing, value: hit.value }
        }
        // Phrase prefixes include punctuation, even when a shorter term matched without it.
        if (!dictionary.prefixes.has(key) || text.slice(end, tokens[j + 1]?.index) !== ' ') {
            break
        }
    }
    return best
}

const matchToken = (text: string, tokens: RegExpExecArray[], i: number, dictionary: Dictionary, ocr: boolean) => {
    const { 0: word, index: start } = tokens[i]
    const literal = matchFrom(text, tokens, i, start, dictionary, ocr)
    let offset = 0
    while (offset < word.length && '"“«([{'.includes(word[offset])) {
        offset++
    }
    if (!offset || offset === word.length) {
        return literal
    }
    const unwrapped = matchFrom(text, tokens, i, start + offset, dictionary, ocr)
    return unwrapped && (!literal || unwrapped.end > literal.end) ? unwrapped : literal
}

export function* glossaryWords(text: string, glossary: TranslationGlossary | undefined, ocr: boolean) {
    const dictionary = glossary && compiled.get(glossary)
    const tokens = Array.from(text.matchAll(/\S+/gu))
    for (let i = 0; i < tokens.length; i++) {
        const { index: start } = tokens[i]
        const match = dictionary ? matchToken(text, tokens, i, dictionary, ocr) : undefined
        while (tokens[i + 1]?.index < (match?.end ?? 0)) {
            i++
        }
        const end = tokens[i].index + tokens[i][0].length
        yield { start, end, match }
    }
}

const customMatches = (text: string, glossary: TranslationGlossary) => {
    const trimmed = text.trim()
    const exact = compiled.get(glossary)?.terms.get(fold(trimmed))
    if (exact !== undefined) {
        const start = text.indexOf(trimmed)
        return [{ start, end: start + trimmed.length, value: exact }]
    }
    const matches: Match[] = []
    for (const { match } of glossaryWords(text, glossary, false)) {
        if (match) {
            matches.push(match)
        }
    }
    return matches
}

export type TranslationPart = { text: string, translate: boolean }
export const appendProse = (parts: TranslationPart[], text: string) => {
    const prose = text.trim()
    if (!prose || prose.split(/\s+/u).every(isDocumentLiteral)) {
        parts.push({ text, translate: false })
        return
    }
    const start = text.indexOf(prose)
    parts.push({ text: text.slice(0, start), translate: false }, { text: prose, translate: true }, { text: text.slice(start + prose.length), translate: false })
}

export const glossaryParts = (text: string, pair: TranslationPair, glossary: TranslationGlossary | undefined, useCalendar: boolean): TranslationPart[] | undefined => {
    if (!glossary && !useCalendar) {
        return
    }
    const parts: TranslationPart[] = []
    let usedCalendar = false
    let cursor = 0
    for (const { 0: line, index } of text.matchAll(/[^\r\n\p{Zl}\p{Zp}]+/gu)) {
        const matches = glossary ? customMatches(line, glossary) : []
        const label = useCalendar && !matches.length && calendarLabel(line, pair)
        if (label) {
            usedCalendar = true
            matches.push({ start: 0, end: line.length, value: label })
        }
        for (const match of matches) {
            appendProse(parts, text.slice(cursor, index + match.start))
            parts.push({ text: match.value, translate: false })
            cursor = index + match.end
        }
    }
    if (!parts.length) {
        return
    }
    appendProse(parts, text.slice(cursor))
    if (parts.filter(part => part.translate).length > 256) {
        // Calendar labels are optional, but application terms must never be dropped silently.
        if (usedCalendar) {
            return glossaryParts(text, pair, glossary, false)
        }
        throw new RangeError('Glossary terms split the input into too many translations. Use a smaller selection.')
    }
    return parts
}
