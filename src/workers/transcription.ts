import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import type { TranscriptionInputEvent } from '../types'
import { pipeline } from '@huggingface/transformers'
import { modelInfo } from '../models'
import { WorkerStatus } from '../types'
import { allowCancellation, loadOptions, reportError, reportProgress } from './runtime'
import { transcribe } from './whisper'

type Job = Extract<TranscriptionInputEvent, { action: 'transcribe' }>
let recognize: AutomaticSpeechRecognitionPipeline
const active = new Map<string, Job>()
let queue = Promise.resolve()

const run = async (key: string) => {
    const job = active.get(key)
    if (!job) {
        return
    }
    const { samples, language } = job
    const check = () => {
        if (!active.has(key)) {
            throw new DOMException('Transcription cancelled', 'AbortError')
        }
    }
    try {
        const output = await transcribe(recognize, samples, language, check)
        check()
        postMessage({ status: WorkerStatus.Result, output, key })
    }
    catch (error) {
        if (active.has(key)) {
            reportError(error, 'Transcription failed', key)
        }
    }
    finally {
        active.delete(key)
    }
}

addEventListener('message', async ({ data }: MessageEvent<TranscriptionInputEvent>) => {
    if (data.action === 'cancel') {
        active.delete(data.key)
        return
    }
    if (data.action === 'transcribe') {
        // Keep only the key in the queue so cancellation releases queued audio immediately.
        const { key } = data
        active.set(key, data)
        queue = queue.then(() => run(key))
        return
    }
    try {
        const { model } = data.options
        if (modelInfo(model)?.task !== 'automatic-speech-recognition') {
            throw new TypeError('Unknown transcription model')
        }
        recognize = await pipeline('automatic-speech-recognition', model, {
            ...await loadOptions(model, data.options),
            progress_callback: reportProgress,
        })
        allowCancellation(recognize.model)
        postMessage({ status: WorkerStatus.Ready })
    }
    catch (error) {
        reportError(error, 'Transcription failed')
    }
})
