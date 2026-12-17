import assert from 'node:assert/strict'

// Exercise the actual web queues in isolation, without downloading a model.
// Keep this check when upgrading Transformers.js to know when to drop the patch.
globalThis.self = { constructor: { name: 'DedicatedWorkerGlobalScope' } }
globalThis.fetch = () => assert.fail('Unexpected network request')
let loads = 0
let runs = 0
globalThis[Symbol.for('onnxruntime')] = {
    env: {},
    InferenceSession: {
        async create() {
            if (++loads === 1) {
                throw new Error('Failed to load')
            }
            return {
                inputNames: [],
                async run() {
                    if (++runs === 1) {
                        throw new Error('Failed to run')
                    }
                    return {}
                },
            }
        },
    },
}
const web = new URL('transformers.web.js', import.meta.resolve('@huggingface/transformers'))
const { env, LogLevel, PreTrainedModel } = await import(web.href)
env.logLevel = LogLevel.NONE
env.useCustomCache = true
env.customCache = { match: async () => new Response('stub'), put: async () => {} }
const load = () => PreTrainedModel.from_pretrained('test', { config: { model_type: 'custom' }, device: 'auto', dtype: 'fp32' })
await assert.rejects(load(), /Failed to load/)
const model = await load()
const first = model({})
const second = model({})
await assert.rejects(first, /Failed to run/)
await assert.doesNotReject(second)
assert.equal(loads, 2)
assert.equal(runs, 2)
console.log('PASS: web ONNX load and inference queues recover after rejection')
