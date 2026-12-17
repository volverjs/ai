type Row = { id: string | number, text: string }
export type IndexData = ArrayBuffer | Uint8Array

// VVAI v1: magic, version, count, width, schema hash, [row hash + float32 vector]*, checksum.
// All numbers are little endian. No model URL, record ID or text is serialized.
const magic = 0x49415656
const version = 1
const digestBytes = 32
const headerBytes = 16 + digestBytes
const encoder = new TextEncoder()

export class InvalidIndexError extends Error {}

const digest = async (data: Uint8Array<ArrayBuffer>) => new Uint8Array(await crypto.subtle.digest('SHA-256', data))
const hash = (value: string) => digest(encoder.encode(value))
const matches = (bytes: Uint8Array, offset: number, expected: Uint8Array) => expected.every((byte, i) => bytes[offset + i] === byte)
const key = (bytes: Uint8Array) => String.fromCodePoint(...bytes)

const rowHashes = async (rows: readonly Row[], signal: AbortSignal) => {
    const hashes: Uint8Array[] = []
    // Bound the number of pending Web Crypto jobs on large catalogs.
    for (let start = 0; start < rows.length; start += 128) {
        signal.throwIfAborted()
        const batch = rows.slice(start, start + 128)
        hashes.push(...await Promise.all(batch.map(row => hash(JSON.stringify([row.id, row.text])))))
    }
    signal.throwIfAborted()
    return hashes
}

export const serializeIndex = async (schema: string, entries: readonly (Row & { vector: Float32Array })[], signal: AbortSignal) => {
    signal.throwIfAborted()
    const width = entries[0]?.vector.length ?? 0
    const stride = digestBytes + width * 4
    const end = headerBytes + entries.length * stride
    const bytes = new Uint8Array(end + digestBytes)
    const view = new DataView(bytes.buffer)
    view.setUint32(0, magic, true)
    view.setUint32(4, version, true)
    view.setUint32(8, entries.length, true)
    view.setUint32(12, width, true)
    bytes.set(await hash(schema), 16)
    const hashes = await rowHashes(entries, signal)
    entries.forEach(({ vector }, i) => {
        const offset = headerBytes + i * stride
        bytes.set(hashes[i], offset)
        for (let j = 0; j < width; j++) {
            view.setFloat32(offset + digestBytes + j * 4, vector[j], true)
        }
    })
    bytes.set(await digest(bytes.subarray(0, end)), end)
    signal.throwIfAborted()
    return bytes.buffer
}

const readVector = (view: DataView, start: number, width: number) => {
    const vector = new Float32Array(width)
    let squared = 0
    for (let j = 0; j < width; j++) {
        const value = view.getFloat32(start + j * 4, true)
        squared += value * value
        vector[j] = value
    }
    if (!Number.isFinite(squared) || Math.abs(squared - 1) > 0.0001) {
        throw new InvalidIndexError('Expected finite unit vectors')
    }
    return vector
}

export const restoreIndex = async (data: IndexData, schema: string, rows: readonly Row[], dimensions: number | undefined, signal: AbortSignal) => {
    signal.throwIfAborted()
    // Copy before the first await, including when data is a Node Buffer or a subarray.
    const bytes = new Uint8Array(data instanceof ArrayBuffer ? new Uint8Array(data) : data)
    const view = new DataView(bytes.buffer)
    if (bytes.length < headerBytes + digestBytes || view.getUint32(0, true) !== magic || view.getUint32(4, true) !== version) {
        throw new InvalidIndexError('Unsupported search index format or version')
    }
    const count = view.getUint32(8, true)
    const width = view.getUint32(12, true)
    const stride = digestBytes + width * 4
    const end = bytes.length - digestBytes
    const invalidWidth = count === 0 ? width !== 0 : width === 0 || (dimensions !== undefined && dimensions !== width)
    if (headerBytes + count * stride !== end || invalidWidth) {
        throw new InvalidIndexError('Invalid search index size or dimensions')
    }
    if (!matches(bytes, 16, await hash(schema))) {
        throw new InvalidIndexError('Search index belongs to a different encoder or field selection')
    }
    if (!matches(bytes, end, await digest(bytes.subarray(0, end)))) {
        throw new InvalidIndexError('Search index checksum mismatch')
    }
    signal.throwIfAborted()
    const byHash = new Map<string, Float32Array>()
    for (let offset = headerBytes; offset < end; offset += stride) {
        const fingerprint = key(bytes.subarray(offset, offset + digestBytes))
        if (byHash.has(fingerprint)) {
            throw new InvalidIndexError('Duplicate row in search index')
        }
        byHash.set(fingerprint, readVector(view, offset + digestBytes, width))
    }
    const hashes = await rowHashes(rows, signal)
    const vectors = hashes.map(value => byHash.get(key(value)))
    const complete = count === rows.length && vectors.every(Boolean)
    return { vectors, complete }
}
