import type { SearchId } from './SemanticSearch'

// Keep compound identifiers intact: a search for AX-204 must not match AX-205.
const terms = (text: string) => new Set(text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+(?:[-_./][\p{L}\p{N}]+)*/gu))

/** An in-memory posting list per distinct term, never written to the vector cache. */
export class KeywordIndex {
    private readonly postings: Map<string, Set<SearchId>>
    private readonly rows = new Map<SearchId, { text: string, position: number }>()

    constructor(rows: readonly { id: SearchId, text: string }[], previous?: KeywordIndex) {
        this.postings = new Map(previous?.postings)
        rows.forEach(({ id, text }, position) => this.rows.set(id, { text, position }))
        if (previous) {
            this.removeStale(previous)
        }
        for (const { id, text } of rows) {
            if (previous?.rows.get(id)?.text !== text) {
                for (const term of terms(text)) {
                    this.edit(term, previous).add(id)
                }
            }
        }
    }

    private removeStale(previous: KeywordIndex) {
        for (const [id, { text }] of previous.rows) {
            if (this.rows.get(id)?.text === text) {
                continue
            }
            for (const term of terms(text)) {
                const list = this.edit(term, previous)
                list.delete(id)
                if (!list.size) {
                    this.postings.delete(term)
                }
            }
        }
    }

    // Searches may still be reading the old snapshot while a cache write is pending.
    private edit(term: string, previous?: KeywordIndex) {
        let list = this.postings.get(term)
        if (!list || list === previous?.postings.get(term)) {
            list = new Set(list)
            this.postings.set(term, list)
        }
        return list
    }

    /** IDF-weighted fraction of distinct query terms present, including misses in the denominator. */
    scores(query: string) {
        const scores = new Map<number, number>()
        let total = 0
        for (const term of terms(query)) {
            const list = this.postings.get(term)
            const weight = 1 + Math.log((this.rows.size + 1) / ((list?.size ?? 0) + 1))
            total += weight
            for (const id of list ?? []) {
                const { position } = this.rows.get(id)!
                scores.set(position, (scores.get(position) ?? 0) + weight)
            }
        }
        for (const [index, score] of scores) {
            scores.set(index, score / total)
        }
        return scores
    }
}
