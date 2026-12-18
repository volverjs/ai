import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import type { Transcript, TranscriptionInputEvent, TranscriptSegment } from '../types'
import { pipeline, TextStreamer } from '@huggingface/transformers'
import { modelInfo } from '../models'
import { TRANSCRIPTION_SAMPLE_RATE, WorkerStatus } from '../types'
import { loadOptions, reportProgress } from './runtime'

type Job = Extract<TranscriptionInputEvent, { action: 'transcribe' }>
type Chunk = { timestamp: [number | null, number | null], text: string }
let recognize: AutomaticSpeechRecognitionPipeline
const active = new Map<string, Job>()
let queue = Promise.resolve()

const reportError = (cause: unknown, key?: string) => {
    // Runtime exceptions may carry a non-cloneable cause. A failed postMessage would strand the queue.
    let error: Error
    if (cause instanceof DOMException) {
        error = new DOMException(cause.message, cause.name)
    }
    else if (cause instanceof Error) {
        error = new Error(cause.message)
        error.name = cause.name
    }
    else {
        error = new Error('Transcription failed')
    }
    postMessage({ status: WorkerStatus.Error, key, error })
}

const segmentsFor = (chunks: Chunk[], duration: number) => {
    const segments: TranscriptSegment[] = []
    let previous = 0
    for (const [i, chunk] of chunks.entries()) {
        const text = chunk.text.trim()
        const start = Math.max(previous, chunk.timestamp[0] ?? previous)
        const end = Math.min(duration, chunk.timestamp[1] ?? chunks[i + 1]?.timestamp[0] ?? duration)
        if (text && Number.isFinite(start) && Number.isFinite(end) && Math.round(end * 1000) > Math.round(start * 1000)) {
            segments.push({ start, end, text })
            previous = end
        }
    }
    return segments
}

// Warm WASM can run every decoder step as a microtask. Only a task boundary lets cancel messages in.
const allowCancellation = (model: AutomaticSpeechRecognitionPipeline['model']) => {
    const forward = model.forward.bind(model)
    let lastYield = performance.now()
    model.forward = async (inputs) => {
        if (performance.now() - lastYield >= 50) {
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            lastYield = performance.now()
        }
        return forward(inputs)
    }
}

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
        check()
        // Whisper 4.3.2 forwards streamer callbacks, but not stopping_criteria, to its seek loop.
        const result = await recognize(samples, {
            language,
            task: 'transcribe',
            return_timestamps: true,
            chunk_length_s: 30,
            stride_length_s: 5,
            streamer: new TextStreamer(recognize.tokenizer, { callback_function: check, token_callback_function: check }),
        })
        check()
        const duration = samples.length / TRANSCRIPTION_SAMPLE_RATE
        const segments = segmentsFor(result.chunks ?? [], duration)
        const output: Transcript = { language, duration, text: result.text.trim(), segments }
        postMessage({ status: WorkerStatus.Result, output, key })
    }
    catch (error) {
        if (active.has(key)) {
            reportError(error, key)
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
        reportError(error)
    }
})
