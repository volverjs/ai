import type { ComparisonOptions, QueryNormalization, SearchId } from './SemanticSearch.js'

export const DEFAULT_SEMANTIC_WEIGHT = 0.65

export const normalizeQuery = (query: string, policy: QueryNormalization) => {
    const text = query.trim()
    if (policy === 'preserve') {
        return text
    }
    const canonical = text.normalize('NFC').replace(/\s+/gu, ' ')
    if (policy === 'lowercase') {
        return canonical.toLowerCase()
    }
    // Keep compound codes and internal capitals such as AX-204, USB_H42 and iPhone.
    return canonical.split(' ').map(word => /[\p{N}_@/-]|\p{Ll}\p{Lu}/u.test(word) ? word : word.toLowerCase()).join(' ')
}

export const validateRanking = ({ topK = 5, minScore = -1, semanticWeight = DEFAULT_SEMANTIC_WEIGHT, queryNormalization = 'auto' }: ComparisonOptions) => {
    if (queryNormalization !== 'auto' && queryNormalization !== 'lowercase' && queryNormalization !== 'preserve') {
        throw new TypeError('Unknown queryNormalization policy')
    }
    if (!Number.isSafeInteger(topK) || topK < 1) {
        throw new RangeError('topK must be a positive integer')
    }
    if (!Number.isFinite(minScore) || minScore < -1 || minScore > 1) {
        throw new RangeError('minScore must be between -1 and 1')
    }
    if (!Number.isFinite(semanticWeight) || semanticWeight < 0 || semanticWeight > 1) {
        throw new RangeError('semanticWeight must be between 0 and 1')
    }
    return { topK, minScore, semanticWeight, queryNormalization }
}

export type Selection<T> = { id: keyof T & string, fields: readonly (keyof T & string)[] }
export type Row<T> = { id: SearchId, item: T, text: string }

export const recordId = <T extends object>(item: T, id: keyof T & string, ids: Set<SearchId>, index: number) => {
    const key = Object.hasOwn(item, id) ? item[id] : undefined
    if (!((typeof key === 'string' && key.trim()) || (typeof key === 'number' && Number.isFinite(key)))) {
        throw new TypeError(`Invalid ID at row ${index + 1}`)
    }
    if (ids.has(key)) {
        throw new TypeError(`Duplicate ID at row ${index + 1}`)
    }
    ids.add(key)
    return key
}

export const project = <T extends object>(items: readonly T[], { id, fields }: Selection<T>): Row<T>[] => {
    if (!fields.length || new Set(fields).size !== fields.length) {
        throw new TypeError('Select at least one field, without duplicates')
    }
    const ids = new Set<SearchId>()
    return items.map((item, index) => {
        const key = recordId(item, id, ids, index)
        const text = fields.map((field) => {
            const value = Object.hasOwn(item, field) ? item[field] : null
            if (value == null) {
                return ''
            }
            if (typeof value !== 'string' && !Number.isFinite(value)) {
                throw new TypeError(`Expected text or a finite number in a selected field at row ${index + 1}`)
            }
            return String(value).trim()
        })
            .filter(Boolean)
            .join('\n')
        if (!text) {
            throw new TypeError(`No searchable text at row ${index + 1}`)
        }
        return { id: key, item, text }
    })
}

export const topMatches = <T>(entries: readonly Row<T>[], scores: Iterable<[number, number]>, topK: number, minScore: number) => {
    const ranked: { position: number, score: number }[] = []
    const order = (a: typeof ranked[number], b: typeof ranked[number]) => b.score - a.score || a.position - b.position
    let cutoff = minScore
    for (const [position, score] of scores) {
        if (score < cutoff) {
            continue
        }
        ranked.push({ position, score })
        if (ranked.length === 2 * topK) {
            ranked.sort(order)
            ranked.length = topK
            cutoff = ranked[topK - 1].score
        }
    }
    ranked.sort(order)
    return ranked.slice(0, topK).map(({ position, score }) => {
        const { id, item } = entries[position]
        return { id, item, score }
    })
}
