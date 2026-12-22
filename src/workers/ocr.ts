import type { OcrInputEvent } from '../types'
import { WorkerStatus } from '../types'
import { reportError } from './common'
import { createImageQueue, decodeImage } from './image'
import { loadOcr, readText } from './ocrEngine'

type Job = Extract<OcrInputEvent, { action: 'recognize' }>
let engine: Awaited<ReturnType<typeof loadOcr>>

const queue = createImageQueue(async ({ image, layout, rotation, key }: Job, signal) => {
    const { canvas, context } = await decodeImage(image, signal, { background: 'white', rotation })
    let pixels: ImageData
    try {
        pixels = context.getImageData(0, 0, canvas.width, canvas.height)
    }
    finally {
        canvas.width = 0
    }
    signal.throwIfAborted()
    const output = readText(engine, pixels, layout)
    // Recognition is synchronous. Give queued cancellations a turn before publishing the result.
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
    postMessage({ status: WorkerStatus.Result, key, output: { ...output, rotation } })
})

addEventListener('message', async ({ data }: MessageEvent<OcrInputEvent>) => {
    if (data.action === 'cancel') {
        queue.cancel(data.key)
    }
    else if (data.action === 'recognize') {
        queue.add(data)
    }
    else {
        try {
            engine = await loadOcr(data.options)
            postMessage({ status: WorkerStatus.Ready })
        }
        catch (error) {
            reportError(error, 'Cannot initialize OCR')
        }
    }
})
