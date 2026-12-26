type Pixels = { data: Uint8ClampedArray, width: number, height: number }

// A microtask alone cannot admit a cancellation message to the worker.
const yieldToMessages = () => new Promise<void>(resolve => setTimeout(resolve, 0))

export const sourceAlpha = (data: Uint8ClampedArray) => {
    const alpha = new Uint8Array(data.length / 4)
    for (let i = 0; i < alpha.length; i++) {
        alpha[i] = data[4 * i + 3]
    }
    return alpha
}

// Offsets of the background and foreground RGB sums and counts within a column.
const background = 0
const foreground = 4
const uncertain = 8
const visited = 9
const skip = 10
const pending = 11
const solidAlpha = 247

// Counts saturate at 16. One confident background sample permanently excludes the bin.
const minSubjectSamples = 16
const backgroundColor = 255

// Four bits per channel keep the palette bounded even for a textured scene.
const colorBin = (data: Uint8ClampedArray, i: number) => ((data[4 * i] >> 4) << 8) | (data[4 * i + 1] & 240) | (data[4 * i + 2] >> 4)

const classify = (data: Uint8ClampedArray, seeds: Uint8Array) => {
    const palette = new Uint8Array(4096)
    for (let i = 0; i < seeds.length; i++) {
        const offset = 4 * i + 3
        const alpha = data[offset]
        if (seeds[i] !== 255) {
            // The matte already contains source coverage. Never use hidden RGB as evidence.
            seeds[i] = skip
        }
        else if (alpha <= 8) {
            seeds[i] = background
            palette[colorBin(data, i)] = backgroundColor
            data[offset] = 0
        }
        else if (alpha >= solidAlpha) {
            seeds[i] = foreground
            const bin = colorBin(data, i)
            if (palette[bin] < minSubjectSamples) {
                palette[bin]++
            }
            data[offset] = 255
        }
        else {
            seeds[i] = uncertain
        }
    }
    return palette
}

const isHighlight = (data: Uint8ClampedArray, palette: Uint8Array, queue: Uint32Array, size: number) => {
    let total = 0
    let weak = 0
    let bg = 0
    let fg = 0
    for (let j = 0; j < size; j++) {
        const i = queue[j]
        const alpha = data[4 * i + 3]
        if (alpha <= 16) {
            return false
        }
        total += alpha
        if (alpha < 128) {
            weak++
            const color = palette[colorBin(data, i)]
            bg += Number(color === backgroundColor)
            fg += Number(color === minSubjectSamples)
        }
    }
    if (total >= 128 * size) {
        return !weak || bg * 2 < weak
    }
    // Resampling can move a reflection just below half coverage. Require strong independent color evidence.
    return total >= 124 * size && weak * 3 <= size * 2 && fg * 4 >= weak * 3
}

const markPocket = (data: Uint8ClampedArray, seeds: Uint8Array, queue: Uint32Array, size: number, fill: boolean) => {
    for (let j = 0; j < size; j++) {
        const i = queue[j]
        seeds[i] = fill ? skip : visited
        if (fill) {
            data[4 * i + 3] = 255
        }
    }
}

// Only close small regions bounded by solid foreground, never a path to the frame or a background seed.
const closePocket = (pixels: Pixels, seeds: Uint8Array, palette: Uint8Array, queue: Uint32Array, start: number) => {
    const { width, data } = pixels
    let size = 1
    let closed = true
    seeds[start] = pending
    queue[0] = start
    for (let j = 0; j < size && closed; j++) {
        const i = queue[j]
        if (i < width || i >= seeds.length - width || i % width === 0 || i % width === width - 1) {
            closed = false
            break
        }
        for (const n of [i - 1, i + 1, i - width, i + width]) {
            if (seeds[n] === foreground || seeds[n] === pending) {
                continue
            }
            if (seeds[n] !== uncertain || size === queue.length) {
                closed = false
                break
            }
            seeds[n] = pending
            queue[size++] = n
        }
    }
    markPocket(data, seeds, queue, size, closed && isHighlight(data, palette, queue, size))
}

const clamp = (x: number) => Math.min(1, Math.max(0, x))
const smooth = (x: number) => x * x * (3 - 2 * x)

const refinePixel = (data: Uint8ClampedArray, offset: number, sums: Int32Array, keepColor: boolean) => {
    const bg = sums[3]
    const fg = sums[7]
    const prior = data[offset + 3] / 255
    if (!bg || !fg) {
        // With only one side in range, sharpen only when the model agrees with that side.
        if ((fg && prior > 0.5) || (bg && prior < 0.5)) {
            data[offset + 3] = 255 * smooth(clamp((prior - 0.33) / 0.34))
        }
        return
    }
    const r = sums[0] / bg
    const g = sums[1] / bg
    const b = sums[2] / bg
    const dr = sums[4] / fg - r
    const dg = sums[5] / fg - g
    const db = sums[6] / fg - b
    const contrast = dr * dr + dg * dg + db * db
    const trust = smooth(clamp((Math.sqrt(contrast) - 40) / 135))
    const dot = (data[offset] - r) * dr + (data[offset + 1] - g) * dg + (data[offset + 2] - b) * db
    // Project the pixel onto the local background-to-foreground line. Trust colors most at 50% coverage.
    const coverage = clamp(dot / Math.max(1, contrast))
    const uncertainty = 1 - Math.abs(2 * prior - 1)
    const estimate = prior + trust * (coverage - prior) * 0.55 * uncertainty ** 2
    const alpha = smooth(clamp((estimate - 0.35) / 0.34))
    data[offset + 3] = 255 * alpha
    if (alpha > 0 && !keepColor) {
        // Limit spill correction when the color strongly disagrees with the model, even on a firmed edge.
        const fade = smooth(clamp((solidAlpha - prior * 255) / 30))
        const spill = trust * fade * Math.min(coverage, 1 - coverage)
        data[offset] += dr * spill
        data[offset + 1] += dg * spill
        data[offset + 2] += db * spill
    }
}

export const refineMatte = async (pixels: Pixels, seeds: Uint8Array, signal: AbortSignal, pause: () => Promise<void> = yieldToMessages, guide?: Uint8Array) => {
    signal.throwIfAborted()
    const { data, width, height } = pixels
    const palette = classify(data, seeds)
    // Four model cells at U²-Netp's 320-pixel resolution, with a cap on enclosed area.
    const radius = Math.max(3, Math.round(Math.max(width, height) / 80))
    const queue = new Uint32Array(Math.ceil(seeds.length / 200))
    const columns = new Int32Array(width * 8)
    const sums = new Int32Array(8)
    // Only immutable seeds contribute, so the sliding window can read the original colors in place.
    const row = (y: number, sign: number) => {
        for (let x = 0, i = y * width; x < width; x++, i++) {
            const seed = seeds[i]
            if (seed >= uncertain) {
                continue
            }
            const col = x * 8 + seed
            columns[col] += sign * data[i * 4]
            columns[col + 1] += sign * data[i * 4 + 1]
            columns[col + 2] += sign * data[i * 4 + 2]
            columns[col + 3] += sign
        }
    }
    const refineRow = (y: number) => {
        sums.fill(0)
        for (let x = -radius; x < width; x++) {
            const left = (x - radius - 1) * 8
            const right = (x + radius) * 8
            for (let k = 0; k < 8; k++) {
                sums[k] += (right < columns.length ? columns[right + k] : 0) - (left >= 0 ? columns[left + k] : 0)
            }
            if (x < 0) {
                continue
            }
            const i = y * width + x
            if (seeds[i] === uncertain) {
                closePocket(pixels, seeds, palette, queue, i)
            }
            if (seeds[i] === visited) {
                // Keep hints protect RGB writes only. They must not affect the model's color evidence.
                refinePixel(data, 4 * i, sums, guide?.[i] === 255)
            }
        }
    }
    for (let y = 0; y < Math.min(radius, height); y++) {
        row(y, 1)
    }
    for (let y = 0; y < height; y++) {
        if (y % 64 === 0) {
            await pause()
            signal.throwIfAborted()
        }
        if (y + radius < height) {
            row(y + radius, 1)
        }
        if (y > radius) {
            row(y - radius - 1, -1)
        }
        refineRow(y)
    }
}
