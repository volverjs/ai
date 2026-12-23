import type { TranscriptionOptions } from '../models.js'
import type { WorkerProgressEvent } from './worker.js'

export const TRANSCRIPTION_SAMPLE_RATE = 16000
export const MAX_AUDIO_SECONDS = 300
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

export type TranscriptionInput = Blob | Float32Array
export type TranscriptSegment = { start: number, end: number, text: string, estimatedEnd?: true }
export type Transcript = {
    language: string
    duration: number
    text: string
    segments: TranscriptSegment[]
    incomplete?: true
    /** Node retried a passage with unusually repetitive text. Review intentional repetitions. */
    repetitionDetected?: true
}
export type TranscriptionRequest = {
    language: string
    signal?: AbortSignal
    onProgress?: (event: WorkerProgressEvent) => void
}
export type TranscriptionInputEvent
    = | { action: 'init', options: TranscriptionOptions }
        | { action: 'transcribe', key: string, samples: Float32Array, language: string }
        | { action: 'cancel', key: string }
