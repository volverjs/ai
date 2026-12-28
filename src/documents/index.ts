import type { PageReply, ReaderOptions } from './stream.js'
import { assetRoot } from '../assetRoot.js'
import { waitForMedia } from '../media.js'
import PdfWorker from '../workers/pdf?worker'
import { copyPdf, DocumentError, MAX_PDF_BYTES, PageReader } from './stream.js'

export { pdfAsset } from './asset.js'
export { type DocumentField, extractDocumentFields, type FieldKind, type FieldOptions, type FieldRequest, reviewDocumentField } from './fields.js'
export { type DocumentPassage, type PassageOptions, type PassageRequest, splitDocumentPage } from './passages.js'
export { type DocumentBlock, DocumentError, type DocumentPage, type DocumentRequest, MAX_PDF_BYTES, MAX_PDF_PAGES } from './stream.js'
export type DocumentReaderOptions = ReaderOptions & { assetBaseUrl?: string }

export class DocumentReader extends PageReader<Blob | Uint8Array> {
    constructor({ assetBaseUrl, ...options }: DocumentReaderOptions = {}) {
        super(options, (receive, fail) => {
            const worker = new PdfWorker()
            worker.onmessage = ({ data }: MessageEvent<PageReply>) => {
                if ('result' in data || 'error' in data) {
                    receive(data)
                }
            }
            worker.onerror = fail
            worker.onmessageerror = fail
            return {
                send: message => worker.postMessage(message, message.open ? [message.open.bytes.buffer as ArrayBuffer] : []),
                close: () => worker.terminate(),
            }
        }, assetBaseUrl === undefined ? undefined : assetRoot(assetBaseUrl))
    }

    protected async snapshot(source: Blob | Uint8Array, signal: AbortSignal) {
        if (source instanceof Blob && source.size <= MAX_PDF_BYTES) {
            try {
                return new Uint8Array(await waitForMedia(source.arrayBuffer(), signal))
            }
            catch {
                signal.throwIfAborted()
                throw new DocumentError('input')
            }
        }
        if (source instanceof Uint8Array) {
            return copyPdf(source)
        }
        throw new DocumentError('input')
    }
}
