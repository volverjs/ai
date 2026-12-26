import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { Embedding, LanguageDetector, RemoveBackground, SemanticSearch } from '@volverjs/ai/node'
import sharp from 'sharp'

const original = Buffer.from([48, 96, 144, 128])
const png = await sharp(original, { raw: { width: 1, height: 1, channels: 4 } }).png().toBuffer()
assert.deepEqual(await sharp(png).raw().toBuffer(), original)

// A single float32 Identity node (IR 8, opset 13) exercises the real native CPU provider without a model download.
const identity = Buffer.from('08084202100d3a3b0a100a017812017922084964656e746974791205736d6f6b655a0f0a0178120a0a08080112040a020801620f0a0179120a0a08080112040a020801', 'hex')
process.env.ORT_DISABLE_TELEMETRY = '1'
const { InferenceSession, Tensor, env } = createRequire(import.meta.resolve('@huggingface/transformers'))('onnxruntime-node')
const session = await InferenceSession.create(identity, { executionProviders: ['cpu'], intraOpNumThreads: 1 })
try {
    const { y } = await session.run({ x: new Tensor('float32', Float32Array.of(42), [1]) })
    assert.deepEqual([...y.data], [42])
}
finally {
    await session.release()
}

const root = await mkdtemp(join(tmpdir(), 'native consumer '))
const detector = new LanguageDetector()
const encoder = new Embedding({ model: 'Xenova/all-MiniLM-L6-v2', modelPath: root })
const remover = new RemoveBackground({ modelPath: root, maxPending: 2 })
try {
    await assert.rejects(remover.predictMask(Buffer.alloc(0)), { code: 'ERR_AI_IMAGE_INVALID' })
    await assert.rejects(remover.predictMask(png, { guideMask: { width: 1, height: 1, data: original } }), { code: 'ERR_AI_GUIDE_MASK' })
    await assert.rejects(remover.predictPixels(png, { type: 'image/png' }), TypeError)
    const missing = /Cannot load the local model/
    await Promise.all([
        assert.rejects(remover.predictPixels(png, { guideMask: { width: 1, height: 1, data: original.subarray(3), feather: 4 } }), missing),
        assert.rejects(remover.predictMask(png), missing),
        assert.rejects(remover.predict(png), { code: 'ERR_AI_BUSY' }),
    ])
    assert.equal(remover.ready, false)
    const { output } = await detector.detect('Good morning, how are you?')
    assert.equal(output[0]?.detectedLanguage, 'en')
    await assert.rejects(encoder.init(), /Cannot load the local model/)
    const index = new SemanticSearch({ indexIdentity: 'fixture', dimensions: 2, embed: async () => ({ output: [Float32Array.of(1, 0)] }) })
    const items = [{ id: 1, title: 'Desk lamp' }]
    const selection = { id: 'id', fields: ['title'] }
    await index.index(items, selection)
    const path = join(root, 'catalog.vvai')
    await index.saveIndex(path)
    await assert.rejects(index.saveIndex(path), { code: 'EEXIST' })
    index.clear()
    await index.importIndex(await readFile(path), items, selection)
    assert.equal((await index.search('lamp', { mode: 'keyword' }))[0].id, 1)
}
finally {
    await Promise.all([remover.terminate(), encoder.terminate(), detector.terminate()])
    await rm(root, { force: true, recursive: true })
}
console.log(`PASS: ${process.platform}/${process.arch} Node ${process.version}, Sharp ${sharp.versions.sharp}, ONNX ${env.versions.node}, raw cutout validation and queue, ELD, child process and VVAI`)
