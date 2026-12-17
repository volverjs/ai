import type { ImageProcessor, PreTrainedModel } from '@huggingface/transformers'
import type { RemoveBackgroundInitEvent, RemoveBackgroundInputEvent, RemoveBackgroundPredictEvent } from '../types'
import { AutoImageProcessor, AutoModel, RawImage } from '@huggingface/transformers'
import { modelInfo } from '../models'
import { RemoveBackgroundAction, WorkerStatus } from '../types'
import { loadOptions, reportProgress } from './runtime'

let model: PreTrainedModel
let processor: ImageProcessor
let target: OffscreenCanvas | undefined
let latestRenderKey: string | undefined
const active = new Set<string>()

const init = async (options: RemoveBackgroundInitEvent) => {
    if (options.canvas) {
        target = options.canvas
    }

    const id = options.options.model ?? 'Xenova/modnet'
    if (modelInfo(id)?.task !== 'background-removal') {
        throw new TypeError('Unknown background removal model')
    }
    const runtime = await loadOptions(id, options.options)
    processor = await AutoImageProcessor.from_pretrained(id, { revision: runtime.revision })
    model = await AutoModel.from_pretrained(id, {
        ...runtime,
        progress_callback: reportProgress,
    })

    postMessage({ status: WorkerStatus.Ready })
}

const predict = async ({ url, config, key, render = true }: RemoveBackgroundPredictEvent) => {
    active.add(key)
    if (render && target) {
        latestRenderKey = key
    }
    const image = await RawImage.fromURL(url)
    if (!active.has(key)) {
        return
    }
    const { pixel_values } = await processor(image)
    if (!active.has(key)) {
        return
    }
    const { inputNames, outputNames } = model.sessions.model
    const result = await model({ [inputNames[0]]: pixel_values })
    if (!active.has(key)) {
        return
    }
    const alpha = result[outputNames[0]][0]
    const mask = await RawImage.fromTensor(alpha.mul(255).to('uint8')).resize(image.width, image.height)
    // In-flight GPU work cannot be interrupted. Do not paint a cancelled prediction.
    if (!active.has(key)) {
        return
    }
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(image.toCanvas(), 0, 0)

    const pixelData = ctx.getImageData(0, 0, image.width, image.height)
    for (let i = 0; i < mask.data.length; ++i) {
        pixelData.data[4 * i + 3] = mask.data[i]
    }
    ctx.putImageData(pixelData, 0, 0)
    const outputBlob = await canvas.convertToBlob(config)
    if (!active.has(key)) {
        return
    }
    // Return every successful blob, but only the latest render may paint the target.
    if (target && latestRenderKey === key) {
        target.width = image.width
        target.height = image.height
        target.getContext('2d')!.drawImage(canvas, 0, 0)
    }
    postMessage({ status: WorkerStatus.Result, output: outputBlob, key })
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
