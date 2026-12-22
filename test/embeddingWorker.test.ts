import { expect, it, vi } from 'vitest'
import { Embedding, models } from '../src'

const runtime = vi.hoisted(() => ({ pipeline: vi.fn() }))
vi.mock('@huggingface/transformers', () => ({ env: {}, LogLevel: { NONE: 50 }, pipeline: runtime.pipeline }))

it('reports non-cloneable load and inference errors and still accepts a retry', async () => {
    const failure = new RangeError('failed', { cause: { retry: () => true } })
    const extract = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue({ data: new Float32Array(384), dims: [1, 384] })
    runtime.pipeline.mockRejectedValueOnce(failure).mockResolvedValueOnce(extract)
    const embedding = new Embedding({ model: 'Xenova/all-MiniLM-L6-v2' })
    try {
        for (const text of ['load', 'infer']) {
            await expect(embedding.embed(text)).rejects.toMatchObject({ name: 'RangeError', message: 'failed' })
        }
        expect((await embedding.embed('retry')).output[0]).toHaveLength(384)
    }
    finally {
        embedding.terminate()
    }
})

it('pins the embedding pipeline, checks dimensions and returns independent normalized rows in order', async () => {
    const model = 'Xenova/all-MiniLM-L6-v2'
    const data = new Float32Array(768)
    data[0] = 1
    data[385] = 1
    const extract = vi.fn().mockResolvedValueOnce({ data, dims: [1, 768] }).mockResolvedValue({ data, dims: [2, 384] })
    runtime.pipeline.mockReset().mockResolvedValue(extract)
    const embedding = new Embedding({ model })
    try {
        await expect(embedding.embed(['a', 'b'])).rejects.toThrow('tensor')
        const { output } = await embedding.embed(['a', 'b'])
        expect(runtime.pipeline).toHaveBeenCalledExactlyOnceWith('feature-extraction', model, expect.objectContaining({
            revision: models[model].revision,
            device: 'wasm',
            dtype: 'q8',
        }))
        expect(extract).toHaveBeenLastCalledWith(['a', 'b'], { pooling: 'mean', normalize: true })
        expect(output).toHaveLength(2)
        expect(output[0]).toHaveLength(384)
        expect(output[0][0]).toBe(1)
        expect(output[1][1]).toBe(1)
        expect(data.byteLength).toBe(3072)
    }
    finally {
        embedding.terminate()
    }
})
