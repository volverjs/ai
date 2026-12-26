// @vitest-environment node
import { setImmediate } from 'node:timers/promises'
import { expect, it } from 'vitest'
import { featherGuide, pinGuide } from '../src/node/guideMask'
import { refineMatte, sourceAlpha } from '../src/workers/refineEdges'

const run = async (hints: number[], feather: number, width = hints.length, prior: number | number[] = 120, ceiling = 240) => {
    const data = new Uint8ClampedArray(hints.length * 4)
    for (let i = 0; i < hints.length; i++) {
        data[4 * i + 3] = typeof prior === 'number' ? prior : prior[i]
    }
    const alpha = new Uint8Array(hints.length).fill(ceiling)
    const signal = new AbortController().signal
    const fields = await pinGuide(data, alpha, { width, height: hints.length / width, feather, data: Uint8Array.from(hints) }, signal)
    if (fields) {
        await featherGuide(data, alpha, fields, signal)
    }
    return [...sourceAlpha(data)]
}

it('keeps every intermediate value neutral by default and respects partial alpha', async () => {
    expect(await run([0, 1, 64, 128, 254, 255], 0)).toEqual([0, 120, 120, 120, 120, 240])
    expect(await run([1, 128, 254], 64)).toEqual([120, 120, 120])
    expect(await run([0, 255], 64)).toEqual([0, 240])
    expect(await run([0, 128, 255], 64, 3, 0, 0)).toEqual([0, 0, 0])
})

it('fades only into unknown pixels and returns to the predicted alpha outside the band', async () => {
    const hints = [0, 128, 128, 128, 128, 128, 128, 128, 255]
    const expected = [0, 30, 60, 90, 120, 150, 180, 210, 240]
    expect(await run(hints, 3)).toEqual(expected)
    expect(await run(hints, 3, 1)).toEqual(expected)
    expect(await run(hints.toReversed(), 3)).toEqual(expected.toReversed())
    expect(await run([0, 128, 128, 128], 2)).toEqual([0, 40, 80, 120])
    expect(await run([255, 128, 128, 128], 2)).toEqual([240, 200, 160, 120])
})

it('interpolates narrow gaps without letting either side override a fixed pixel', async () => {
    expect(await run([0, 128, 128, 255], 64, 4, 20)).toEqual([0, 80, 160, 240])
    expect(await run([0, 128, 128, 128, 255], 2, 5, 60)).toEqual([0, 20, 100, 180, 240])
})

it('matches a direct nearest-anchor calculation in both axes without wrapping rows', async () => {
    const width = 17
    const height = 13
    const hints = Array.from<number>({ length: width * height }).fill(128)
    for (let i = 0; i < hints.length; i += 23) {
        hints[i] = 0
    }
    for (let i = 2; i < hints.length; i += 31) {
        hints[i] = 255
    }
    const anchors = (value: number) => hints.flatMap((v, i) => v === value ? [i] : [])
    const remove = anchors(0)
    const keep = anchors(255)
    for (const feather of [1, 3, 64]) {
        const limit = 3 * (feather + 1)
        const actual = await run(hints, feather, width, 60)
        for (const [i, alpha] of actual.entries()) {
            const nearest = (points: number[]) => Math.min(limit, ...points.map((j) => {
                const dx = Math.abs(i % width - j % width)
                const dy = Math.abs(Math.floor(i / width) - Math.floor(j / width))
                return 3 * Math.max(dx, dy) + Math.min(dx, dy)
            }))
            const b = nearest(remove)
            const f = nearest(keep)
            const expected = b + f <= limit ? 240 * b / (b + f) : 60 + (240 - 60) * (1 - f / limit) - 60 * (1 - b / limit)
            expect(Math.abs(alpha - expected)).toBeLessThanOrEqual(0.500001)
        }
    }
})

it('preserves fixed colors and uses the original alpha ceiling after refinement', async () => {
    const signal = new AbortController().signal
    const data = new Uint8ClampedArray([10, 20, 30, 0, 40, 50, 60, 10, 70, 80, 90, 0])
    const alpha = new Uint8Array([255, 100, 70])
    const guide = { width: 3, height: 1, data: new Uint8Array([0, 128, 255]), feather: 2 }
    await refineMatte({ data, width: 3, height: 1 }, alpha.slice(), signal, setImmediate, guide.data)
    const fields = await pinGuide(data, alpha, guide, signal)
    await featherGuide(data, alpha, fields!, signal)
    expect([...alpha]).toEqual([255, 100, 70])
    expect([...sourceAlpha(data)]).toEqual([0, 50, 70])
    expect([...data.slice(8)]).toEqual([70, 80, 90, 70])
})

it.each([0, 2, 8])('keeps the original RGB of pinned pixels at a dark edge with feather %i', async (feather) => {
    const signal = new AbortController().signal
    const data = new Uint8ClampedArray([230, 230, 230, 0, 125, 125, 125, 128, 125, 125, 125, 128, 20, 20, 20, 255])
    const alpha = new Uint8Array(4).fill(255)
    const guide = { width: 4, height: 1, data: new Uint8Array([0, 255, 128, 255]), feather }
    const reference = { width: 4, height: 1, data: data.slice() }
    await refineMatte(reference, alpha.slice(), signal, setImmediate)
    expect(reference.data[4]).toBeLessThan(30)
    await refineMatte({ data, width: 4, height: 1 }, alpha.slice(), signal, setImmediate, guide.data)
    const fields = await pinGuide(data, alpha, guide, signal)
    if (fields) {
        await featherGuide(data, alpha, fields, signal)
    }
    expect([...data.slice(4, 8)]).toEqual([125, 125, 125, 255])
    expect(data.slice(8, 11)).toEqual(reference.data.slice(8, 11))
    if (!feather) {
        expect(data[11]).toBe(reference.data[11])
    }
})

it('reduces alpha steps missed by a binary overlap score without blurring an edge outside the band', async () => {
    const fuse = (prior: number[], feather: number) => {
        const width = prior.length
        const guide = Array.from<number>({ length: width }).fill(128)
        guide.fill(0, 0, width / 4)
        guide.fill(255, 3 * width / 4)
        return run(guide, feather, width, prior, 255)
    }
    const down = (row: number[]) => Array.from({ length: row.length / 2 }, (_, i) => (row[2 * i] + row[2 * i + 1]) / 2)
    const jump = (row: number[]) => Math.max(...row.slice(1).map((value, i) => Math.abs(value - row[i])))
    const prior = Array.from({ length: 32 }, (_, i) => 128 + 8 * (i - 15.5))
    const hard = await fuse(prior, 0)
    const soft = await fuse(prior, 4)
    expect(soft.map(a => a >= 128)).toEqual(hard.map(a => a >= 128))
    expect([jump(hard), jump(soft)]).toEqual([68, 26])
    expect([jump(down(hard)), jump(down(soft)), jump(await fuse(down(prior), 2))]).toEqual([72, 42, 45])
    const sharp = prior.map(a => a >= 128 ? 255 : 0)
    expect(await fuse(sharp, 4)).toEqual(sharp)
    const aligned = prior.map((_, i) => i >= 8 ? 255 : 0)
    expect(await fuse(aligned, 0)).toEqual(aligned)
    expect(await fuse(aligned, 4)).not.toEqual(aligned)
})

it('accepts cancellation while a distance pass is running', async () => {
    const controller = new AbortController()
    const data = new Uint8ClampedArray(128 * 128 * 4)
    const alpha = new Uint8Array(128 * 128).fill(255)
    const guide = { width: 128, height: 128, data: new Uint8Array(alpha.length).fill(128), feather: 64 }
    guide.data[0] = 0
    const fields = await pinGuide(data, alpha, guide, controller.signal)
    const pending = featherGuide(data, alpha, fields!, controller.signal)
    await setImmediate()
    controller.abort('stop')
    await expect(pending).rejects.toBe('stop')
})
