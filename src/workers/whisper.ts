import type { AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers'
import type { Transcript, TranscriptSegment } from '../types/transcription.js'
import { TextStreamer } from '@huggingface/transformers'
import { TRANSCRIPTION_SAMPLE_RATE } from '../types/transcription.js'

type Chunk = { timestamp: [number | null, number | null], text: string }

const segmentsFor = (chunks: Chunk[], duration: number, markTail: boolean) => {
    const segments: TranscriptSegment[] = []
    let previous = 0
    for (const [i, chunk] of chunks.entries()) {
        const text = chunk.text.trim()
        const start = Math.max(previous, chunk.timestamp[0] ?? previous)
        const end = Math.min(duration, chunk.timestamp[1] ?? chunks[i + 1]?.timestamp[0] ?? duration)
        if (text && Number.isFinite(start) && Number.isFinite(end) && Math.round(end * 1000) > Math.round(start * 1000)) {
            const cue: TranscriptSegment = { start, end, text }
            if (markTail && i === chunks.length - 1) {
                cue.estimatedEnd = true
            }
            segments.push(cue)
            previous = end
        }
    }
    return segments
}

export const transcribe = async (recognize: AutomaticSpeechRecognitionPipeline, samples: Float32Array, language: string, check: () => void, retryIncomplete = false, repetitionPenalty?: number): Promise<Transcript> => {
    const duration = samples.length / TRANSCRIPTION_SAMPLE_RATE
    // Whisper 4.3.2 forwards streamer callbacks, but not stopping_criteria, to its seek loop.
    const run = async (audio: Float32Array, timestamps: boolean) => {
        check()
        const result = await recognize(audio, {
            language,
            task: 'transcribe',
            return_timestamps: timestamps,
            chunk_length_s: 30,
            stride_length_s: 5,
            ...(repetitionPenalty !== undefined && { repetition_penalty: repetitionPenalty }),
            streamer: new TextStreamer(recognize.tokenizer, { callback_function: check, token_callback_function: check }),
        })
        check()
        return result
    }
    const result = await run(samples, true)
    const chunks = result.chunks ?? []
    const openTail = retryIncomplete && chunks.at(-1)?.timestamp[1] === null
    const segments = segmentsFor(chunks, duration, openTail)
    const transcript = { language, duration, text: result.text.trim(), segments }
    if (!openTail) {
        return transcript
    }
    // Re-decode only the open tail. Never overwrite completed cues or guess a text boundary.
    const cue = segments.at(-1)
    if (!cue?.estimatedEnd || !transcript.text.endsWith(cue.text)) {
        return { ...transcript, incomplete: true }
    }
    const tail = samples.subarray(Math.round(cue.start * TRANSCRIPTION_SAMPLE_RATE))
    const text = (await run(tail, false)).text.trim()
    if (!text) {
        return { ...transcript, incomplete: true }
    }
    transcript.text = transcript.text.slice(0, -cue.text.length) + text
    cue.text = text
    return transcript
}
