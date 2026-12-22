import type { ImageProcessor, PreTrainedModel, Tensor } from '@huggingface/transformers'
import { RawImage } from '@huggingface/transformers'

type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>

// Map pixel centers into the unpadded part of the tensor, without allocating a full-size mask.
export const applyMatte = (pixels: Pixels, tensor: Pick<Tensor, 'data' | 'dims'>, crop?: [number, number]) => {
    const { dims, data } = tensor
    const [batch, channels, rows, stride] = dims
    const [height, width] = crop ?? [rows, stride]
    if (dims.length !== 4 || batch !== 1 || channels !== 1 || !(data instanceof Float32Array)
        || data.length !== rows * stride || width < 1 || height < 1 || width > stride || height > rows) {
        throw new RangeError('Unexpected foreground mask')
    }
    const scaleX = width / pixels.width
    const scaleY = height / pixels.height
    for (let y = 0, offset = 3; y < pixels.height; y++) {
        const v = Math.max(0, (y + 0.5) * scaleY - 0.5)
        const top = Math.floor(v)
        const bottom = Math.min(top + 1, height - 1)
        const dy = v - top
        for (let x = 0; x < pixels.width; x++, offset += 4) {
            const u = Math.max(0, (x + 0.5) * scaleX - 0.5)
            const left = Math.floor(u)
            const right = Math.min(left + 1, width - 1)
            const dx = u - left
            const a = data[top * stride + left] * (1 - dx) + data[top * stride + right] * dx
            const b = data[bottom * stride + left] * (1 - dx) + data[bottom * stride + right] * dx
            const alpha = a * (1 - dy) + b * dy
            if (!Number.isFinite(alpha)) {
                throw new RangeError('Non-finite foreground mask')
            }
            pixels.data[offset] *= Math.min(1, Math.max(0, alpha))
        }
    }
}

export const segment = async (model: PreTrainedModel, processor: ImageProcessor, pixels: Pixels, signal: AbortSignal) => {
    // RawImage.rgb() replaces its buffer in place. The original ImageData retains the source alpha.
    const image = new RawImage(pixels.data, pixels.width, pixels.height, 4)
    const size = processor.get_resize_output_image_size(image, processor.size)
    // MODNet scales the short edge to 512, even for an input only one pixel high.
    if (size.some(side => !Number.isInteger(side) || side < 1 || side > 2048)) {
        throw new RangeError('Unsupported image aspect ratio. Crop the image before processing.')
    }
    const { pixel_values, reshaped_input_sizes } = await processor(image)
    const { inputNames, outputNames } = model.sessions.model
    let result: Record<string, Tensor> = {}
    try {
        signal.throwIfAborted()
        result = await model({ [inputNames[0]]: pixel_values })
        signal.throwIfAborted()
        applyMatte(pixels, result[outputNames[0]], processor.do_pad ? reshaped_input_sizes[0] : undefined)
    }
    finally {
        pixel_values.dispose()
        // U²-Netp returns seven tensors, only the first of which is used.
        for (const tensor of Object.values(result)) {
            tensor.dispose()
        }
    }
}
