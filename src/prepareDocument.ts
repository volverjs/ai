import type { DocumentCorners } from './documentGeometry'
import type { OcrRotation } from './types'
import { fullPage, validateCorners } from './documentGeometry'
import { waitForMedia } from './media'
import { validateOcrImage } from './ocrImage'
import { WorkerStatus } from './types'
import ScanWorker from './workers/documentScan?worker'

export type { DocumentCorners, DocumentPoint } from './documentGeometry'
export type DocumentOptions = {
    corners?: DocumentCorners
    rotation?: OcrRotation
    enhance?: boolean
    signal?: AbortSignal
}

export type DocumentScanRequest = Required<Omit<DocumentOptions, 'signal'>> & { image: Blob }

export const prepareDocument = async (image: Blob, { corners = fullPage, rotation = 0, enhance = false, signal }: DocumentOptions = {}) => {
    signal?.throwIfAborted()
    validateOcrImage(image, rotation)
    validateCorners(corners)
    // Reactive proxies and unrelated properties cannot cross the worker boundary.
    const point = ({ x, y }: DocumentCorners[number]) => ({ x, y })
    const points: DocumentCorners = [point(corners[0]), point(corners[1]), point(corners[2]), point(corners[3])]
    const worker = new ScanWorker()
    try {
        const pending = new Promise<Blob>((resolve, reject) => {
            worker.addEventListener('message', ({ data }) => {
                if (data.status === WorkerStatus.Result) {
                    resolve(data.output)
                }
                else {
                    reject(data.code ? Object.assign(data.error, { code: data.code }) : data.error)
                }
            })
            worker.addEventListener('error', event => reject(event.error ?? new Error('Document preparation failed')))
            worker.addEventListener('messageerror', () => reject(new Error('Cannot read prepared image')))
            worker.postMessage({ image, corners: points, rotation, enhance } satisfies DocumentScanRequest)
        })
        const output = await (signal ? waitForMedia(pending, signal) : pending)
        signal?.throwIfAborted()
        return output
    }
    finally {
        worker.terminate()
    }
}
