// @vitest-environment node
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import process from 'node:process'
import { expect, it, vi } from 'vitest'
import { decode, pixelBuffer } from '../src/node/image'
import { MAX_IMAGE_PIXELS } from '../src/types/removeBackground'

const decoder = vi.hoisted(() => ({
    metadata: vi.fn(),
    autoOrient: vi.fn().mockReturnThis(),
    toColourspace: vi.fn().mockReturnThis(),
    ensureAlpha: vi.fn().mockReturnThis(),
    raw: vi.fn().mockReturnThis(),
    toBuffer: vi.fn(),
}))
const open = vi.hoisted(() => vi.fn(() => decoder))
vi.mock('sharp', () => ({ default: Object.assign(open, { cache: vi.fn(), concurrency: vi.fn(), block: vi.fn(), unblock: vi.fn() }) }))

const input = Buffer.from([255, 216, 255])

it('loads the vision benchmark segmenter directly in Node without Vite or model weights', () => {
    execFileSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '--eval', `
        import assert from 'node:assert/strict'
        import { segment } from './src/workers/imageMatte.ts'
        const processor = { get_resize_output_image_size: () => [512, 2049] }
        const pixels = { data: new Uint8ClampedArray(4), width: 1, height: 1 }
        await assert.rejects(segment(null, processor, pixels, new AbortController().signal), { code: 'ERR_AI_IMAGE_ASPECT_RATIO' })
    `])
})

it('sends only pixel bytes when the decoder returns a subview', () => {
    const bytes = new Uint8ClampedArray([99, 1, 2, 3, 255, 88])
    expect(pixelBuffer(bytes)).toBe(bytes.buffer)
    for (const view of [bytes.subarray(1, 5), Buffer.from(bytes.buffer, 1, 4)]) {
        const result = pixelBuffer(view)
        expect([...new Uint8Array(result)]).toEqual([1, 2, 3, 255])
        expect(result).not.toBe(bytes.buffer)
    }
})

it('keeps the native pixel guard and recognizes its early metadata rejection', async () => {
    decoder.metadata.mockRejectedValueOnce(new Error('Input image exceeds pixel limit'))
    await expect(decode(input)).rejects.toMatchObject({ code: 'ERR_AI_IMAGE_LIMIT' })
    expect(open).toHaveBeenCalledWith(input, { limitInputPixels: MAX_IMAGE_PIXELS })
    expect(decoder.toBuffer).not.toHaveBeenCalled()
})

it.each(['metadata', 'pixels'])('does not blame the caller for a decoder failure at %s', async (stage) => {
    const failure = new Error('allocation failure: private details')
    if (stage === 'metadata') {
        decoder.metadata.mockRejectedValueOnce(failure)
    }
    else {
        decoder.metadata.mockResolvedValueOnce({ width: 10, height: 10, format: 'jpeg' })
        decoder.toBuffer.mockRejectedValueOnce(failure)
    }
    const result = decode(input)
    await expect(result).rejects.toMatchObject({ message: 'Image decoder failed' })
    await expect(result).rejects.not.toHaveProperty('code')
})
