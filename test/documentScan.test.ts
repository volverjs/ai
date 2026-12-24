import type { DocumentCorners } from '../src'
import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { MAX_IMAGE_BYTES, prepareDocument, WorkerStatus } from '../src'
import { fullPage, scanSize } from '../src/documentGeometry'
import { decodeImage } from '../src/workers/image'
import { rectifyDocument } from '../src/workers/rectifyDocument'
import { captureWorkers } from './controlledWorker'

const image = new Blob(['image'], { type: 'image/png' })
const grid = (width = 8, height = 6) => {
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            data.set([x, y, 80 + x, 255], (y * width + x) * 4)
        }
    }
    return { width, height, data }
}

afterEach(() => vi.unstubAllGlobals())

it.each([0, 90, 180, 270] as const)('uses the oriented canvas dimensions for a %i degree scan', async (rotation) => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 800, height: 480, close }))
    const context = { fillRect: vi.fn(), translate: vi.fn(), rotate: vi.fn(), drawImage: vi.fn() }
    vi.stubGlobal('OffscreenCanvas', class {
        constructor(public width: number, public height: number) {}
        getContext = () => context
    })
    const { canvas } = await decodeImage(image, new AbortController().signal, { background: 'white', rotation })
    const expected = rotation === 90 || rotation === 270 ? [480, 800] : [800, 480]
    expect([canvas.width, canvas.height]).toEqual(expected)
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, ...expected)
    expect(close).toHaveBeenCalledOnce()
})

it('identifies an oversized prepared PNG rather than blaming the uploaded file', async () => {
    // The scan worker needs its own postMessage binding, not the decoder imported by the rotation tests.
    vi.resetModules()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 8, height: 6, close: vi.fn() }))
    vi.stubGlobal('ImageData', class {})
    vi.stubGlobal('OffscreenCanvas', class {
        constructor(public width: number, public height: number) {}
        getContext = () => ({ fillRect: vi.fn(), drawImage: vi.fn(), getImageData: () => grid(), putImageData: vi.fn() })
        convertToBlob = async () => ({ size: MAX_IMAGE_BYTES + 1 })
    })
    await expect(prepareDocument(image)).rejects.toMatchObject({
        code: 'ERR_AI_IMAGE_LIMIT',
        message: 'Prepared PNG exceeds 25 MiB. Crop to a smaller page before scanning.',
    })
})

it('preserves pixel centers, exact dimensions and RGB at the edges of an unmodified page', () => {
    const photo = grid()
    const page = rectifyDocument(photo, fullPage, false)
    expect(page).toEqual(photo)
    expect(page.data).not.toBe(photo.data)
})

it('crops without accidentally including an extra row or column', () => {
    const page = rectifyDocument(grid(), [{ x: 0.25, y: 1 / 6 }, { x: 0.75, y: 1 / 6 }, { x: 0.75, y: 5 / 6 }, { x: 0.25, y: 5 / 6 }], false)
    expect([page.width, page.height]).toEqual([4, 4])
    expect([...page.data.slice(0, 4)]).toEqual([2, 1, 82, 255])
    expect([...page.data.slice(-4)]).toEqual([5, 4, 85, 255])
})

it('straightens a trapezoid using projective rather than affine interpolation', () => {
    const page = rectifyDocument(grid(200, 200), [{ x: 0.25, y: 0 }, { x: 0.75, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], false)
    expect(page.width).toBe(200)
    const center = 4 * (Math.floor(page.height / 2) * page.width + 100)
    expect(page.data[center]).toBe(100)
    const v = (Math.floor(page.height / 2) + 0.5) / page.height
    expect(page.data[center + 1]).toBe(Math.round(200 * v / (2 - v) - 0.5))
    expect(page.data[0]).toBe(50)
    expect(page.data.at(-4)).toBe(199)
})

it('stretches low contrast in grayscale without amplifying blank-page noise', () => {
    const input = grid()
    const fill = (low: number, high: number) => {
        for (let i = 0; i < input.data.length; i += 4) {
            input.data.fill(i % 8 ? low : high, i, i + 3)
        }
        return rectifyDocument(input, fullPage, true).data
    }
    expect([...fill(150, 195).slice(0, 8)]).toEqual([255, 255, 255, 255, 0, 0, 0, 255])
    expect([...fill(148, 150).slice(0, 8)]).toEqual([150, 150, 150, 255, 148, 148, 148, 255])
    expect([...fill(0, 0).slice(0, 4)]).toEqual([0, 0, 0, 255])
})

it.each([[8192, 800], [2048, 4096], [4096, 4096], [120, 100]])('bounds a %i by %i scan without upscaling it', (w, h) => {
    const { width, height } = scanSize(w, h)
    expect(width * height).toBeLessThanOrEqual(4000000)
    expect(width).toBeLessThanOrEqual(Math.min(w, 2560))
    expect(height).toBeLessThanOrEqual(Math.min(h, 2560))
})

it('rejects invalid corners, wrong input types and pre-aborts before starting a worker', async () => {
    const workers = captureWorkers()
    const [a, b, c, d] = fullPage
    const invalid: DocumentCorners[] = [[a, b, d, c], [a, d, c, b], [a, a, c, d], [a, b, { x: 0.2, y: 0.2 }, d], [a, b, { x: 1.1, y: 0.9 }, d], [a, b, { x: Number.NaN, y: 0.9 }, d]]
    for (const corners of invalid) {
        await expect(prepareDocument(image, { corners })).rejects.toThrow(RangeError)
    }
    await expect(prepareDocument(new Blob(['svg'], { type: 'image/svg+xml' }))).rejects.toThrow(TypeError)
    await expect(prepareDocument(image, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers).toHaveLength(0)
})

it('snapshots reactive corners and disposes the isolated scan worker on success, failure and cancellation', async () => {
    const workers = captureWorkers()
    const corners = reactive(fullPage.map(p => ({ ...p }))) as unknown as DocumentCorners
    const complete = prepareDocument(image, { corners, rotation: 90, enhance: true })
    corners[0].x = 0.1
    expect(structuredClone(workers[0].messages[0].corners)).toEqual(fullPage)
    expect(workers[0].messages[0]).toMatchObject({ rotation: 90, enhance: true })
    workers[0].emit({ status: WorkerStatus.Result, output: image })
    expect(await complete).toBe(image)
    const fail = prepareDocument(image)
    workers[1].emit({ status: WorkerStatus.Error, error: new RangeError('Image exceeds limits'), code: 'ERR_AI_IMAGE_LIMIT' })
    await expect(fail).rejects.toMatchObject({ message: 'Image exceeds limits', code: 'ERR_AI_IMAGE_LIMIT' })
    const controller = new AbortController()
    const abort = prepareDocument(image, { signal: controller.signal })
    controller.abort()
    await expect(abort).rejects.toMatchObject({ name: 'AbortError' })
    for (const worker of workers) {
        expect(worker.terminate).toHaveBeenCalledOnce()
    }
})
