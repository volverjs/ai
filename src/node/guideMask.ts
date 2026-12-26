import type { GuideMask } from './protocol.js'
import { setImmediate } from 'node:timers/promises'

type Fields = { background: Uint8Array, foreground: Uint8Array, width: number, limit: number }

const pause = async (signal: AbortSignal) => {
    await setImmediate()
    signal.throwIfAborted()
}

const seedDistances = (fields: Fields, i: number, hint: number) => {
    fields.foreground[i] = hint === 255 ? 0 : fields.limit
    fields.background[i] = hint === 0 ? 0 : fields.limit
}

export const pinGuide = async (rgba: Uint8ClampedArray, alpha: Uint8Array, guide: GuideMask, signal: AbortSignal): Promise<Fields | undefined> => {
    // Only the child's private guide copy can double as a distance field.
    const { data, width, feather = 0 } = guide
    const fields = feather ? { background: data, foreground: new Uint8Array(data.length), width, limit: 3 * (feather + 1) } : undefined
    let pinned = false
    for (let i = 0; i < data.length; i++) {
        if (i % 262144 === 0) {
            await pause(signal)
        }
        const hint = data[i]
        if (hint === 0 || hint === 255) {
            rgba[4 * i + 3] = hint === 255 ? alpha[i] : 0
            pinned = true
        }
        if (fields) {
            seedDistances(fields, i, hint)
        }
    }
    return pinned ? fields : undefined
}

// Two mirrored passes approximate Euclidean distance with costs 3 (side) and 4 (diagonal).
const distance = async (field: Uint8Array, width: number, signal: AbortSignal) => {
    const height = field.length / width
    const row = (y: number, step: number) => {
        let i = step === 1 ? y * width : field.length - 1 - y * width
        for (let x = 0; x < width; x++, i += step) {
            let d = field[i]
            if (x) {
                d = Math.min(d, field[i - step] + 3)
            }
            if (y) {
                const above = i - step * width
                d = Math.min(d, field[above] + 3)
                if (x) {
                    d = Math.min(d, field[above - step] + 4)
                }
                if (x + 1 < width) {
                    d = Math.min(d, field[above + step] + 4)
                }
            }
            field[i] = d
        }
    }
    for (const step of [1, -1]) {
        for (let y = 0; y < height; y++) {
            if (y % 64 === 0) {
                await pause(signal)
            }
            row(y, step)
        }
    }
}

export const featherGuide = async (rgba: Uint8ClampedArray, alpha: Uint8Array, fields: Fields, signal: AbortSignal) => {
    const { background, foreground, width, limit } = fields
    await distance(background, width, signal)
    await distance(foreground, width, signal)
    for (let i = 0; i < alpha.length; i++) {
        if (i % 262144 === 0) {
            await pause(signal)
        }
        const bg = background[i]
        const fg = foreground[i]
        if (!bg || !fg || (bg === limit && fg === limit)) {
            continue
        }
        // If both constraints are closer than one ramp, interpolate directly between them.
        const span = Math.min(limit, bg + fg)
        const offset = 4 * i + 3
        rgba[offset] = (alpha[i] * (span - fg) + rgba[offset] * (bg + fg - span)) / span
    }
}
