import type { PageCommand } from '../documents/stream'
import { pdfAsset } from '../documents/asset'
import { createParser } from '../documents/engine'
import { loadOcr } from './ocrEngine'

const parse = createParser(async (root) => {
    const response = await fetch(root ? root + pdfAsset.file : pdfAsset.url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        integrity: pdfAsset.integrity,
    })
    const binary = await response.arrayBuffer()
    if (!response.ok || binary.byteLength !== pdfAsset.bytes) {
        throw new Error('Invalid PDFium binary')
    }
    return binary
}, (language, root) => loadOcr({ language, assetBaseUrl: root && `${root}ocr/` }))

addEventListener('message', async ({ data }: MessageEvent<PageCommand>) => {
    const reply = await parse(data)
    const preview = 'result' in reply && reply.result.preview
    postMessage(reply, { transfer: preview ? [preview.buffer] : [] })
})
