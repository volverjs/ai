import { Florence2ForConditionalGeneration, Florence2Processor, RawImage, Tensor } from '@huggingface/transformers'
import { configureModelSource } from '~/workers/runtime'

async function imageToText(url: string) {
    const modelId = 'onnx-community/Florence-2-base-ft'
    const revision = 'e88a44eaf3791a35eae0c5a47b3dbcd36e67eb6f'
    if (!await globalThis.navigator.gpu?.requestAdapter()) {
        throw new Error('WebGPU unavailable')
    }
    configureModelSource(revision)
    const processor = await Florence2Processor.from_pretrained(modelId, { revision })
    if (!(processor instanceof Florence2Processor) || !processor.tokenizer) {
        throw new Error('Florence processor unavailable')
    }
    const image = await RawImage.fromURL(url)
    const task = '<DETAILED_CAPTION>'
    const inputs = await processor(image, task)
    const model = await Florence2ForConditionalGeneration.from_pretrained(modelId, { revision, dtype: 'fp32', device: 'webgpu' })
    const ids = await model.generate({ ...inputs, max_new_tokens: 100 })
    if (!(ids instanceof Tensor)) {
        throw new TypeError('Unexpected Florence model output')
    }
    const text = processor.tokenizer.batch_decode(ids, { skip_special_tokens: false })[0]
    const caption = processor.post_process_generation(text, task, image.size)[task]
    if (typeof caption !== 'string') {
        throw new TypeError('Expected a text caption')
    }
    return caption
}

addEventListener('message', async ({ data }: MessageEvent<string>) => {
    try {
        postMessage(await imageToText(data))
    }
    catch {
        postMessage(null)
    }
})
