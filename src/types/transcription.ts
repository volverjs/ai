import type { TranscriptionOptions } from '../models'
import type { WorkerProgressEvent } from './worker'

export const TRANSCRIPTION_SAMPLE_RATE = 16000
export const MAX_AUDIO_SECONDS = 300
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

export type TranscriptionInput = Blob | Float32Array
export type TranscriptSegment = { start: number, end: number, text: string }
export type Transcript = { language: string, duration: number, text: string, segments: TranscriptSegment[] }
export type TranscriptionRequest = {
    language: string
    signal?: AbortSignal
    onProgress?: (event: WorkerProgressEvent) => void
}
export type TranscriptionInputEvent
    = | { action: 'init', options: TranscriptionOptions }
        | { action: 'transcribe', key: string, samples: Float32Array, language: string }
        | { action: 'cancel', key: string }
