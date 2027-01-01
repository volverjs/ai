export const MAX_IMAGE_BYTES = 25 * 1024 * 1024
export const MAX_IMAGE_PIXELS = 4096 * 4096
export const MAX_IMAGE_SIDE = 8192

const failures = {
    empty: ['ERR_AI_IMAGE_INVALID', 'Choose a non-empty image of at most 25 MiB'],
    decode: ['ERR_AI_IMAGE_INVALID', 'Cannot decode the image. Choose a valid, supported image.'],
    bytes: ['ERR_AI_IMAGE_LIMIT', 'Image exceeds 25 MiB'],
    scan: ['ERR_AI_IMAGE_LIMIT', 'Prepared PNG exceeds 25 MiB. Crop to a smaller page before scanning.'],
    dimensions: ['ERR_AI_IMAGE_LIMIT', 'Image exceeds 16,777,216 pixels or 8,192 pixels per side'],
    aspect: ['ERR_AI_IMAGE_ASPECT_RATIO', 'Unsupported image aspect ratio. Crop the image before processing.'],
} as const

export type ImageErrorCode = typeof failures[keyof typeof failures][0]

export class ImageInputError extends RangeError {
    readonly code: ImageErrorCode

    constructor(reason: keyof typeof failures) {
        const [code, message] = failures[reason]
        super(message)
        this.code = code
    }
}

export class InvalidImageType extends TypeError {
    readonly code = 'ERR_AI_IMAGE_INVALID'
}

export const imageType = (header: Uint8Array) => {
    const magic = String.fromCodePoint(...header.subarray(0, 12))
    if (magic.startsWith('\x89PNG\r\n\x1A\n')) {
        return 'image/png'
    }
    if (magic.startsWith('\xFF\xD8\xFF')) {
        return 'image/jpeg'
    }
    if (magic.startsWith('RIFF') && magic.slice(8) === 'WEBP') {
        return 'image/webp'
    }
    throw new InvalidImageType('Provide a PNG, JPEG or WebP image')
}

export const checkImageBytes = (size: number) => {
    if (!size || size > MAX_IMAGE_BYTES) {
        throw new ImageInputError(size ? 'bytes' : 'empty')
    }
}

export const checkImageDimensions = (width: number, height: number) => {
    if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
        throw new ImageInputError('dimensions')
    }
}
