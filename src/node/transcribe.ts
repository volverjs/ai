import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import type { Transcript } from '../types/transcription.js'
import type { Speech } from './protocol.js'
import { Buffer } from 'node:buffer'
import { availableParallelism } from 'node:os'
import { setImmediate } from 'node:timers/promises'
import { deflateSync } from 'node:zlib'
import { env, LogLevel, pipeline } from '@huggingface/transformers'
import { models } from '../models.js'
import { TRANSCRIPTION_SAMPLE_RATE as rate } from '../types/transcription.js'
import { allowCancellation } from '../workers/runtime.js'
import { transcribe } from '../workers/whisper.js'
import { verifiedDirectory } from './assets.js'
import { decodeWave } from './wave.js'

// Split only on digital silence, never on a volume threshold that could discard quiet speech.
function* passages(samples: Float32Array) {
    if (samples.length <= 30 * rate) {
        yield { start: 0, end: samples.length }
        return
    }
    const padding = rate / 4
    let start = 0
    let end = 0
    for (let i = 0; i < samples.length; i++) {
        if (samples[i] === 0) {
            continue
        }
        const gap = i - end
        if (!end) {
            start = Math.max(0, i - padding)
        }
        else if (gap >= rate / 5) {
            const cut = i - Math.min(Math.floor(gap / 2), padding)
            // Bound the number of encoder passes on inputs with frequent pauses.
            if (cut - start >= 5 * rate) {
                yield { start, end: Math.min(cut, end + padding) }
                start = cut
            }
        }
        end = i + 1
    }
    if (end) {
        yield { start, end: Math.min(samples.length, end + padding) }
    }
}

const repetitive = (text: string) => {
    // Use overlapping windows so ordinary long prose does not dilute a short decoder loop.
    const bytes = Buffer.from(text)
    for (let i = 0; i + 96 <= bytes.length; i += 128) {
        const block = bytes.subarray(i, i + 256)
        if (block.length > 2.4 * deflateSync(block).length) {
            return true
        }
    }
    return false
}

const appendCues = (output: Transcript, part: Transcript, start: number, end: number) => {
    for (const cue of part.segments) {
        const begin = start / rate + cue.start
        const finish = Math.min(end / rate, start / rate + cue.end)
        if (Math.round(finish * 1000) > Math.round(begin * 1000)) {
            output.segments.push({ ...cue, start: begin, end: finish })
        }
    }
}

export const transcribeRecording = async (recognize: AutomaticSpeechRecognitionPipeline, samples: Float32Array, language: string, signal: AbortSignal) => {
    const output: Transcript = { language, duration: samples.length / rate, text: '', segments: [] }
    const text: string[] = []
    const check = () => signal.throwIfAborted()
    for (const { start, end } of passages(samples)) {
        await setImmediate()
        const audio = samples.subarray(start, end)
        let part = await transcribe(recognize, audio, language, check, true)
        if (repetitive(part.text)) {
            output.repetitionDetected = true
            await setImmediate()
            const retry = await transcribe(recognize, audio, language, check, true, 1.12)
            if (retry.text && !retry.incomplete && !repetitive(retry.text)) {
                part = retry
            }
            else {
                output.incomplete = true
            }
        }
        if (part.incomplete) {
            output.incomplete = true
        }
        if (part.text) {
            text.push(part.text)
        }
        appendCues(output, part, start, end)
    }
    output.text = text.join(' ')
    return output
}

export const load = async (modelPath: string) => {
    const id = 'Xenova/whisper-tiny'
    const info = models[id]
    const directory = await verifiedDirectory(modelPath, id, info)
    env.allowRemoteModels = false
    env.useFSCache = false
    env.logLevel = LogLevel.NONE
    const recognize = await pipeline('automatic-speech-recognition', directory, {
        local_files_only: true,
        device: 'cpu',
        dtype: info.dtype,
        session_options: { intraOpNumThreads: Math.min(4, availableParallelism()) },
    })
    allowCancellation(recognize.model)
    return async ({ input, language }: Speech, signal: AbortSignal) => {
        const samples = input instanceof Float32Array ? input : decodeWave(input)
        return transcribeRecording(recognize, samples, language, signal)
    }
}
