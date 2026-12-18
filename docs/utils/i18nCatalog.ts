import { Document, isAlias, isMap, isScalar, isSeq, parseDocument } from 'yaml'
import { messageIssue } from './i18nMessages'

export type LocaleFormat = 'yaml' | 'json'
export type LocaleInput = { code: string, format: LocaleFormat, text: string }
export const maxLocaleBytes = 256 * 1024

type Path = (string | number)[]
type Entry = { path: Path, kind: 'map' | 'array' | 'metadata' | 'message', value?: string }
export type LocaleRow = {
    path: Path
    label: string
    source: string
    original?: string
    draft: string
    approved?: string
    issue: string
    status: 'missing' | 'existing' | 'identical' | 'mismatch' | 'extra' | 'conflict' | 'invalid'
}
export type LocaleReview = { target: Document, rows: LocaleRow[] }

const pathLabel = (path: Path) => path.map((key, index) => {
    if (typeof key === 'number') {
        return `[${key}]`
    }
    if (!/^[\w-]+$/.test(key)) {
        return `[${JSON.stringify(key)}]`
    }
    return index ? `.${key}` : key
}).join('')

const checkNode = (node: unknown) => {
    if (isAlias(node) || ((isMap(node) || isSeq(node) || isScalar(node)) && (node.tag || node.anchor))) {
        throw new TypeError('Use plain locale data without aliases, anchors or tags.')
    }
}

const localeKey = (node: unknown) => {
    checkNode(node)
    if (!isScalar(node) || typeof node.value !== 'string' || !node.value) {
        throw new TypeError('Use non-empty string keys. Quote numeric and boolean keys in YAML.')
    }
    if (['__proto__', 'constructor', 'prototype', '<<'].includes(node.value)) {
        throw new TypeError('Reserved or merge keys are not supported.')
    }
    return node.value
}

const isMetadata = (value: unknown) => value === null || typeof value === 'boolean'
    || (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER)

const maxLocaleNodes = 3000

const collect = (node: unknown, path: Path, entries: Map<string, Entry>, maxNodes: number) => {
    if (path.length > 24 || entries.size >= maxNodes) {
        throw new RangeError('Use at most 3,000 nodes and 24 levels per file.')
    }
    checkNode(node)
    const id = JSON.stringify(path)
    if (entries.has(id)) {
        throw new TypeError('Duplicate locale key. Use a unique key at each level.')
    }
    if (id.length > 1024) {
        throw new RangeError('Locale key paths are limited to 1,024 characters.')
    }
    if (isMap(node)) {
        entries.set(id, { path, kind: 'map' })
        for (const pair of node.items) {
            collect(pair.value, [...path, localeKey(pair.key)], entries, maxNodes)
        }
    }
    else if (isSeq(node)) {
        entries.set(id, { path, kind: 'array' })
        node.items.forEach((value, index) => collect(value, [...path, index], entries, maxNodes))
    }
    else if (isScalar(node) && typeof node.value === 'string') {
        entries.set(id, { path, kind: 'message', value: node.value })
    }
    else if (isScalar(node) && isMetadata(node.value)) {
        entries.set(id, { path, kind: 'metadata' })
    }
    else {
        throw new TypeError('Unsupported scalar. Quote non-standard values and large numbers.')
    }
}

const readMapping = (input: string, format: LocaleFormat, maxNodes: number) => {
    if (format === 'json') {
        try {
            JSON.parse(input)
        }
        catch {
            throw new SyntaxError('Invalid JSON. Check quotes, commas and brackets.')
        }
    }
    // Check duplicate paths in collect before conversion. YAML's pairwise check is quadratic on wide maps.
    const document = parseDocument(input, { prettyErrors: false, uniqueKeys: false })
    if (document.errors.length || document.warnings.length || !isMap(document.contents)) {
        throw new TypeError('Expected one mapping with unique keys and no custom tags.')
    }
    const entries = new Map<string, Entry>()
    collect(document.contents, [], entries, maxNodes)
    return { document, entries }
}

export const parseLocale = (text: string, format: LocaleFormat) => {
    if (new TextEncoder().encode(text).length > maxLocaleBytes) {
        throw new RangeError('Each file must be at most 256 KiB.')
    }
    const input = text.codePointAt(0) === 0xFEFF ? text.slice(1) : text
    return readMapping(input, format, maxLocaleNodes)
}

const statusFor = (source: string, original?: string): LocaleRow['status'] => {
    if (messageIssue(source, source)) {
        return 'invalid'
    }
    if (!original?.trim()) {
        return 'missing'
    }
    if (messageIssue(source, original)) {
        return 'mismatch'
    }
    return original === source ? 'identical' : 'existing'
}

const hasConflict = (path: Path, target: Map<string, Entry>) => {
    for (let i = 1; i <= path.length; i++) {
        const entry = target.get(JSON.stringify(path.slice(0, i)))
        const container = typeof path[i] === 'number' ? 'array' : 'map'
        const expected = i === path.length ? 'message' : container
        if (entry && entry.kind !== expected) {
            return true
        }
    }
    return false
}

export const compareLocales = (source: LocaleInput, target: LocaleInput): LocaleReview => {
    const read = (input: LocaleInput, side: string) => {
        try {
            return parseLocale(input.text, input.format)
        }
        catch (error) {
            throw new TypeError(`${side}: ${error instanceof Error ? error.message : 'Invalid locale file.'}`)
        }
    }
    const left = read(source, 'Source')
    const right = read(target.text.trim() ? target : { ...target, text: '{}' }, 'Target')
    const rows: LocaleRow[] = []
    for (const [id, { path, value }] of left.entries) {
        if (value === undefined) {
            continue
        }
        const original = right.entries.get(id)?.value
        const draft = original ?? ''
        const status = hasConflict(path, right.entries) ? 'conflict' : statusFor(value, original)
        rows.push({ path, label: pathLabel(path), source: value, original, draft, status, issue: messageIssue(value, draft) })
    }
    if (!rows.length) {
        throw new TypeError('Source: add at least one string message.')
    }
    for (const [id, { path, value }] of right.entries) {
        if (value !== undefined && left.entries.get(id)?.kind !== 'message') {
            rows.push({ path, label: pathLabel(path), source: '', original: value, draft: value, status: 'extra', issue: '' })
        }
    }
    return { target: right.document, rows }
}

export const editable = (row: LocaleRow) => !['conflict', 'extra', 'invalid'].includes(row.status)
export const changed = (row: LocaleRow) => row.draft !== (row.original ?? '')
export const reviewed = (row: LocaleRow) => row.approved !== undefined && row.approved === row.draft && changed(row)

export const editMessage = (row: LocaleRow, value: string) => {
    if (!editable(row)) {
        return
    }
    row.draft = value
    row.approved = undefined
    row.issue = messageIssue(row.source, value)
}

export const approveMessage = (row: LocaleRow) => {
    if (!editable(row) || !changed(row) || messageIssue(row.source, row.draft)) {
        throw new TypeError('Review a valid change before approving it.')
    }
    row.approved = row.draft
}

const setMessage = (doc: Document, row: LocaleRow) => {
    for (const [index, key] of row.path.entries()) {
        if (typeof key === 'number') {
            const parent = doc.getIn(row.path.slice(0, index), true)
            if (key > (isSeq(parent) ? parent.items.length : 0)) {
                throw new RangeError(`Cannot skip earlier array items for ${row.label}. Choose Updated target locale if those items already exist. Otherwise fill the missing items first.`)
            }
        }
    }
    doc.setIn(row.path, row.draft)
}

export const exportLocale = (review: LocaleReview, format: LocaleFormat, scope: 'changes' | 'merged') => {
    const approved = review.rows.filter(reviewed)
    if (!approved.length) {
        throw new TypeError('Approve at least one change before exporting.')
    }
    const doc = scope === 'merged' ? review.target.clone() : new Document({})
    for (const row of approved) {
        if (!editable(row) || messageIssue(row.source, row.draft)) {
            throw new TypeError(`Invalid approved message: ${row.label}`)
        }
        setMessage(doc, row)
    }
    const data = doc.toJS({ maxAliasCount: 0 })
    const output = format === 'json' ? `${JSON.stringify(data, null, 2)}\n` : doc.toString({ collectionStyle: 'block', lineWidth: 0 })
    // A formatted export may grow in bytes and contain nodes from both validated inputs.
    const restored = readMapping(output, format, maxLocaleNodes * 2).document.toJS({ maxAliasCount: 0 })
    if (JSON.stringify(restored) !== JSON.stringify(data)) {
        throw new Error('The output could not be round-tripped safely. Try the other format.')
    }
    return output
}
