import type { TranscriptionInput } from './types/transcription'
import { recordingLimits, waitForMedia } from './media'
import { MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, TRANSCRIPTION_SAMPLE_RATE } from './types/transcription'

const checkLength = (length: number) => {
    if (!length || length > MAX_AUDIO_SECONDS * TRANSCRIPTION_SAMPLE_RATE) {
        throw new RangeError(`Provide non-empty audio up to ${MAX_AUDIO_SECONDS} seconds`)
    }
}

const decode = async (blob: Blob, signal: AbortSignal) => {
    if (!(blob instanceof Blob)) {
        throw new TypeError('Provide a local audio file, Blob or mono Float32Array')
    }
    if (!blob.size || blob.size > MAX_AUDIO_BYTES) {
        throw new RangeError('Choose a non-empty audio file up to 25 MiB')
    }
    if (typeof OfflineAudioContext === 'undefined') {
        throw new DOMException('Audio decoding requires Web Audio', 'NotSupportedError')
    }
    const data = await waitForMedia(blob.arrayBuffer(), signal)
    signal.throwIfAborted()
    const context = new OfflineAudioContext(1, 1, TRANSCRIPTION_SAMPLE_RATE)
    const decoded = await waitForMedia(context.decodeAudioData(data), signal)
    signal.throwIfAborted()
    const limit = recordingLimits.get(blob)
    const length = limit === undefined ? decoded.length : Math.min(decoded.length, Math.ceil(limit * TRANSCRIPTION_SAMPLE_RATE))
    checkLength(length)
    const mono = new Float32Array(length)
    for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
        const samples = decoded.getChannelData(channel)
        for (let i = 0; i < mono.length; i++) {
            mono[i] += samples[i] / decoded.numberOfChannels
        }
    }
    return mono
}

export const audioSamples = async (input: TranscriptionInput, signal: AbortSignal) => {
    signal.throwIfAborted()
    let samples: Float32Array<ArrayBuffer>
    if (input instanceof Float32Array) {
        checkLength(input.length)
        // Never transfer a caller-owned buffer or detach its sibling views.
        samples = new Float32Array(input)
    }
    else {
        samples = await decode(input, signal)
    }
    signal.throwIfAborted()
    let audible = false
    for (const sample of samples) {
        if (!Number.isFinite(sample)) {
            throw new TypeError('Audio samples must be finite')
        }
        if (sample !== 0) {
            audible = true
        }
    }
    if (!audible) {
        throw new RangeError('The audio contains only silence')
    }
    return samples
}
