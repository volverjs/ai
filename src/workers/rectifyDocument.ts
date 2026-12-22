import type { DocumentCorners, DocumentPoint } from '../documentGeometry'
import { scanSize, validateCorners } from '../documentGeometry'

type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>

const outputSize = (input: Pixels, [a, b, c, d]: DocumentCorners) => {
    const distance = (p: DocumentPoint, q: DocumentPoint) => Math.hypot((p.x - q.x) * input.width, (p.y - q.y) * input.height)
    const width = Math.max(distance(a, b), distance(c, d))
    const height = Math.max(distance(a, d), distance(b, c))
    return scanSize(width, height)
}

// Map the unit square directly into the source quadrilateral. The last row is [g, h, 1].
const projection = ([a, b, c, d]: DocumentCorners) => {
    const dx = a.x - b.x + c.x - d.x
    const dy = a.y - b.y + c.y - d.y
    const det = (b.x - c.x) * (d.y - c.y) - (d.x - c.x) * (b.y - c.y)
    const g = (dx * (d.y - c.y) - (d.x - c.x) * dy) / det
    const h = ((b.x - c.x) * dy - dx * (b.y - c.y)) / det
    return {
        ax: (1 + g) * b.x - a.x,
        bx: (1 + h) * d.x - a.x,
        cx: a.x,
        ay: (1 + g) * b.y - a.y,
        by: (1 + h) * d.y - a.y,
        cy: a.y,
        g,
        h,
    }
}

const sample = ({ width, height, data }: Pixels, x: number, y: number, out: Uint8ClampedArray, index: number) => {
    const left = Math.floor(x)
    const top = Math.floor(y)
    const dx = x - left
    const dy = y - top
    const right = left + 1 < width ? 4 : 0
    const bottom = top + 1 < height ? width * 4 : 0
    const start = (top * width + left) * 4
    for (let channel = 0; channel < 3; channel++) {
        const i = start + channel
        const upper = data[i] * (1 - dx) + data[i + right] * dx
        const lower = data[i + bottom] * (1 - dx) + data[i + bottom + right] * dx
        out[index + channel] = upper * (1 - dy) + lower * dy
    }
    out[index + 3] = 255
}

const enhanceContrast = (data: Uint8ClampedArray) => {
    const histogram = new Uint32Array(256)
    for (let i = 0; i < data.length; i += 4) {
        const luminance = (77 * data[i] + 150 * data[i + 1] + 29 * data[i + 2] + 128) >> 8
        histogram[luminance]++
        data[i] = luminance
    }
    // Ignore isolated highlights and shadows, but do not stretch noise on a blank page.
    const cutoff = Math.floor(data.length / 4 * 0.005)
    let black = 0
    let white = 255
    for (let count = 0; count + histogram[black] <= cutoff; black++) {
        count += histogram[black]
    }
    for (let count = 0; count + histogram[white] <= cutoff; white--) {
        count += histogram[white]
    }
    const span = white - black
    for (let i = 0; i < data.length; i += 4) {
        const value = span >= 12 ? (data[i] - black) * 255 / span : data[i]
        data[i] = value
        data[i + 1] = value
        data[i + 2] = value
    }
}

export const rectifyDocument = (input: Pixels, corners: DocumentCorners, enhance: boolean) => {
    validateCorners(corners)
    const { width, height } = outputSize(input, corners)
    const data = new Uint8ClampedArray(width * height * 4)
    const { ax, bx, cx, ay, by, cy, g, h } = projection(corners)
    for (let y = 0, i = 0; y < height; y++) {
        const v = (y + 0.5) / height
        for (let x = 0; x < width; x++, i += 4) {
            const u = (x + 0.5) / width
            const divisor = g * u + h * v + 1
            const sx = (ax * u + bx * v + cx) / divisor * input.width - 0.5
            const sy = (ay * u + by * v + cy) / divisor * input.height - 0.5
            sample(input, Math.max(0, Math.min(input.width - 1, sx)), Math.max(0, Math.min(input.height - 1, sy)), data, i)
        }
    }
    if (enhance) {
        enhanceContrast(data)
    }
    return { data, width, height }
}
