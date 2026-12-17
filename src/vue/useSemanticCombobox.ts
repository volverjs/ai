import type { MaybeRefOrGetter } from 'vue'
import type { IndexData } from '../indexSnapshot'
import type { EmbeddingOptions } from '../models'
import type { Row, Selection } from '../searchRecords'
import type { SearchId, SearchOptions } from '../SemanticSearch'
import { computed, onScopeDispose, shallowRef, toValue } from 'vue'
import { KeywordIndex } from '../keywordIndex'
import { normalizeQuery, project, topMatches, validateRanking } from '../searchRecords'
import { useSemanticSearch } from './useSemanticSearch'

export type SemanticComboboxOptions<T> = EmbeddingOptions & Selection<T> & Pick<SearchOptions, 'mode' | 'topK' | 'minScore' | 'semanticWeight' | 'queryNormalization'> & {
    selected?: MaybeRefOrGetter<SearchId | readonly SearchId[] | null | undefined>
    minLength?: number
    global?: boolean
    cacheKey?: string
}

type Catalog<T> = {
    items: readonly T[]
    byId: Map<SearchId, T>
    local?: { rows: Row<T>[], keywords: KeywordIndex }
}

/** Flat record options for a searchable combobox. Typing alone never opts into model loading. */
export const useSemanticCombobox = <T extends object>(config: SemanticComboboxOptions<T>) => {
    const { id, mode = 'hybrid', minLength = 3, topK = 10, minScore = -1, semanticWeight } = config
    const { queryNormalization } = validateRanking({ topK, minScore, semanticWeight, queryNormalization: config.queryNormalization })
    if (!Number.isSafeInteger(minLength) || minLength < 1) {
        throw new RangeError('minLength must be a positive integer')
    }
    // The memoization key is already normalized before lookup.
    const ranking = { topK, minScore, semanticWeight, queryNormalization: 'preserve' } as const
    const selection = { id, fields: [...config.fields] }
    const api = useSemanticSearch<T>(config)
    // A synchronous combobox filter must never see a new mode with the old catalog or page.
    const view = shallowRef<{ catalog?: Catalog<T>, semantic: boolean, visible: T[] }>({ semantic: false, visible: [] })
    const searchError = shallowRef<Error>()
    let last: { text: string, catalog: Catalog<T>, results: Promise<T[]> } | undefined
    let revision = 0

    // VvCombobox resolves selected labels from options, even outside the current result page.
    const options = computed(() => {
        const { visible, catalog } = view.value
        const result = [...visible]
        const selected = toValue(config.selected)
        for (const key of Array.isArray(selected) ? selected : [selected]) {
            const item = key == null ? undefined : catalog?.byId.get(key)
            if (item && !result.includes(item)) {
                result.push(item)
            }
        }
        return result
    })

    const cancelSearch = () => {
        last = undefined
        api.cancelSearch()
    }
    const publish = (next: Catalog<T> | undefined, semantic: boolean) => {
        cancelSearch()
        searchError.value = undefined
        view.value = { catalog: next, semantic, visible: next?.items.slice(0, topK) ?? [] }
    }
    const clear = () => {
        revision++
        api.clear()
        publish(undefined, false)
    }
    onScopeDispose(clear)

    /** Local keyword search before consent, without computing document embeddings. */
    const setItems = (items: readonly T[]) => {
        const rows = project(items, selection)
        const keywords = new KeywordIndex(rows)
        const byId = new Map(rows.map(row => [row.id, row.item]))
        revision++
        api.clear()
        publish({ items: [...items], byId, local: { rows, keywords } }, false)
    }
    const build = async (input: readonly T[], file?: { data: IndexData }) => {
        const current = ++revision
        const items = [...input]
        const count = file ? await api.importIndex(file.data, items, selection) : await api.index(items, selection)
        if (count === undefined || current !== revision) {
            return undefined
        }
        const byId = new Map(items.map(item => [item[id] as SearchId, item]))
        publish({ items, byId }, !file && mode !== 'keyword')
        return count
    }
    const index = (items: readonly T[] = view.value.catalog?.items ?? []) => build(items)
    const importIndex = (data: IndexData, items: readonly T[]) => build(items, { data })
    const enableSemantic = async () => {
        const data = view.value.catalog
        if (mode === 'keyword' || !data?.items.length) {
            return undefined
        }
        if (data.local) {
            return index()
        }
        cancelSearch()
        searchError.value = undefined
        view.value = { ...view.value, semantic: true }
        return data.items.length
    }
    const disableSemantic = () => {
        revision++
        api.cancelIndex()
        cancelSearch()
        view.value = { ...view.value, semantic: false }
    }

    const lookup = async (data: Catalog<T>, text: string, semantic: boolean) => {
        if (!text) {
            return data.items.slice(0, topK)
        }
        if (data.local) {
            const { rows, keywords } = data.local
            return topMatches(rows, keywords.scores(text), topK, minScore).map(hit => hit.item)
        }
        const queryMode = semantic && text.length >= minLength ? mode : 'keyword'
        const hits = await api.search(text, { ...ranking, mode: queryMode })
        if (hits === undefined && api.searchError.value) {
            throw api.searchError.value
        }
        return hits?.map(hit => hit.item) ?? []
    }

    // An options change re-runs VvCombobox's async filter. Reuse its last promise instead of issuing another query.
    const searchFunction = (query: string): Promise<T[]> => {
        const current = view.value
        const { catalog: data, semantic } = current
        const text = normalizeQuery(query, queryNormalization)
        if (!data) {
            return Promise.resolve([])
        }
        if (last?.text === text && last.catalog === data) {
            return last.results
        }
        cancelSearch()
        const results: Promise<T[]> = Promise.resolve().then(async () => {
            const isCurrent = () => last?.results === results && view.value === current
            if (!isCurrent()) {
                return []
            }
            let matches: T[]
            let failed = false
            try {
                matches = await lookup(data, text, semantic)
            }
            catch (error) {
                if (!isCurrent()) {
                    return []
                }
                failed = true
                searchError.value = error instanceof Error ? error : new Error(String(error))
                if (!isCurrent()) {
                    return []
                }
                matches = (await api.search(text, { ...ranking, mode: 'keyword' }))?.map(hit => hit.item) ?? []
            }
            if (!isCurrent()) {
                return []
            }
            view.value = { catalog: data, semantic: semantic && !failed, visible: matches }
            return matches
        })
        last = { text, catalog: data, results }
        return results
    }

    return {
        options,
        searchFunction,
        setItems,
        index,
        importIndex,
        enableSemantic,
        disableSemantic,
        semanticEnabled: computed(() => view.value.semantic),
        searchError,
        cancelSearch,
        clear,
        clearCache: () => {
            clear()
            return api.clearCache()
        },
        isSearching: api.isSearching,
        isIndexing: api.isIndexing,
        isReady: api.isReady,
        indexError: api.indexError,
        indexProgress: api.indexProgress,
        indexStats: api.indexStats,
        progress: api.progress,
        cancelIndex: api.cancelIndex,
    }
}
