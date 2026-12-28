import type { FieldOptions, Match } from './fieldRules.js'
import type { DocumentPassage, PassageRequest } from './passages.js'
import type { DocumentPage } from './stream.js'
import { fieldRules, scanFields } from './fieldRules.js'
import { checkDocumentId, pageWords } from './passages.js'

export type { FieldKind, FieldOptions } from './fieldRules.js'
export type FieldRequest = FieldOptions & Pick<PassageRequest, 'documentId' | 'signal' | 'onProgress'>
type Region = Readonly<DocumentPassage['regions'][number]>
export type DocumentField = Readonly<Omit<DocumentPassage, 'id' | 'regions'> & Match & {
    regions: readonly Region[]
    approval: 'pending' | 'approved' | 'rejected'
}>

// Decisions apply to this immutable reading, never to a copied or deserialized validation flag.
const candidates = new WeakSet<DocumentField>()
const register = (field: DocumentField) => {
    candidates.add(field)
    return Object.freeze(field)
}

export const reviewDocumentField = (field: DocumentField, approval: DocumentField['approval']): DocumentField => {
    if (!candidates.has(field) || !['pending', 'approved', 'rejected'].includes(approval)) {
        throw new TypeError('Review an original candidate with an explicit decision')
    }
    if (approval === 'approved' && field.validation !== 'valid') {
        throw new RangeError('Resolve the field before approving it')
    }
    return register({ ...field, approval })
}

export const fieldExtractor = (documentId: string, options: FieldOptions) => {
    checkDocumentId(documentId)
    const rules = fieldRules(options)
    return (page: DocumentPage): DocumentField[] => {
        const { number, source, text, width, height } = page
        if (!Number.isSafeInteger(number) || number < 1 || number > page.pageCount || text.length > 200_000) {
            throw new RangeError('Expected a one-based page with at most 200,000 UTF-16 units')
        }
        if (source === 'none') {
            return []
        }
        const matches = scanFields(text, rules)
        if (!matches.length) {
            return []
        }
        const words = pageWords(page)
        let first = 0
        return matches.map((match) => {
            while (first < words.length && words[first].start + words[first].text.length <= match.start) {
                first++
            }
            const regions: Region[] = []
            let end = first
            while (end < words.length && words[end].start < match.end) {
                const box = words[end++].block
                if (box) {
                    regions.push(Object.freeze({ x: box.x, y: box.y, width: box.width, height: box.height }))
                }
            }
            const incomplete = regions.length ? 'partial' : 'none'
            return register({
                ...match,
                documentId,
                page: number,
                source,
                text: text.slice(match.start, match.end),
                width,
                height,
                regions: Object.freeze(regions),
                coverage: regions.length && regions.length === end - first ? 'full' : incomplete,
                approval: 'pending',
            })
        })
    }
}

/** Inspect one original page without retaining the page or its preview. */
export const extractDocumentFields = (documentId: string, page: DocumentPage, options: FieldOptions = {}): DocumentField[] =>
    fieldExtractor(documentId, options)(page)
