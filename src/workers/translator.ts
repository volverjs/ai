import type { TranslationPipeline } from '@huggingface/transformers'
import type { TranslatorInputEvent, TranslatorTranslateEvent } from '../types'
import { InterruptableStoppingCriteria, pipeline, StoppingCriteriaList, TextStreamer } from '@huggingface/transformers'
import { TranslatorAction, WorkerStatus } from '../types'
import { loadOptions, reportProgress } from './runtime'

let translator: TranslationPipeline
const active = new Map<string, InterruptableStoppingCriteria>()

const translate = async ({ key, text, config }: TranslatorTranslateEvent) => {
    const interrupt = new InterruptableStoppingCriteria()
    const criteria = new StoppingCriteriaList()
    criteria.push(interrupt)
    active.set(key, interrupt)
    let partial = ''
    const streamer = new TextStreamer(translator.tokenizer, {
        skip_prompt: true,
        callback_function: (chunk) => {
            if (interrupt.interrupted) {
                return
            }
            partial += chunk
            postMessage({ status: WorkerStatus.Update, output: partial, key })
        },
    })
    const options = { ...config, streamer, stopping_criteria: criteria }
    const result = await translator(text, options)
    if (!interrupt.interrupted) {
        const output = Array.isArray(result[0])
            ? result[0].map(item => item.translation_text).join(' ')
            : result[0].translation_text
        postMessage({ status: WorkerStatus.Result, output, key })
    }
}

addEventListener('message', async ({ data }: MessageEvent<TranslatorInputEvent>) => {
    if (data.action === 'cancel') {
        active.get(data.key)?.interrupt()
        return
    }
    try {
        if (data.action === TranslatorAction.Init) {
            translator = await pipeline('translation', data.model, {
                ...data.options,
                ...await loadOptions(data.model, data.runtime, data.options?.revision),
                progress_callback: reportProgress,
            })
            postMessage({ status: WorkerStatus.Ready })
        }
        else {
            await translate(data)
        }
    }
    catch (error) {
        postMessage({
            status: WorkerStatus.Error,
            error,
            key: data.action === TranslatorAction.Translate ? data.key : undefined,
        })
    }
    finally {
        if (data.action === TranslatorAction.Translate) {
            active.delete(data.key)
        }
    }
})
