import { availableParallelism } from 'node:os'
import { setImmediate } from 'node:timers/promises'
import { AutoModelForSeq2SeqLM, AutoTokenizer, env, InterruptableStoppingCriteria, LogLevel, StoppingCriteriaList, Tensor } from '@huggingface/transformers'
import { models } from '../models.js'
import { isNodeTranslationModel, verifiedDirectory } from './assets.js'
import { TranslationLimitError } from './protocol.js'

export const load = async (modelPath: string, id: string) => {
    if (!isNodeTranslationModel(id)) {
        throw new RangeError('Unsupported translation model')
    }
    const info = models[id]
    const directory = await verifiedDirectory(modelPath, id, info)
    env.allowRemoteModels = false
    env.useFSCache = false
    env.logLevel = LogLevel.NONE
    const options = { local_files_only: true, device: 'cpu', dtype: info.dtype } as const
    const tokenizer = await AutoTokenizer.from_pretrained(directory, options)
    const limit = tokenizer.model_max_length
    if (limit !== 512) {
        throw new RangeError('Unexpected OPUS context length')
    }
    const model = await AutoModelForSeq2SeqLM.from_pretrained(directory, {
        ...options,
        session_options: { intraOpNumThreads: Math.min(4, availableParallelism()) },
    })
    const translate = async (text: string, criteria: StoppingCriteriaList, signal: AbortSignal) => {
        // The high-level translation pipeline truncates long input silently.
        const inputs = tokenizer(text, { truncation: false })
        try {
            if (inputs.input_ids.dims[1] > limit) {
                throw new TranslationLimitError()
            }
            const tokens = await model.generate({ ...inputs, num_beams: 1, max_length: limit, stopping_criteria: criteria })
            if (!(tokens instanceof Tensor)) {
                throw new TypeError('Expected translation token IDs')
            }
            try {
                signal.throwIfAborted()
                // OPUS forces an end token at the limit, even for an incomplete sentence.
                if (tokens.dims[1] >= limit) {
                    throw new TranslationLimitError()
                }
                const [output] = tokenizer.batch_decode(tokens, { skip_special_tokens: true })
                if (!output?.trim()) {
                    throw new Error('Empty translation')
                }
                return output.trim()
            }
            finally {
                tokens.dispose()
            }
        }
        finally {
            for (const input of Object.values(inputs)) {
                input.dispose()
            }
        }
    }

    return async (texts: string[], signal: AbortSignal) => {
        const interrupt = new InterruptableStoppingCriteria()
        const criteria = new StoppingCriteriaList()
        criteria.push(interrupt)
        const abort = () => interrupt.interrupt()
        signal.addEventListener('abort', abort, { once: true })
        try {
            const output: string[] = []
            for (const text of texts) {
                await setImmediate()
                signal.throwIfAborted()
                output.push(await translate(text, criteria, signal))
            }
            return output
        }
        finally {
            signal.removeEventListener('abort', abort)
        }
    }
}
