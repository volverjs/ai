import type { DocumentScanRequest } from '../prepareDocument'
import { ImageInputError, MAX_IMAGE_BYTES } from '../imageErrors'
import { WorkerStatus } from '../types'
import { decodeImage, reportImageError } from './image'
import { rectifyDocument } from './rectifyDocument'

addEventListener('message', async ({ data }: MessageEvent<DocumentScanRequest>) => {
    try {
        const { image, corners, rotation, enhance } = data
        const { canvas, context } = await decodeImage(image, new AbortController().signal, { background: 'white', rotation })
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        canvas.width = 0
        const page = rectifyDocument(pixels, corners, enhance)
        canvas.width = page.width
        canvas.height = page.height
        context.putImageData(new ImageData(page.data, page.width, page.height), 0, 0)
        const output = await canvas.convertToBlob({ type: 'image/png' })
        if (!output.size) {
            throw new Error('Cannot encode the prepared image')
        }
        if (output.size > MAX_IMAGE_BYTES) {
            throw new ImageInputError('scan')
        }
        postMessage({ status: WorkerStatus.Result, output })
    }
    catch (error) {
        reportImageError(error, 'Document preparation failed')
    }
})
