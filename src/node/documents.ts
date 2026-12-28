import type { ReaderOptions } from '../documents/stream.js'
import { fork } from 'node:child_process'
import { join, resolve } from 'node:path'
import { isUint8Array } from 'node:util/types'
import { copyPdf, DocumentError, PageReader } from '../documents/stream.js'

export { pdfAsset } from '../documents/asset.js'
export { type DocumentField, extractDocumentFields, type FieldKind, type FieldOptions, type FieldRequest, reviewDocumentField } from '../documents/fields.js'
export { type DocumentPassage, type PassageOptions, type PassageRequest, splitDocumentPage } from '../documents/passages.js'
export { type DocumentBlock, DocumentError, type DocumentPage, type DocumentRequest, MAX_PDF_BYTES, MAX_PDF_PAGES } from '../documents/stream.js'
export type DocumentReaderOptions = ReaderOptions & { modelPath?: string }

export class DocumentReader extends PageReader<Uint8Array> {
    constructor({ modelPath = './models', ...options }: DocumentReaderOptions = {}) {
        if (typeof modelPath !== 'string' || !modelPath.trim() || modelPath.includes('\0') || /^\w+:\/\//u.test(modelPath)) {
            throw new TypeError('Provide a trusted local model directory')
        }
        super(options, (receive, fail) => {
            const child = fork(join(import.meta.dirname, 'pdf.js'), [], {
                execArgv: [],
                serialization: 'advanced',
                stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
            })
            const closed = new Promise<void>(resolve => child.once('close', () => resolve()))
            child.on('message', receive).on('error', fail).once('disconnect', fail).once('exit', fail)
            return {
                send: message => child.send(message, (error) => {
                    if (error) {
                        fail()
                    }
                }),
                close: () => {
                    if (child.exitCode === null && child.signalCode === null) {
                        child.kill('SIGKILL')
                    }
                    return closed
                },
            }
        }, resolve(modelPath))
    }

    protected snapshot(input: Uint8Array) {
        if (!isUint8Array(input)) {
            throw new DocumentError('input')
        }
        return copyPdf(input)
    }
}
