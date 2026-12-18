import { createParser } from '@intlify/message-compiler'

const parser = createParser({
    onError(error) {
        throw new SyntaxError(`Invalid Vue I18n message at character ${(error.location?.start.offset ?? 0) + 1}.`)
    },
})

// NodeTypes is a const enum, not a runtime export in the browser bundle.
const textNode = 3
const literalNode = 9
const markup = /<\/?[a-z][^<>]*>/gi
const printfSize = String.raw`(?:\d+|\*)`
const printf = new RegExp(String.raw`%(?:\d+\$)?[-+#]*${printfSize}?(?:\.${printfSize})?[sdifuoxXeEgGc]|%%|%(?=\{)`, 'g')

const email = /(?<![\p{L}\p{N}._%+'\u{FFFC}-])[\p{L}\p{N}._%+'\u{FFFC}-]+@+[\p{L}\p{N}\u{FFFC}-]+(?:\.[\p{L}\p{N}\u{FFFC}-]+)*/gu
const url = /\b(?:(?:https?|ftp):\/\/|www\.|mailto:|tel:)[^\s<>"`]+/gi
const domainPath = /(?<![\w.-])(?:[\w-]+\.)+[a-z]{2,}[/?#][^\s<>"`]*/gi
const identifier = /(?:--)?[\p{L}\p{N}_]+(?:[./-][\p{L}\p{N}_]+)*/gu

const isIdentifier = (value: string) => {
    if (value.startsWith('--') || value.includes('_') || /\p{Ll}\p{Lu}/u.test(value)) {
        return true
    }
    if (!/^\p{L}/u.test(value)) {
        return false
    }
    return /\p{N}/u.test(value) || (value.includes('.') && !/^(?:\p{L}\.)+\p{L}$/u.test(value))
}

// Ignore encoded bytes such as %20 in URLs, not printf arguments such as %s or %12$s.
const maskBytes = (address: string) => address.replace(/%%|%\d+\$|%[\da-f]{2}/gi, token =>
    token === '%%' || token.endsWith('$') ? token : ' ')

const formats = (message: string) => {
    const text = message.replace(url, maskBytes).replace(domainPath, maskBytes)
    return Array.from(text.matchAll(printf), match => match[0])
}

const closingQuote = new Map([['"', '"'], ['\'', '\''], ['«', '»'], ['“', '”'], ['‘', '’'], ['「', '」'], ['『', '』']])

const addressLength = (value: string, mask: string, index: number) => {
    const close = closingQuote.get(mask[index - 1])
    if (close) {
        const end = mask.slice(index, index + value.length + 1).lastIndexOf(close)
        if (end > 0) {
            return end
        }
    }
    // An ASCII host can be followed by unspaced prose. Never split inside the URL path.
    const host = /^(?:(?:https?|ftp):\/\/)?[^/?#]*?\.[a-z]{2,}(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/iu.exec(value)
    if (host && host[0].length > value.lastIndexOf('@') && !/[./?#:]/.test(value.slice(host[0].length))) {
        return host[0].length
    }
    let end = value.length
    while (end && '.,;:!?\'»’”。，！？、」』》'.includes(value[end - 1])) {
        end--
    }
    for (const [open, close] of ['()', '[]']) {
        if (value[end - 1] === close && !value.includes(open)) {
            end--
        }
    }
    return end
}

const protectValues = (branch: string, mask: string) => {
    const values: string[] = []
    // Newlines separate translation spans. Preserve UTF-16 offsets into the original message.
    const protect = (value: string, index: number) => {
        values.push(branch.slice(index, index + value.length))
        return '\n'.repeat(value.length)
    }
    const protectAddress = (value: string, index: number) => {
        const first = value.startsWith('\'') && mask[index + value.length] === '\'' ? 1 : 0
        const end = addressLength(value, mask, index)
        return value.slice(0, first) + protect(value.slice(first, end), index + first) + value.slice(end)
    }
    const remaining = mask
        .replace(/`[^`\r\n]+`/g, protect)
        .replace(url, protectAddress)
        .replace(email, protectAddress)
        .replace(domainPath, protectAddress)
        .replace(identifier, (value, index) => isIdentifier(value) ? protect(value, index) : value)
    return { remaining, values }
}

const analyze = (message: string) => {
    if (message.length > 4096) {
        throw new RangeError('Messages are limited to 4,096 characters.')
    }
    const { body } = parser.parse(message)
    const cases = 'cases' in body ? body.cases : [body]
    const spans: { start: number, end: number }[] = []
    const tokens = cases.map(({ items }) => {
        const start = items[0]?.start ?? 0
        const branch = message.slice(start, items.at(-1)?.end)
        const protectedItems: string[] = []
        // Vue splits help{'@'}example.org into three nodes. Scan the entire branch, not each text node.
        const mask = items.map((item) => {
            const raw = message.slice(item.start, item.end)
            if (item.type === textNode) {
                return raw.replace(/\\[{}@|\\]/g, (escape) => {
                    protectedItems.push(escape)
                    return escape[1] === '@' ? '@@' : '\u{FFFC}\u{FFFC}'
                })
            }
            protectedItems.push(raw)
            const marker = item.type === literalNode && item.value === '@' ? '@' : '\u{FFFC}'
            return marker.repeat(raw.length)
        }).join('')
        const { remaining, values } = protectValues(branch, mask)
        for (const line of remaining.matchAll(/[^\r\n@\u{FFFC}]+/gu)) {
            const offset = start + line.index
            spans.push({ start: offset, end: offset + line[0].length })
        }
        return { tokens: protectedItems, values, formats: formats(branch), tags: branch.match(markup) ?? [] }
    })
    return { spans, tokens }
}

const same = (left: string[], right: string[]) => left.length === right.length && left.every((item, index) => item === right[index])

// Locale collation can equate distinct strings. Reordering must preserve exact values and counts.
const sameMembers = (left: string[], right: string[]) => {
    if (left.length < 2 || left.length !== right.length) {
        return same(left, right)
    }
    const counts = new Map<string, number>()
    for (const item of left) {
        counts.set(item, (counts.get(item) ?? 0) + 1)
    }
    for (const item of right) {
        const count = counts.get(item)
        if (!count) {
            return false
        }
        counts.set(item, count - 1)
    }
    return true
}

const sameFormats = (left: string[], right: string[]) => {
    const numbered = left.every(field => /^%\d+\$/.test(field) || field === '%%')
    return numbered ? sameMembers(left, right) : same(left, right)
}

export const messageIssue = (source: string, value: string) => {
    if (!value.trim()) {
        return 'Enter a translation.'
    }
    try {
        const original = analyze(source)
        const draft = analyze(value)
        if (original.tokens.length !== draft.tokens.length) {
            return `Keep all ${original.tokens.length} plural forms, separated by |.`
        }
        for (const [index, form] of original.tokens.entries()) {
            const where = original.tokens.length > 1 ? ` in form ${index + 1}` : ''
            const candidate = draft.tokens[index]
            if (!sameMembers(form.values, candidate.values)) {
                return `Keep the same email addresses, URLs, code and identifiers${where}.`
            }
            if (!sameFormats(form.formats, candidate.formats)) {
                return `Keep the same printf fields and preserve the order of unnumbered arguments${where}.`
            }
            if (!sameMembers(form.tokens, candidate.tokens) || !same(form.tags, candidate.tags)) {
                return `Keep the same placeholders, links, literals and tags${where}.`
            }
        }
    }
    catch (error) {
        return error instanceof Error ? error.message : 'Invalid message.'
    }
    return ''
}

const supportsSuggestions = (message: string) => message.length <= 500 && message.search(markup) < 0 && !formats(message).length

export const canSuggest = (message: string) => supportsSuggestions(message)
    && analyze(message).spans.some(({ start, end }) => /\p{L}/u.test(message.slice(start, end)))

export class SuggestionValidationError extends Error {}

export const suggestMessage = async (source: string, translate: (text: string) => Promise<string>, signal: AbortSignal) => {
    signal.throwIfAborted()
    const { spans } = analyze(source)
    if (!supportsSuggestions(source)) {
        throw new TypeError('Review HTML, printf formats and messages over 500 characters manually.')
    }
    let result = ''
    let cursor = 0
    for (const { start, end } of spans) {
        const text = source.slice(start, end)
        if (!/\p{L}/u.test(text)) {
            continue
        }
        const first = start + text.length - text.trimStart().length
        const last = start + text.trimEnd().length
        const translated = await translate(source.slice(first, last))
        signal.throwIfAborted()
        if (!translated.trim()) {
            throw new SuggestionValidationError('Empty suggestion. Enter a translation manually.')
        }
        result += source.slice(cursor, first) + translated.trim()
        cursor = last
    }
    result += source.slice(cursor)
    const issue = messageIssue(source, result)
    if (issue) {
        throw new SuggestionValidationError(issue)
    }
    return result
}
