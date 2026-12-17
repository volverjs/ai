import type { ImageProcessor, PreTrainedModel } from '@huggingface/transformers'
import type { RemoveBackgroundInitEvent, RemoveBackgroundInputEvent, RemoveBackgroundPredictEvent } from '../types'
import { AutoImageProcessor, AutoModel, RawImage } from '@huggingface/transformers'
import { modelInfo } from '../models'
import { RemoveBackgroundAction, WorkerStatus } from '../types'
import { loadOptions, reportProgress } from './runtime'

let model: PreTrainedModel
let processor: ImageProcessor
const active = new Set<string>()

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

const predict = async ({ url, config, key, render }: RemoveBackgroundPredictEvent) => {
    active.add(key)
    const image = await RawImage.fromURL(url)
    if (!active.has(key)) {
        return
    }
    // The processor converts its input to RGB in place. Keep the original RGBA for compositing.
    const { pixel_values, reshaped_input_sizes } = await processor(image.clone())
    if (!active.has(key)) {
        return
    }
    const { inputNames, outputNames } = model.sessions.model
    const result = await model({ [inputNames[0]]: pixel_values })
    if (!active.has(key)) {
        return
    }
    const alpha = result[outputNames[0]][0]
    let matte = RawImage.fromTensor(alpha.mul(255).to('uint8'))
    if (processor.do_pad) {
        // U²-Netp adds padding on the right and bottom. RawImage.crop includes both endpoints.
        const [height, width] = reshaped_input_sizes[0]
        matte = await matte.crop([0, 0, width - 1, height - 1])
    }
    const mask = await matte.resize(image.width, image.height)
    // In-flight GPU work cannot be interrupted. Do not paint a cancelled prediction.
    if (!active.has(key)) {
        return
    }
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(image.toCanvas(), 0, 0)

    const pixelData = ctx.getImageData(0, 0, image.width, image.height)
    for (let i = 0; i < mask.data.length; ++i) {
        // A mask must not make already transparent source pixels opaque.
        pixelData.data[4 * i + 3] *= mask.data[i] / 255
    }
    ctx.putImageData(pixelData, 0, 0)
    const outputBlob = await canvas.convertToBlob(config)
    if (!active.has(key)) {
        return
    }
    // The owner checks cancellation at commit time, even if a cancel message is still in transit.
    const resultEvent = { status: WorkerStatus.Result, output: outputBlob, key }
    if (render) {
        postMessage({ ...resultEvent, pixels: pixelData }, { transfer: [pixelData.data.buffer] })
    }
    else {
        postMessage(resultEvent)
    }
}

addEventListener('message', async ({ data }: MessageEvent<RemoveBackgroundInputEvent>) => {
    if (data.action === 'cancel') {
        active.delete(data.key)
        return
    }
    try {
        if (data.action === RemoveBackgroundAction.Init) {
            await init(data)
        }
        else {
            await predict(data)
        }
    }
    catch (error) {
        postMessage({
            status: WorkerStatus.Error,
            error,
            key: data.action === RemoveBackgroundAction.Predict ? data.key : undefined,
        })
    }
    finally {
        if (data.action === RemoveBackgroundAction.Predict) {
            active.delete(data.key)
        }
    }
})
