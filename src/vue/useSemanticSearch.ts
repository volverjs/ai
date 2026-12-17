import type { IndexData } from '../indexSnapshot'
import type { EmbeddingOptions } from '../models'
import type { ComparisonOptions, ImportOptions, IndexChanges, IndexOptions, IndexProgress, SearchComparison, SearchOptions, SearchResult, UpdateOptions } from '../SemanticSearch'
import { computed, onScopeDispose, ref } from 'vue'
import { SemanticSearch } from '../SemanticSearch'
import { useEmbedding } from './useEmbedding'
import { useLatest } from './useLatest'

export const useSemanticSearch = <T extends object>(options: EmbeddingOptions & { global?: boolean, cacheKey?: string }) => {
    const { embedding, init, isReady, progress, initError } = useEmbedding(options)
    const store = new SemanticSearch<T>(embedding, { cacheKey: options.cacheKey })
    const cacheHit = ref(false)
    const indexing = useLatest(0)
    const querying = useLatest<{ hits: SearchResult<T>[], comparison?: SearchComparison<T> }>({ hits: [] })
    const indexProgress = ref<IndexProgress>({ processed: 0, total: 0 })
    const size = ref(0)
    const vectorBytes = ref(0)

    const indexStats = ref(store.indexStats)
    const runIndex = (total: number, task: (options: UpdateOptions) => Promise<number>) => indexing.run(async (signal) => {
        indexProgress.value = { processed: 0, total }
        const count = await task({
            signal,
            onIndexProgress: (event) => {
                if (!signal.aborted) {
                    indexProgress.value = event
                }
            },
        })
        if (!signal.aborted) {
            void querying.reset()
            size.value = store.size
            vectorBytes.value = store.vectorBytes
            cacheHit.value = store.cacheHit
            indexStats.value = store.indexStats
        }
        return count
    })
    const index = (items: readonly T[], config: Pick<IndexOptions<T>, 'id' | 'fields' | 'batchSize' | 'rebuild'>) =>
        runIndex(items.length, options => store.index(items, { ...config, ...options }))
    const update = (changes: IndexChanges<T>, config?: Pick<UpdateOptions, 'batchSize'>) =>
        runIndex(0, options => store.update(changes, { ...config, ...options }))
    const importIndex = (data: IndexData, items: readonly T[], config: Pick<ImportOptions<T>, 'id' | 'fields' | 'batchSize' | 'allowUpdates'>) =>
        runIndex(items.length, options => store.importIndex(data, items, { ...config, ...options }))
    const exportIndex = (config?: { signal?: AbortSignal }) => store.exportIndex(config)
    const search = async (query: string, config?: Omit<SearchOptions, 'signal' | 'onProgress'>) => {
        const result = await querying.run(async signal => ({ hits: await store.search(query, { ...config, signal }) }))
        return result?.hits
    }
    const compare = async (query: string, config?: Omit<ComparisonOptions, 'signal' | 'onProgress'>) => {
        const result = await querying.run(async (signal) => {
            const comparison = await store.compare(query, { ...config, signal })
            return { hits: comparison.hybrid, comparison }
        })
        return result?.comparison
    }
    const resetState = () => {
        void indexing.reset()
        void querying.reset()
        indexProgress.value = { processed: 0, total: 0 }
        size.value = 0
        vectorBytes.value = 0
        cacheHit.value = false
        indexStats.value = { encoded: 0, reused: 0 }
    }
    const clear = () => {
        resetState()
        store.clear()
    }
    const clearCache = () => {
        resetState()
        return store.clearCache()
    }
    onScopeDispose(() => store.clear())
    return {
        init,
        isReady,
        progress,
        initError,
        index,
        update,
        exportIndex,
        importIndex,
        indexStats,
        search,
        clear,
        clearCache,
        cacheHit,
        size,
        vectorBytes,
        indexProgress,
        compare,
        comparison: computed(() => querying.result.value.comparison),
        results: computed(() => querying.result.value.hits),
        isIndexing: indexing.isLoading,
        isSearching: querying.isLoading,
        indexError: indexing.error,
        searchError: querying.error,
        cancelIndex: indexing.cancel,
        cancelSearch: querying.cancel,
    }
}
