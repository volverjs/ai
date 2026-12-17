import type { MaybeRefOrGetter } from 'vue'
import type { IndexData } from '../indexSnapshot'
import type { EmbeddingOptions } from '../models'
import type { Row, Selection } from '../searchRecords'
import type { SearchId, SearchOptions } from '../SemanticSearch'
import { computed, onScopeDispose, ref, shallowRef, toValue } from 'vue'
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
    const catalog = shallowRef<Catalog<T>>()
    const visible = shallowRef<T[]>([])
    const enabled = ref(false)
    const searchError = shallowRef<Error>()
    let last: { text: string, results: Promise<T[]> } | undefined
    let revision = 0

    // VvCombobox resolves selected labels from options, even outside the current result page.
    const options = computed(() => {
        const result = [...visible.value]
        const selected = toValue(config.selected)
        for (const key of Array.isArray(selected) ? selected : [selected]) {
            const item = key == null ? undefined : catalog.value?.byId.get(key)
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
        enabled.value = semantic
        visible.value = next?.items.slice(0, topK) ?? []
        catalog.value = next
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
    const index = (items: readonly T[] = catalog.value?.items ?? []) => build(items)
    const importIndex = (data: IndexData, items: readonly T[]) => build(items, { data })
    const enableSemantic = async () => {
        const data = catalog.value
        if (mode === 'keyword' || !data?.items.length) {
            return undefined
        }
        if (data.local) {
            return index()
        }
        cancelSearch()
        searchError.value = undefined
        enabled.value = true
        return data.items.length
    }
    const disableSemantic = () => {
        revision++
        api.cancelIndex()
        cancelSearch()
        enabled.value = false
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
        const data = catalog.value
        const semantic = enabled.value
        const text = normalizeQuery(query, queryNormalization)
        if (!data) {
            return Promise.resolve([])
        }
        if (last?.text === text) {
            return last.results
        }
        cancelSearch()
        const results: Promise<T[]> = Promise.resolve().then(async () => {
            if (last?.results !== results) {
                return []
            }
            let matches: T[]
            try {
                matches = await lookup(data, text, semantic)
            }
            catch (error) {
                if (last?.results !== results) {
                    return []
                }
                searchError.value = error instanceof Error ? error : new Error(String(error))
                enabled.value = false
                matches = (await api.search(text, { ...ranking, mode: 'keyword' }))?.map(hit => hit.item) ?? []
            }
            if (last?.results !== results) {
                return []
            }
            visible.value = matches
            return matches
        })
        last = { text, results }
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
        semanticEnabled: computed(() => enabled.value),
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
