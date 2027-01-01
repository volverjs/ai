const squaredNorm = (vector: Float32Array) => {
    let squared = 0
    for (let i = 0; i < vector.length; i++) {
        squared += vector[i] * vector[i]
    }
    return squared
}

// VVAI v1 measures the tolerance on the squared length, not its square root.
export const isUnitVector = (vector: Float32Array) => Math.abs(squaredNorm(vector) - 1) <= 0.0001

export const unitVector = (vector: Float32Array, dimensions?: number) => {
    if (!(vector instanceof Float32Array)) {
        throw new TypeError('Expected Float32Array embeddings')
    }
    if (!vector.length || (dimensions !== undefined && dimensions !== vector.length)) {
        throw new RangeError('Inconsistent embedding dimensions')
    }
    const squared = squaredNorm(vector)
    if (!Number.isFinite(squared) || !squared) {
        throw new RangeError('Embeddings must be finite and non-zero')
    }
    const norm = Math.sqrt(squared)
    return vector.map(value => value / norm)
}

export const similarity = (a: Float32Array, b: Float32Array) => {
    let dot = 0
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i]
    }
    return Math.max(-1, Math.min(1, dot))
}

export const combinedSignal = (controller: AbortController, signal?: AbortSignal) => signal
    ? AbortSignal.any([controller.signal, signal])
    : controller.signal

// Custom encoders and progress callbacks may ignore cancellation or abort synchronously.
export const abortable = async <T>(pending: Promise<T>, signal: AbortSignal) => {
    let abort: () => void
    const cancelled = new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason)
        if (signal.aborted) {
            abort()
        }
        else {
            signal.addEventListener('abort', abort, { once: true })
        }
    })
    try {
        return await Promise.race([cancelled, pending])
    }
    finally {
        signal.removeEventListener('abort', abort!)
    }
}
