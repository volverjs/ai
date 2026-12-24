import type { ImageProcessor, PreTrainedModel } from '@huggingface/transformers'
import type { RemoveBackgroundInitEvent, RemoveBackgroundInputEvent, RemoveBackgroundPredictEvent } from '../types'
import { AutoImageProcessor, AutoModel } from '@huggingface/transformers'
import { checkImageBytes, ImageInputError, MAX_IMAGE_BYTES } from '../imageErrors'
import { modelInfo } from '../models'
import { RemoveBackgroundAction, WorkerStatus } from '../types'
import { createImageQueue, decodeImage } from './image'
import { segment } from './imageMatte'
import { refineMatte, sourceAlpha } from './refineEdges'
import { loadOptions, reportError, reportProgress } from './runtime'

let model: PreTrainedModel
let processor: ImageProcessor

const init = async (options: RemoveBackgroundInitEvent) => {
    const id = options.options.model ?? 'Xenova/modnet'
    if (modelInfo(id)?.task !== 'background-removal') {
        throw new TypeError('Unknown background removal model')
    }
    const runtime = await loadOptions(id, options.options)
    processor = await AutoImageProcessor.from_pretrained(id, { revision: runtime.revision })
    model = await AutoModel.from_pretrained(id, {
        ...runtime,
        // WebGPU's automatic layout can introduce holes in MODNet's foreground.
        session_options: id === 'Xenova/modnet' && runtime.device === 'webgpu'
            ? { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] }
            : undefined,
        progress_callback: reportProgress,
    })

    postMessage({ status: WorkerStatus.Ready })
}

const fetchFailure = (): never => {
    // Fetch and stream errors may include the full URL, including credentials or query parameters.
    throw new Error('Cannot fetch image')
}

const readImage = async (url: string, signal: AbortSignal) => {
    const response = await fetch(url, { signal }).catch(fetchFailure)
    if (!response.ok) {
        void response.body?.cancel().catch(() => undefined)
        throw new Error(`Cannot read image (HTTP ${response.status})`)
    }
    if (!response.body) {
        throw new ImageInputError('empty')
    }
    // Content-Length may be missing or may describe compressed bytes.
    const reader = response.body.getReader()
    const chunks: BlobPart[] = []
    let size = 0
    while (true) {
        const { done, value } = await reader.read().catch(fetchFailure)
        if (done) {
            break
        }
        size += value.byteLength
        if (size > MAX_IMAGE_BYTES) {
            void reader.cancel().catch(() => undefined)
            throw new ImageInputError('bytes')
        }
        chunks.push(value)
    }
    signal.throwIfAborted()
    checkImageBytes(size)
    return new Blob(chunks, { type: response.headers.get('content-type') ?? '' })
}

const predict = async ({ url, config, key, render }: RemoveBackgroundPredictEvent, signal: AbortSignal) => {
    const { canvas, context } = await decodeImage(await readImage(url, signal), signal)
    try {
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
        const { refineEdges, ...encoding } = config ?? {}
        const alpha = refineEdges ? sourceAlpha(pixels.data) : undefined
        await segment(model, processor, pixels, signal)
        if (alpha) {
            await refineMatte(pixels, alpha, signal)
        }
        signal.throwIfAborted()
        context.putImageData(pixels, 0, 0)
        const output = await canvas.convertToBlob(encoding)
        signal.throwIfAborted()
        // The owner checks cancellation at commit time, even if a cancel message is still in transit.
        const result = { status: WorkerStatus.Result, output, key }
        if (render) {
            postMessage({ ...result, pixels }, { transfer: [pixels.data.buffer] })
        }
        else {
            postMessage(result)
        }
    }
    finally {
        canvas.width = 0
    }
}

const queue = createImageQueue(predict)

addEventListener('message', ({ data }: MessageEvent<RemoveBackgroundInputEvent>) => {
    if (data.action === 'cancel') {
        queue.cancel(data.key)
    }
    else if (data.action === RemoveBackgroundAction.Predict) {
        queue.add(data)
    }
    else {
        void init(data).catch(error => reportError(error, 'Cannot load background removal model'))
    }
})
