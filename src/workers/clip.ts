import type { PretrainedModelOptions } from '@huggingface/transformers'
import type { ClipTower } from '../models.js'
import { AutoTokenizer, CLIPTextModelWithProjection, CLIPVisionModelWithProjection, Tensor } from '@huggingface/transformers'
import { MAX_IMAGE_PIXELS } from '../imageErrors.js'
import { unitVector } from '../searchVectors.js'
import { ClipTokenLimit, dimensions, imageMatte } from '../visual.js'

export type Pixels = { data: Uint8ClampedArray, width: number, height: number }
const side = 224
const mean = [0.48145466, 0.4578275, 0.40821073]
const deviation = [0.26862954, 0.26130258, 0.27577711]

// Keep the crop, antialiasing and alpha treatment independent of the platform decoder.
const samples = (size: number, length: number) => {
    // Odd pixels are cropped or padded on the right/bottom, as in an explicit square.
    const offset = Math.trunc((length - size) / 2)
    const ratio = size / side
    const radius = Math.max(1, ratio)
    return Array.from({ length: side }, (_, i) => {
        const center = (i + 0.5) * ratio - 0.5
        const first = Math.max(0, Math.ceil(center - radius))
        const last = Math.min(size - 1, Math.floor(center + radius))
        const weights = Array.from({ length: last - first + 1 }, (_, j) => 1 - Math.abs(first + j - center) / radius)
        const total = weights.reduce((sum, weight) => sum + weight, 0)
        const start = offset + first
        const outside = start >= length || start + weights.length <= 0
        return { start, weights: weights.map(weight => weight / total), outside }
    })
}

type Sample = ReturnType<typeof samples>[number]
const plane = side * side

const samplePixel = ({ data, width, height }: Pixels, row: Sample, column: Sample, output: Float32Array, index: number, margin?: Uint8ClampedArray) => {
    // Preserve the Float32 accumulation order of an explicitly padded bitmap for quantized inference.
    for (let dy = 0; dy < row.weights.length; dy++) {
        const sy = row.start + dy
        for (let dx = 0; dx < column.weights.length; dx++) {
            const sx = column.start + dx
            const outside = margin && (sy < 0 || sy >= height || sx < 0 || sx >= width)
            const pixels = outside ? margin : data
            const p = outside ? 0 : (sy * width + sx) * 4
            const weight = row.weights[dy] * column.weights[dx] * pixels[p + 3] / (255 * 255)
            for (let c = 0; c < 3; c++) {
                output[c * plane + index] += (pixels[p + c] - imageMatte) * weight
            }
        }
    }
    for (let c = 0; c < 3; c++) {
        const i = c * plane + index
        output[i] = (imageMatte / 255 + output[i] - mean[c]) / deviation[c]
    }
}

export const clipPixels = (image: Pixels, padding?: string) => {
    const { width, height } = image
    const size = padding ? Math.max(width, height) : Math.min(width, height)
    const margin = padding ? Uint8ClampedArray.of(...[1, 3, 5].map(i => Number.parseInt(padding.slice(i, i + 2), 16)), 255) : undefined
    const columns = samples(size, width)
    const rows = samples(size, height)
    const output = new Float32Array(plane * 3)
    for (const [y, row] of rows.entries()) {
        for (const [x, column] of columns.entries()) {
            const index = y * side + x
            // A legal panorama can exceed the pixel budget when squared. Skip wholly empty kernels in that case.
            if (margin && size * size > MAX_IMAGE_PIXELS && (row.outside || column.outside)) {
                for (let c = 0; c < 3; c++) {
                    output[c * plane + index] = (margin[c] / 255 - mean[c]) / deviation[c]
                }
                continue
            }
            samplePixel(image, row, column, output, index, margin)
        }
    }
    return output
}

const projected = (tensor: Tensor) => {
    try {
        if (tensor.dims.length !== 2 || tensor.dims[0] !== 1 || tensor.dims[1] !== dimensions || !(tensor.data instanceof Float32Array)) {
            throw new TypeError('Unexpected CLIP projection')
        }
        return unitVector(tensor.data, dimensions)
    }
    finally {
        tensor.dispose()
    }
}

export const loadClip = async (tower: ClipTower, path: string, options: PretrainedModelOptions) => {
    if (tower === 'clip-text') {
        const tokenizer = await AutoTokenizer.from_pretrained(path, options)
        const model = await CLIPTextModelWithProjection.from_pretrained(path, options)
        return async (input: Pixels | string) => {
            if (typeof input !== 'string') {
                throw new TypeError('Expected text')
            }
            const tokens = tokenizer(input, { truncation: false })
            try {
                if (tokens.input_ids.dims[1] > 77) {
                    throw new ClipTokenLimit()
                }
                return projected((await model(tokens)).text_embeds)
            }
            finally {
                for (const tensor of Object.values(tokens)) {
                    tensor.dispose()
                }
            }
        }
    }
    const model = await CLIPVisionModelWithProjection.from_pretrained(path, options)
    return async (input: Pixels | string, padding?: string) => {
        if (typeof input === 'string') {
            throw new TypeError('Expected image pixels')
        }
        const pixels = new Tensor('float32', clipPixels(input, padding), [1, 3, side, side])
        try {
            return projected((await model({ pixel_values: pixels })).image_embeds)
        }
        finally {
            pixels.dispose()
        }
    }
}
