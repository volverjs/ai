import type { OcrRotation } from './types'
import { checkImageBytes, InvalidImageType } from './imageErrors'

export const validateOcrImage = (image: Blob, rotation: OcrRotation) => {
    if (!(image instanceof Blob) || !['image/png', 'image/jpeg', 'image/webp'].includes(image.type)) {
        throw new InvalidImageType('Provide a PNG, JPEG or WebP file or blob')
    }
    checkImageBytes(image.size)
    if (![0, 90, 180, 270].includes(rotation)) {
        throw new RangeError('Choose a clockwise rotation of 0, 90, 180 or 270 degrees')
    }
}
