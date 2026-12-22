export type DocumentPoint = { x: number, y: number }
export type DocumentCorners = readonly [DocumentPoint, DocumentPoint, DocumentPoint, DocumentPoint]

export const fullPage: DocumentCorners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]

export const scanSize = (width: number, height: number) => {
    const scale = Math.min(1, 2560 / Math.max(width, height), Math.sqrt(4000000 / (width * height)))
    const w = Math.floor(width * scale + 1e-8)
    const h = Math.floor(height * scale + 1e-8)
    if (w < 2 || h < 2) {
        throw new RangeError('Select a larger document area')
    }
    return { width: w, height: h }
}

export const validateCorners = (points: DocumentCorners) => {
    if (!Array.isArray(points) || points.length !== 4) {
        throw new RangeError('Select four document corners')
    }
    for (const point of points) {
        if (!point || ![point.x, point.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) {
            throw new RangeError('Corners must be inside the image')
        }
    }
    for (const [i, a] of points.entries()) {
        const b = points[(i + 1) % 4]
        const c = points[(i + 2) % 4]
        if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0.0001) {
            throw new RangeError('Keep the four corners apart and in clockwise order')
        }
    }
}
