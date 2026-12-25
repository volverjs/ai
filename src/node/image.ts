import type { Buffer } from 'node:buffer'
import type { OcrRotation } from '../types/ocr.js'
import { availableParallelism } from 'node:os'
import sharp from 'sharp'
import { checkImageDimensions, ImageInputError, MAX_IMAGE_PIXELS } from '../imageErrors.js'

// These settings are process-wide. Only dedicated image children may load this module.
sharp.cache(false)
sharp.concurrency(Math.min(4, availableParallelism()))
sharp.block({ operation: ['VipsForeignLoad'] })
sharp.unblock({ operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'] })

// Advanced IPC can deserialize a Buffer as a view into a larger message. Send an exact ArrayBuffer instead.
export const pixelBuffer = (data: Uint8ClampedArray | Uint8Array) =>
    data.buffer instanceof ArrayBuffer && data.byteLength === data.buffer.byteLength ? data.buffer : new Uint8Array(data).buffer

const isAnimatedPng = (input: Buffer) => {
    // libvips can report just one page for APNG. The animation control chunk precedes IDAT.
    for (let offset = 8; offset + 12 <= input.length; offset += 12 + input.readUInt32BE(offset)) {
        const type = input.toString('latin1', offset + 4, offset + 8)
        if (type === 'acTL') {
            return true
        }
        if (type === 'IDAT') {
            break
        }
    }
    return false
}

const decodeFailure = (error: unknown): never => {
    // Sharp 0.35 exposes no error codes, even for the pixel guard in metadata().
    const message = error instanceof Error ? error.message : ''
    if (message === 'Input image exceeds pixel limit') {
        throw new ImageInputError('dimensions')
    }
    if (message === 'Input buffer contains unsupported image format' || message.startsWith('Input buffer has corrupt header:')
        || message.startsWith('vipspng: libpng read error') || message.startsWith('VipsJpeg: premature end of JPEG image')) {
        throw new ImageInputError('decode')
    }
    throw new Error('Image decoder failed')
}

export const decode = async (input: Buffer, documentRotation?: OcrRotation) => {
    const image = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS })
    const { width, height, format, pages = 1, loop, delay } = await image.metadata().catch(decodeFailure)
    // WebP can contain an animation with just one frame, including a zero loop count.
    const animated = format === 'webp' && (loop !== undefined || delay !== undefined)
    if (!['png', 'jpeg', 'webp'].includes(format) || pages !== 1 || animated || (format === 'png' && isAnimatedPng(input))) {
        throw new ImageInputError('decode')
    }
    checkImageDimensions(width, height)
    image.autoOrient().toColourspace('srgb')
    if (documentRotation !== undefined) {
        image.rotate(documentRotation).flatten({ background: 'white' })
    }
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true }).catch(decodeFailure)
    if (info.channels !== 4 || data.byteLength !== info.width * info.height * 4) {
        throw new Error('Expected RGBA pixels')
    }
    return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height }
}
