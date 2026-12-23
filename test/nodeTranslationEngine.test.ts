// @vitest-environment node
import { getEventListeners } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { TranslationLimitError } from '../src/node/protocol'
import { load } from '../src/node/translate'

const runtime = vi.hoisted(() => ({
    generate: vi.fn(),
    tokenize: vi.fn(),
    decode: vi.fn(),
    interrupt: vi.fn(),
    disposeInput: vi.fn(),
    disposeOutput: vi.fn(),
    Tensor: class {
        constructor(readonly dims: number[]) {}
        dispose() { runtime.disposeOutput() }
    },
}))

vi.mock('../src/node/assets', () => ({ isNodeTranslationModel: () => true, verifiedDirectory: async () => '/mirror' }))
vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    AutoModelForSeq2SeqLM: { from_pretrained: async () => ({ generate: runtime.generate }) },
    AutoTokenizer: { from_pretrained: async () => Object.assign(runtime.tokenize, { model_max_length: 512, batch_decode: runtime.decode }) },
    InterruptableStoppingCriteria: class { interrupt = runtime.interrupt },
    StoppingCriteriaList: Array,
    Tensor: runtime.Tensor,
}))

const model = 'Xenova/opus-mt-it-en'
beforeEach(() => {
    vi.resetAllMocks()
    runtime.tokenize.mockReturnValue({ input_ids: { dims: [1, 4], dispose: runtime.disposeInput }, attention_mask: { dispose: runtime.disposeInput } })
    runtime.generate.mockResolvedValue(new runtime.Tensor([1, 5]))
    runtime.decode.mockReturnValue(['Translated'])
})

it('rejects forced end tokens at the output limit and releases both token and input tensors', async () => {
    const translate = await load('/mirror', model)
    const { signal } = new AbortController()
    runtime.generate.mockResolvedValueOnce(new runtime.Tensor([1, 512]))
    await expect(translate(['text'], signal)).rejects.toBeInstanceOf(TranslationLimitError)
    expect(runtime.tokenize).toHaveBeenCalledWith('text', { truncation: false })
    expect(runtime.generate).toHaveBeenCalledWith(expect.objectContaining({ num_beams: 1, max_length: 512 }))
    expect(runtime.decode).not.toHaveBeenCalled()
    expect(runtime.disposeInput).toHaveBeenCalledTimes(2)
    expect(runtime.disposeOutput).toHaveBeenCalledOnce()
    expect(getEventListeners(signal, 'abort')).toHaveLength(0)
    expect(await translate(['retry'], signal)).toEqual(['Translated'])
})

it('interrupts active generation, discards partial text and never starts the next passage', async () => {
    const translate = await load('/mirror', model)
    const controller = new AbortController()
    runtime.generate.mockImplementationOnce(async () => {
        controller.abort()
        return new runtime.Tensor([1, 2])
    })
    await expect(translate(['first', 'unstarted'], controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(runtime.interrupt).toHaveBeenCalledOnce()
    expect(runtime.generate).toHaveBeenCalledOnce()
    expect(runtime.decode).not.toHaveBeenCalled()
    expect(runtime.disposeInput).toHaveBeenCalledTimes(2)
    expect(runtime.disposeOutput).toHaveBeenCalledOnce()
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0)
})
