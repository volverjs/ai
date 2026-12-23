// @vitest-environment node
import { setImmediate } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { refineMatte, sourceAlpha } from '../src/workers/refineEdges'

const raster = (width: number, height: number) => {
    const data = new Uint8ClampedArray(width * height * 4).fill(255)
    const set = (x: number, y: number, color: number, alpha: number) => {
        data.set([color, color, color, alpha], (y * width + x) * 4)
    }
    const pixel = (x: number, y: number) => Array.from(data.subarray((y * width + x) * 4, (y * width + x + 1) * 4))
    return { data, width, height, set, pixel }
}
const signal = new AbortController().signal

it.each([false, true])('aligns a soft matte to a high-contrast color edge and removes spill (inverted: %s)', async (inverted) => {
    const image = raster(13, 9)
    const alpha = sourceAlpha(image.data)
    const fg = inverted ? 230 : 20
    const bg = inverted ? 20 : 230
    for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
            image.set(x, y, x < 6 ? bg : fg, (x - 3) * 51)
        }
        image.set(6, y, (fg + bg) / 2, 128)
    }
    await refineMatte(image, alpha, signal)
    for (const y of [0, 4, 8]) {
        expect(image.pixel(5, y)[3]).toBe(0)
        expect(image.pixel(7, y)).toEqual([fg, fg, fg, 255])
        const [color, , , opacity] = image.pixel(6, y)
        expect(Math.abs(color - fg)).toBeLessThan(3)
        expect(opacity).toBeGreaterThan(70)
        expect(opacity).toBeLessThan(180)
    }
})

it('closes only small uncertain pockets surrounded by the subject, not a handle or a path to the border', async () => {
    const image = raster(100, 100)
    const alpha = sourceAlpha(image.data)
    image.set(12, 12, 128, 40)
    image.set(13, 12, 128, 230)
    image.set(25, 30, 240, 33)
    image.set(25, 31, 240, 0)
    for (let x = 0; x < 12; x++) {
        image.set(x, 50, 100, 35)
    }
    for (let x = 10; x < 80; x++) {
        image.set(x, 80, 105, 42)
    }
    await refineMatte(image, alpha, signal)
    expect(image.pixel(12, 12)).toEqual([128, 128, 128, 255])
    expect(image.pixel(13, 12)[3]).toBe(255)
    expect(image.pixel(25, 31)[3]).toBe(0)
    expect(image.pixel(25, 30)[3]).toBeLessThan(40)
    expect(image.pixel(11, 50)[3]).toBe(35)
    expect(image.pixel(79, 80)[3]).toBe(42)
})

it('preserves weak enclosed gaps and rejects a background-colored core even with a strong rim', async () => {
    const image = raster(80, 40)
    const alpha = sourceAlpha(image.data)
    image.set(0, 0, 240, 0)
    image.set(10, 10, 90, 10)
    image.set(20, 10, 90, 40)
    image.set(21, 10, 90, 90)
    image.set(30, 10, 240, 45)
    image.set(31, 10, 90, 238)
    await refineMatte(image, alpha, signal)
    expect(image.pixel(10, 10)[3]).toBeLessThanOrEqual(10)
    expect(image.pixel(20, 10)[3]).toBeLessThanOrEqual(40)
    expect(image.pixel(30, 10)[3]).toBeLessThanOrEqual(45)
})

it('breaks a near tie only with foreground-only colors and a confident rim', async () => {
    const image = raster(80, 40)
    const alpha = sourceAlpha(image.data)
    image.set(0, 0, 30, 0)
    image.set(1, 0, 150, 255)
    for (let x = 2; x < 22; x++) {
        image.set(x, 0, 30, 255)
        image.set(x, 1, 85, 255)
    }
    for (const [x, color] of [[10, 85], [20, 30], [30, 150], [40, 55]]) {
        image.set(x, 12, color, 75)
        image.set(x + 1, 12, 210, 177)
    }
    image.set(50, 12, 85, 126)
    image.set(60, 12, 85, 65)
    image.set(61, 12, 210, 175)
    await refineMatte(image, alpha, signal)
    expect(image.pixel(10, 12)[3]).toBe(255)
    expect(image.pixel(20, 12)[3]).toBe(75)
    expect(image.pixel(30, 12)[3]).toBe(75)
    expect(image.pixel(40, 12)[3]).toBe(75)
    expect(image.pixel(50, 12)[3]).toBe(126)
    expect(image.pixel(60, 12)[3]).toBe(65)
})

it('does not reverse a confident model decision just because a label or shadow matches the opposite side', async () => {
    const image = raster(5, 9)
    const alpha = sourceAlpha(image.data)
    for (let y = 0; y < image.height; y++) {
        image.set(0, y, 240, 0)
        image.set(1, y, 20, 77)
        image.set(2, y, 130, 217)
        image.set(3, y, 240, 179)
        image.set(4, y, 20, 255)
    }
    await refineMatte(image, alpha, signal)
    expect(image.pixel(1, 4)[3]).toBeLessThan(128)
    expect(image.pixel(3, 4)[3]).toBeGreaterThan(128)
    expect(image.pixel(3, 4)[0]).toBe(240)
    expect(image.pixel(2, 4)).toEqual([20, 20, 20, 255])
})

it('fades color correction into the unmodified interior without a seam', async () => {
    const image = raster(5, 1)
    const alpha = sourceAlpha(image.data)
    image.set(0, 0, 240, 0)
    image.set(1, 0, 130, 246)
    image.set(2, 0, 130, 247)
    image.set(3, 0, 20, 255)
    image.set(4, 0, 20, 255)
    await refineMatte(image, alpha, signal)
    expect(Math.abs(image.pixel(1, 0)[0] - image.pixel(2, 0)[0])).toBeLessThan(2)
})

it('uses the full clipped window on a narrow raster and respects each one-sided prior', async () => {
    const image = raster(2, 11)
    const alpha = sourceAlpha(image.data)
    for (let x = 0; x < 2; x++) {
        image.set(x, 0, 255, 0)
        image.set(x, 1, 220, 40)
        image.set(x, 2, 210, 45)
        image.set(x, 3, 180, 90)
        image.set(x, 4, 125, 128)
        image.set(x, 5, 80, 160)
        image.set(x, 6, 60, 170)
        image.set(x, 7, 45, 205)
        image.set(x, 8, 25, 255)
    }
    await refineMatte(image, alpha, signal)
    expect(image.pixel(0, 1)[3]).toBe(0)
    expect(image.pixel(1, 4)[3]).toBe(128)
    expect(image.pixel(1, 7)[3]).toBe(255)
})

it('matches direct foreground and background averages at the ends of a two-column image', async () => {
    const image = raster(2, 14)
    const alpha = sourceAlpha(image.data)
    for (let y = 0; y < image.height; y++) {
        image.set(0, y, 220 + y * 2, 0)
        image.set(1, y, 12 + y * 2, 255)
    }
    const expected = []
    for (const y of [0, 7, 13]) {
        const start = Math.max(0, y - 3)
        const end = Math.min(image.height - 1, y + 3)
        let bg = 0
        let fg = 0
        for (let j = start; j <= end; j++) {
            if (j !== y) {
                bg += image.pixel(0, j)[0]
            }
            fg += image.pixel(1, j)[0]
        }
        bg /= end - start
        fg /= end - start + 1
        image.set(0, y, (fg + bg) / 2, 128)
        expected.push({ y, fg })
    }
    await refineMatte(image, alpha, signal)
    for (const { y, fg } of expected) {
        expect(Math.abs(image.pixel(0, y)[0] - fg)).toBeLessThanOrEqual(1)
    }
})

it('preserves composited source transparency and never samples hidden colors', async () => {
    const run = async (hidden: number) => {
        const image = raster(24, 1)
        image.set(5, 0, hidden, 0)
        image.set(7, 0, 60, 128)
        const alpha = sourceAlpha(image.data)
        image.set(4, 0, 245, 0)
        image.set(6, 0, 175, 130)
        image.set(7, 0, 60, 98)
        image.set(8, 0, 20, 255)
        await refineMatte(image, alpha, signal)
        expect(image.pixel(5, 0)[3]).toBe(0)
        expect(image.pixel(7, 0)).toEqual([60, 60, 60, 98])
        return image.pixel(6, 0)
    }
    expect(await run(0)).toEqual(await run(255))
})

it('does not invent a silhouette without confident seeds, even on a narrow input', async () => {
    const image = raster(1, 200)
    const alpha = sourceAlpha(image.data)
    image.data.fill(128)
    const before = image.data.slice()
    await refineMatte(image, alpha, signal)
    expect(image.data).toEqual(before)
})

it.each(['node', 'web'])('observes cancellation between strips with the %s scheduler', async (runtime) => {
    const image = raster(64, 256)
    const controller = new AbortController()
    const alpha = sourceAlpha(image.data)
    for (let y = 0; y < image.height; y++) {
        image.set(0, y, 0, 0)
        image.set(1, y, 0, 96)
    }
    const result = refineMatte(image, alpha, controller.signal, runtime === 'node' ? setImmediate : undefined)
    if (runtime === 'node') {
        await setImmediate()
    }
    else {
        await new Promise(resolve => setTimeout(resolve, 0))
    }
    controller.abort()
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(image.pixel(1, 0)[3]).toBe(0)
    expect(image.pixel(1, 255)[3]).toBe(96)
})
