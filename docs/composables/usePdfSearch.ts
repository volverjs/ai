import type { Ref } from 'vue'
import type { DocumentPage, DocumentPassage, DocumentReaderOptions } from '../../src/documents'
import type { SearchMode, SearchResult } from '../../src/SemanticSearch'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { DocumentError, DocumentReader, splitDocumentPage } from '../../src/documents'
import { Embedding } from '../../src/Embedding'
import { createKeywordSearch, SemanticSearch } from '../../src/SemanticSearch'
import { useLatest } from '../../src/vue/useLatest'

const selection = { id: 'id', fields: ['text'] } as const

export const usePdfSearch = (file: Ref<File | undefined>, settings: Ref<DocumentReaderOptions>) => {
    const query = ref('')
    const ranking = ref<SearchMode>('keyword')
    const status = ref('')
    const selected = shallowRef<DocumentPassage>()
    const task = useLatest<SearchResult<DocumentPassage>[] | undefined>(undefined)
    let rows: DocumentPassage[] | undefined
    let keyword: ReturnType<typeof createKeywordSearch<DocumentPassage>> | undefined
    let encoder: Embedding | undefined
    let index: SemanticSearch<DocumentPassage> | undefined

    const resetQuery = () => {
        void task.reset()
        selected.value = undefined
        status.value = ''
    }
    const cancelSearch = () => {
        resetQuery()
        encoder?.terminate()
        encoder = undefined
        index = undefined
    }
    const clear = () => {
        cancelSearch()
        keyword = undefined
        rows = undefined
        query.value = ''
        ranking.value = 'keyword'
    }
    watch([file, settings], clear, { flush: 'sync' })
    watch([query, ranking], resetQuery, { flush: 'sync' })
    onScopeDispose(clear)

    const search = () => {
        const input = file.value
        const text = query.value?.trim()
        if (!input || !text || task.isLoading.value) {
            return
        }
        if (encoder?.terminated) {
            encoder = undefined
            index = undefined
        }
        selected.value = undefined
        return task.run(async (signal) => {
            if (!rows) {
                status.value = 'Opening PDF…'
                const reader = new DocumentReader(settings.value)
                const passages = await reader.readPassages(input, {
                    documentId: 'current',
                    signal,
                    onProgress: (page, total) => {
                        if (!signal.aborted) {
                            status.value = `Read page ${page} of ${total}`
                        }
                    },
                })
                signal.throwIfAborted()
                rows = passages
            }
            if (!rows.length) {
                return []
            }
            const mode = ranking.value
            status.value = `Searching ${rows.length} passages…`
            if (!index && mode === 'keyword') {
                keyword ??= createKeywordSearch(rows, selection)
                return keyword(text)
            }
            if (!index) {
                status.value = 'Loading multilingual MiniLM…'
                encoder ??= new Embedding({ model: 'Xenova/paraphrase-multilingual-MiniLM-L12-v2' })
                const next = new SemanticSearch<DocumentPassage>(encoder)
                await next.index(rows, {
                    ...selection,
                    signal,
                    onIndexProgress: ({ processed, total }) => {
                        status.value = `Indexed ${processed} of ${total} passages`
                    },
                })
                signal.throwIfAborted()
                index = next
                keyword = undefined
            }
            return index.search(text, { mode, signal })
        })
    }

    const locate = (hit: DocumentPassage, page: DocumentPage) => {
        selected.value = undefined
        if (!task.result.value?.some(result => result.item === hit)) {
            return undefined
        }
        try {
            selected.value = splitDocumentPage(hit.documentId, page).find(p => p.id === hit.id && p.source === hit.source && p.text === hit.text)
            return selected.value
        }
        catch (error) {
            if (!(error instanceof RangeError)) {
                throw error
            }
            return undefined
        }
    }
    const searchError = computed(() => {
        const cause = task.error.value
        if (!cause || cause instanceof DocumentError) {
            return cause?.message
        }
        if (!rows) {
            return 'Could not extract searchable passages from this PDF.'
        }
        if (ranking.value !== 'keyword' && !index) {
            return 'Could not build the MiniLM index. Retry or switch to Keywords.'
        }
        return 'Could not search the indexed passages. Try another query or matching mode.'
    })
    const emptyMessage = () => rows?.length ? 'No matching passages.' : 'No text to search. Try another reading mode.'
    return { query, ranking, status, selected, locate, search, cancelSearch, emptyMessage, searching: task.isLoading, hits: task.result, searchError }
}
