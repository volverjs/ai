import type { Buffer } from 'node:buffer'
import type { OcrRotation } from '../types/ocr.js'
import { availableParallelism } from 'node:os'
import sharp from 'sharp'
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '../types/removeBackground.js'

// These settings are process-wide. Only dedicated image children may load this module.
sharp.cache(false)
sharp.concurrency(Math.min(4, availableParallelism()))
sharp.block({ operation: ['VipsForeignLoad'] })
sharp.unblock({ operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer'] })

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

export const decode = async (input: Buffer, documentRotation?: OcrRotation) => {
    const image = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS })
    const { width, height, format, pages = 1, loop, delay } = await image.metadata()
    // WebP can contain an animation with just one frame, including a zero loop count.
    const animated = format === 'webp' && (loop !== undefined || delay !== undefined)
    if (!['png', 'jpeg', 'webp'].includes(format) || pages !== 1 || animated || (format === 'png' && isAnimatedPng(input))
        || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
        throw new RangeError('Unsupported image')
    }
    image.autoOrient().toColourspace('srgb')
    if (documentRotation !== undefined) {
        image.rotate(documentRotation).flatten({ background: 'white' })
    }
    const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    if (info.channels !== 4 || data.byteLength !== info.width * info.height * 4) {
        throw new Error('Expected RGBA pixels')
    }
    return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height }
}
