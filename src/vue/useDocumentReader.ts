import type { DocumentPage, DocumentReaderOptions } from '../documents/index.js'
import { DocumentReader } from '../documents/index.js'
import { useLatest } from './useLatest'

export const useDocumentReader = (options: DocumentReaderOptions = {}) => {
    const { run, ...state } = useLatest<DocumentPage | undefined>(undefined)
    const read = (file: Blob | Uint8Array, { page = 1, preview = false, ...settings }: DocumentReaderOptions & { page?: number, preview?: boolean } = {}) =>
        run(async (signal) => {
            const reader = new DocumentReader({ ...options, ...settings })
            const pages = reader.read(file, { signal, page, preview })
            try {
                const result = await pages.next()
                return result.done ? undefined : result.value
            }
            finally {
                await pages.return()
            }
        })
    return { ...state, read }
}
