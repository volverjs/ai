export type FieldKind = 'date' | 'amount' | 'email' | 'phone' | 'identifier'
export type FieldOptions = {
    kinds?: readonly FieldKind[]
    dateOrder?: 'DMY' | 'MDY'
    decimalSeparator?: '.' | ','
    /** Single literal labels replacing the default identifier labels. ISBN-13 is independent. */
    identifierLabels?: readonly string[]
}

const kinds: FieldKind[] = ['date', 'amount', 'email', 'phone', 'identifier']
const labels = ['id', 'ref', 'rif', 'invoice', 'fattura', 'order', 'ordine', 'protocollo', 'sku']

export const fieldRules = ({ kinds: selected = kinds, dateOrder, decimalSeparator, identifierLabels = labels }: FieldOptions) => {
    if (!Array.isArray(selected) || !selected.length || selected.length > kinds.length || !Array.from(selected).every(k => kinds.includes(k))) {
        throw new TypeError('Select one or more supported field kinds')
    }
    if (dateOrder !== undefined && dateOrder !== 'DMY' && dateOrder !== 'MDY') {
        throw new TypeError('Choose DMY or MDY for numeric dates')
    }
    if (decimalSeparator !== undefined && decimalSeparator !== '.' && decimalSeparator !== ',') {
        throw new TypeError('Choose a decimal point or comma')
    }
    if (!Array.isArray(identifierLabels) || identifierLabels.length > 32
        || !Array.from(identifierLabels).every(label => typeof label === 'string' && /^\p{L}[\p{L}\p{N}_-]{0,31}$/u.test(label))) {
        throw new TypeError('Supply up to 32 literal identifier labels of 1 to 32 characters')
    }
    const generic = new Set(identifierLabels.map(label => label.toLowerCase()))
    // Generic syntax must never duplicate or bypass the ISBN checksum.
    generic.delete('isbn')
    generic.delete('isbn-13')
    return { selected: new Set<FieldKind>(selected), dateOrder, decimalSeparator, labels: generic }
}

type Rules = ReturnType<typeof fieldRules>
type Value = { validation: 'valid' | 'invalid' | 'ambiguous', normalized?: string }
export type Match = Value & {
    kind: FieldKind
    check: 'calendar' | 'currency' | 'syntax' | 'isbn13' | 'overlap'
    start: number
    end: number
}
const invalid: Value = { validation: 'invalid' }
const ambiguous: Value = { validation: 'ambiguous' }
const valid = (normalized: string): Value => ({ validation: 'valid', normalized })

const calendar = (year: string, month: string, day: string) => {
    const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
    if (year === '0000' || !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) {
        return invalid
    }
    return valid(iso)
}

const dateValue = (text: string, order: Rules['dateOrder']) => {
    const [a, b, c] = text.split(/[./-]/u)
    if (a.length === 4) {
        return calendar(a, b, c)
    }
    if (c.length !== 4) {
        return ambiguous
    }
    if (order === 'MDY') {
        return calendar(c, a, b)
    }
    const dmy = calendar(c, b, a)
    if (order === 'DMY') {
        return dmy
    }
    const mdy = calendar(c, a, b)
    if (!dmy.normalized) {
        return mdy
    }
    return mdy.normalized && dmy.normalized !== mdy.normalized ? ambiguous : dmy
}

const integer = (text: string) => {
    if (/^\d+$/u.test(text)) {
        return text
    }
    const groups = text.split(/[.,]/u)
    if (!/^\d{1,3}$/u.test(groups[0]) || !groups.slice(1).every(group => /^\d{3}$/u.test(group))) {
        return undefined
    }
    return groups.join('')
}

const money = (value: string, currency: string, negative: boolean, separator: Rules['decimalSeparator']): Value => {
    // In a text layer, a space can separate table columns as well as thousands.
    if (value.includes(' ') || (!separator && /^\d{1,3}[.,]\d{3}$/u.test(value))) {
        return ambiguous
    }
    const point = Math.max(value.lastIndexOf(','), value.lastIndexOf('.'))
    const split = point >= 0 && (separator ? value[point] === separator : value.length - point <= 3)
    const whole = split ? value.slice(0, point) : value
    const fraction = split ? value.slice(point + 1) : ''
    const number = integer(whole)
    const decimal = separator ?? (split ? value[point] : undefined)
    if (!number || !/^\d{0,2}$/u.test(fraction) || (whole.includes('.') && whole.includes(',')) || (decimal && whole.includes(decimal))) {
        return invalid
    }
    const code = currency === '€' ? 'EUR' : currency
    return valid(`${code === '£' ? 'GBP' : code} ${negative ? '-' : ''}${number.replace(/^0+(?=\d)/u, '')}.${fraction.padEnd(2, '0')}`)
}

type Add = (kind: FieldKind, check: Match['check'], start: number, end: number, result: Value) => void

// A suffix outside a rule's grammar is not evidence that the shorter token is complete.
const tokenEnd = (text: string, end: number) => {
    const tail = text.slice(end, end + 3)
    if (/^[.,:]/u.test(tail)) {
        return !/^[\p{L}\p{N}\p{M}\p{Cf}]/u.test(tail.slice(1))
    }
    return /^(?:$|[\s;!)}\]>]|\?(?=\s|$))/u.test(tail)
}

const amountPrefix = /(?<![\p{L}\p{N}_])(?:[-+−(] {0,8})?(EUR|USD|GBP|[€£$]) {0,8}(?:[-+−(] {0,8})?$/u
const amountSuffix = /^[)−-]? {0,8}(EUR|USD|GBP|[€£$])(?![\p{L}\p{N}_])/u
const scaleAbbreviation = /^\s+(?:k|m|bn|tn|mln|mld|mio)\b/iu
const italianScale = /^\s+(?:mila|milion[ei]|miliard[oi]|bilion[ei]|trilion[ei])\b/iu
const englishScale = /^\s+(?:thousands?|millions?|billions?|trillions?)\b/iu
const rangeStart = /^\s+(?:to|a)\s+\d/iu

const uncertainSign = (text: string, start: number, before: string, after: number, end: number) => {
    // A detached dash can be a list marker or a separator instead of a minus.
    let previous = start - 1
    while (text[previous] === ' ') {
        previous--
    }
    const signs = before.match(/[-+−(]/gu) ?? []
    return signs.length > 1 || /\(|[-+−] /u.test(before) || /[)−+-]/u.test(text.slice(after, end))
        || /[\p{Pd}−(]/u.test(text[previous] ?? '') || /^ *[)−\p{Pd}]/u.test(text.slice(end))
}

const amountBoundaries = (text: string, start: number, end: number) => {
    const left = text.slice(Math.max(0, start - 3), start)
    if (left && (!/[\s:;=(\p{Pd}]$/u.test(left) || /\d:$/u.test(left))) {
        return false
    }
    return tokenEnd(text, end) && !/^ +[%‰]/u.test(text.slice(end))
}

const amounts = (text: string, rules: Rules, add: Add) => {
    for (const match of text.matchAll(/\d+(?:[.,'’ ]+\d+)*/gu)) {
        const digits = match[0]
        const after = match.index + digits.length
        const left = text.slice(Math.max(0, match.index - 32), match.index)
        const prefix = amountPrefix.exec(left)
        const suffix = amountSuffix.exec(text.slice(after, after + 32))
        const currency = prefix?.[1] ?? suffix?.[1]
        if (!currency) {
            continue
        }
        const before = prefix?.[0] ?? /[-+−(] {0,8}$/u.exec(left)?.[0] ?? ''
        const start = match.index - before.length
        const stop = after + (suffix?.[0].length ?? 0)
        const rest = text.slice(stop)
        const scale = scaleAbbreviation.exec(rest) ?? italianScale.exec(rest) ?? englishScale.exec(rest)
        const end = stop + (scale?.[0].length ?? Number(/[)−+-]/u.test(text[stop] ?? '')))
        if (!amountBoundaries(text, start, end)) {
            continue
        }
        const uncertain = scale || rangeStart.test(rest) || currency === '$' || (prefix && suffix) || uncertainSign(text, start, before, after, end)
        const amount = uncertain ? ambiguous : money(digits, currency, /[−-]/u.test(before), rules.decimalSeparator)
        add('amount', 'currency', start, end, amount)
    }
}

const emails = (text: string, add: Add) => {
    for (const m of text.matchAll(/(?<![^\s<(:;,])([\w.%+'-]{1,64})@([\w.-]{1,253})(?=$|[\s>),;:!?])/gu)) {
        const local = m[1]
        const domain = m[2].endsWith('.') ? m[2].slice(0, -1) : m[2]
        const parts = domain.split('.')
        const ok = local.length + domain.length < 254 && !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') && parts.length > 1
            && /^[a-z]{2,63}$/iu.test(parts.at(-1)!) && parts.every(p => /^[a-z0-9-]{1,63}$/iu.test(p) && !p.startsWith('-') && !p.endsWith('-'))
        const wrapped = /[.%+'_-] *(?:\r\n?|[\n\u2028\u2029]) *$/u.test(text.slice(Math.max(0, m.index - 68), m.index))
        const address = ok ? valid(`${local}@${domain.toLowerCase()}`) : invalid
        add('email', 'syntax', m.index, m.index + local.length + 1 + domain.length, wrapped || local.startsWith('-') ? ambiguous : address)
    }
}

const phones = (text: string, add: Add) => {
    for (const m of text.matchAll(/(?<![\p{L}\p{N}_+@])\+\d(?:[ ().-]{0,3}\d){6,14}(?![\p{L}\p{N}_@]|[ ().-]{1,3}\d)/gu)) {
        const number = m[0]
        const digits = number.replaceAll(/\D/gu, '')
        const end = m.index + number.length
        const rest = text.slice(end)
        const extension = /^ *[/#] *\d+\)?/u.exec(rest)
            ?? /^[,; ]+\(?(?:ext|extension|x|int|interno)\.?[=:# ]{0,8}\d+\)?/iu.exec(rest)
        const stop = end + (extension?.[0].length ?? 0)
        if (!tokenEnd(text, stop)) {
            continue
        }
        const trailingQuantity = /[ .-]\d+$/u.test(number) && /^\s*(?:hours?|hrs?|h|ore|ora|days?|giorn[oi]|pezzi|pcs)\b/iu.test(rest)
        const uncertain = extension || trailingQuantity || number.includes('(0)') || / \d$| \d{6,} \d+$/u.test(number) || /^\s+\d/u.test(rest)
        const ok = !digits.startsWith('0') && !/[.-]{2}/u.test(number) && /^\+[\d. -]+(?:\(\d{1,5}\)[\d. -]+)?$/u.test(number)
        const phone = ok ? valid(`+${digits}`) : invalid
        add('phone', 'syntax', m.index, stop, uncertain ? ambiguous : phone)
    }
}

const identifierEnd = (text: string, end: number) => tokenEnd(text, end) && !/^ +[\d\p{Pd}/−]/u.test(text.slice(end))

const monthPrefixes = new Set(['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'GEN', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'DIC'])
const monthAndYear = /^ +([a-z]{3})[a-z]{0,6}\.? +\d{4}\b/iu

const partialReference = (code: string, rest: string) => {
    // Do not turn the first group of a bank reference or a written date into a standalone ID.
    if (/^[a-z]{2}\d{2}$/iu.test(code) && /^ +[a-z\d]{4} +[a-z\d]{4}\b/iu.test(rest)) {
        return true
    }
    const month = /^\d{1,2}$/u.test(code) && monthAndYear.exec(rest)
    return !!month && monthPrefixes.has(month[1].toUpperCase())
}

const isbnNumbers = (text: string, add: Add) => {
    for (const m of text.matchAll(/(?<![\p{L}\p{N}_])ISBN(?:-13)?[ :#]{1,8}(\d(?:[ -]?\d){12})/giu)) {
        const end = m.index + m[0].length
        if (!identifierEnd(text, end)) {
            continue
        }
        const digits = m[1].replaceAll(/[ -]/gu, '')
        const sum = Array.from(digits).reduce((total, d, i) => total + Number(d) * (i % 2 ? 3 : 1), 0)
        add('identifier', 'isbn13', end - m[1].length, end, /^97[89]/u.test(digits) && sum % 10 === 0 ? valid(digits) : invalid)
    }
}

const labelledCodes = (text: string, rules: Rules, add: Add) => {
    for (const m of text.matchAll(/(?<![\p{L}\p{N}_-])\p{L}[\p{L}\p{N}_-]{0,31}(?=[.:# \t])/gu)) {
        if (!rules.labels.has(m[0].toLowerCase())) {
            continue
        }
        const pos = m.index + m[0].length
        const match = /^\.?[ :#]{1,8}(?:no?\.?[ :#]{1,4})?([a-z0-9][\w./-]{0,63})(?![\p{L}\p{N}_@./-])/iu.exec(text.slice(pos, pos + 90))
        if (!match) {
            continue
        }
        let code = match[1].endsWith('.') ? match[1].slice(0, -1) : match[1]
        const end = pos + match[0].length - match[1].length + code.length
        if (/^(?:fattura|invoice|ordine|order|protocollo)$/iu.test(m[0])) {
            code = code.replace(/^no?\.(?=\d)/iu, '')
        }
        if (/\d/u.test(code) && identifierEnd(text, end) && !partialReference(code, text.slice(end))) {
            add('identifier', 'syntax', end - code.length, end, /[a-z0-9]$/iu.test(code) ? valid(code) : invalid)
        }
    }
}

export const scanFields = (original: string, rules: Rules) => {
    // Keep offsets in the original reading and exclude URL userinfo, paths and query strings.
    const text = original
        .replaceAll(/[\p{Zs}\t]/gu, ' ')
        .replaceAll('\u0085', '\n')
        .replaceAll(/\/\/\S+/gu, url => '\uFFFC'.repeat(url.length))
    const matches: Match[] = []
    const add: Add = (kind, check, start, end, value) => {
        if (matches.length >= 1000) {
            throw new RangeError('Too many field candidates on one page')
        }
        matches.push({ kind, check, start, end, ...value })
    }
    // A numeric column beside a date must not consume the date's day or year as part of the price.
    const dates = /\d{4}-\d{2}-\d{2}|\d{1,2}([./-])\d{1,2}\1(?:\d{4}|\d{2})/gu
    const prices = text.replaceAll(dates, (date: string, _separator: string | undefined, start: number) => {
        const end = start + date.length
        const before = text.slice(Math.max(0, start - 2), start)
        if (/[\p{L}\p{N}\p{M}\p{Cf}_./+-]$/u.test(before) || !tokenEnd(text, end)) {
            return date
        }
        add('date', 'calendar', start, end, dateValue(date, rules.dateOrder))
        return '\uFFFC'.repeat(date.length)
    })
    amounts(prices, rules, add)
    emails(text, add)
    phones(text, add)
    isbnNumbers(text, add)
    labelledCodes(text, rules, add)
    matches.sort((a, b) => a.start - b.start || b.end - a.end)
    // Resolve conflicts before filtering: hiding a field must not make its rival safe to approve.
    let previous: Match | undefined
    for (const item of matches) {
        if (previous && item.start < previous.end) {
            for (const conflict of [previous, item]) {
                conflict.check = 'overlap'
                conflict.validation = 'ambiguous'
                delete conflict.normalized
            }
        }
        if (!previous || previous.end <= item.end) {
            previous = item
        }
    }
    return matches.filter(m => rules.selected.has(m.kind))
}
