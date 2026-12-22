import { expect, it, vi } from 'vitest'
import { models, Translator } from '../src'
import TranslatorWorker from '../src/workers/translator?worker'

const runtime = vi.hoisted(() => ({
    interrupt: vi.fn(),
    pipeline: vi.fn(),
}))

vi.mock('@huggingface/transformers', () => ({
    env: {},
    LogLevel: { NONE: 50 },
    pipeline: async (...args: unknown[]) => {
        const translate = await runtime.pipeline(...args)
        translate.model ??= { forward: async () => ({}) }
        return translate
    },
    TextStreamer: class {
        constructor(_tokenizer: unknown, readonly options: { callback_function: (chunk: string) => void }) {}
    },
    InterruptableStoppingCriteria: class {
        interrupted = false
        interrupt() {
            this.interrupted = true
            runtime.interrupt()
        }
    },
    StoppingCriteriaList: class extends Array {},
}))

it.each([
    ['test/custom', 'refs/pr/42'],
    ['Xenova/opus-mt-en-it', models['Xenova/opus-mt-en-it'].revision],
])('uses the same revision for the %s pipeline and metadata requests', async (model, expected) => {
    const { env } = await import('@huggingface/transformers')
    const worker = new TranslatorWorker()
    runtime.pipeline.mockResolvedValueOnce(vi.fn())
    try {
        const ready = new Promise((resolve, reject) => {
            worker.onmessage = ({ data }) => data.status === 'ready' ? resolve(data) : reject(data.error)
        })
        worker.postMessage({ action: 'init', model, options: { revision: 'refs/pr/42' } })
        await ready
        expect(runtime.pipeline).toHaveBeenLastCalledWith('translation', model, expect.objectContaining({ revision: expected }))
        expect(env.remotePathTemplate).toBe(`{model}/resolve/${encodeURIComponent(expected)}/`)
    }
    finally {
        worker.terminate()
    }
})

it.each(['Xenova/opus-mt-it-en', 'Xenova/opus-mt-en-it', 'test/custom'])('limits sampling only on the pinned OPUS models: %s', async (model) => {
    const run = vi.fn().mockResolvedValue([{ translation_text: 'text' }])
    runtime.pipeline.mockResolvedValueOnce(run)
    const from = model.endsWith('it-en') ? 'it' : 'en'
    const translator = new Translator({ model, from, to: from === 'it' ? 'en' : 'it' })
    try {
        await translator.translate('input')
        expect(run.mock.calls[0][1].num_beams).toBe(model === 'test/custom' ? undefined : 1)
    }
    finally {
        translator.terminate()
    }
})

it('processes cancellation before a warm translation finishes its microtask loop', async () => {
    const controller = new AbortController()
    const step = { forward: async (_input: unknown) => ({}) }
    const finished = Promise.withResolvers<void>()
    let completed = 0
    const run = vi.fn().mockImplementationOnce(async (_text, { stopping_criteria }) => {
        let elapsed = performance.now()
        const clock = vi.spyOn(performance, 'now').mockImplementation(() => elapsed)
        try {
            setTimeout(() => controller.abort(), 0)
            for (let i = 0; i < 10; i++) {
                elapsed += 100
                await step.forward({})
                if (stopping_criteria[0].interrupted) {
                    break
                }
                completed++
            }
            return [{ translation_text: 'old' }]
        }
        finally {
            clock.mockRestore()
            finished.resolve()
        }
    }).mockResolvedValue([{ translation_text: 'Nuovo' }])
    runtime.pipeline.mockResolvedValueOnce(Object.assign(run, { model: step }))
    const translator = new Translator({ model: 'Xenova/opus-mt-en-it', from: 'en', to: 'it' })
    try {
        await expect(translator.translate('Old', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
        await expect(translator.translate('New')).resolves.toMatchObject({ output: 'Nuovo' })
        await finished.promise
        expect(completed).toBeLessThan(10)
    }
    finally {
        runtime.interrupt.mockClear()
        translator.terminate()
    }
})

it('recovers after a translation error with a non-cloneable cause', async () => {
    const failure = new RangeError('Translation failed', { cause: { retry: () => true } })
    const run = vi.fn().mockRejectedValueOnce(failure).mockResolvedValue([{ translation_text: 'Testo' }])
    runtime.pipeline.mockResolvedValueOnce(run)
    const translator = new Translator({ model: 'Xenova/opus-mt-en-it', from: 'en', to: 'it' })
    try {
        await expect(translator.translate('Text')).rejects.toMatchObject({ name: 'RangeError', message: 'Translation failed' })
        await expect(translator.translate('Text')).resolves.toMatchObject({ output: 'Testo' })
    }
    finally {
        translator.terminate()
    }
})

it('runs the translation worker with a local stub pipeline, including retry and interruption', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')))
    const translator = new Translator({ model: 'test-model' })
    const languages = { from: 'en', to: 'it' }
    const onUpdate = vi.fn()
    runtime.pipeline.mockImplementationOnce(async (_task, _model, { progress_callback }) => {
        progress_callback({ status: 'ready' })
        throw new Error('construction failed')
    })
    const translate = vi.fn(async (_text, { streamer }) => {
        streamer.options.callback_function('it ')
        streamer.options.callback_function('<b>works</b>')
        return [{ translation_text: 'it <b>works</b>' }]
    })
    runtime.pipeline.mockResolvedValueOnce(translate)
    try {
        await expect(translator.init()).rejects.toThrow('construction failed')
        expect(translator.ready).toBe(false)
        const result = await translator.translate('hello', { ...languages, onUpdate })
        expect(result.output).toBe('it <b>works</b>')
        expect(onUpdate).toHaveBeenLastCalledWith({ status: 'update', output: result.output, key: result.key })
        expect(runtime.pipeline).toHaveBeenLastCalledWith('translation', 'test-model', expect.objectContaining({ device: 'wasm' }))
        const controller = new AbortController()
        const task = translator.translate('again', { ...languages, signal: controller.signal, onUpdate: () => controller.abort() })
        await expect(task).rejects.toMatchObject({ name: 'AbortError' })
        expect(runtime.interrupt).toHaveBeenCalledOnce()
    }
    finally {
        translator.terminate()
        vi.unstubAllGlobals()
    }
})
