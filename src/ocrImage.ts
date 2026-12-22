import type { OcrRotation } from './types'
import { MAX_IMAGE_BYTES } from './types'

export const validateOcrImage = (image: Blob, rotation: OcrRotation) => {
    if (!(image instanceof Blob) || !['image/png', 'image/jpeg', 'image/webp'].includes(image.type)) {
        throw new TypeError('Provide a PNG, JPEG or WebP file or blob')
    }
    if (!image.size || image.size > MAX_IMAGE_BYTES) {
        throw new RangeError('Choose a non-empty image of at most 25 MiB')
    }
    if (![0, 90, 180, 270].includes(rotation)) {
        throw new RangeError('Choose a clockwise rotation of 0, 90, 180 or 270 degrees')
    }
}
