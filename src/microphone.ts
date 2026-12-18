import { waitForAudio } from './audio'
import { MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS } from './types/transcription'

export type MicrophoneRecording = {
    result: Promise<Blob>
    stop: () => void
    cancel: () => void
}

const release = (stream: MediaStream) => {
    for (const track of stream.getTracks()) {
        track.stop()
    }
}

const capture = (stream: MediaStream, signal: AbortSignal, seconds: number): MicrophoneRecording => {
    const recorder = new MediaRecorder(stream)
    const chunks: Blob[] = []
    let resolve: (value: Blob) => void
    let reject: (error: unknown) => void
    const result = new Promise<Blob>((accept, decline) => {
        resolve = accept
        reject = decline
    })
    let bytes = 0
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const stop = () => {
        if (stopped) {
            return
        }
        stopped = true
        clearTimeout(timer)
        try {
            if (recorder.state !== 'inactive') {
                recorder.stop()
            }
        }
        catch (error) {
            fail(error)
        }
        finally {
            release(stream)
        }
    }
    const cleanup = () => {
        signal.removeEventListener('abort', abort)
        recorder.ondataavailable = null
        recorder.onerror = null
        recorder.onstop = null
        chunks.length = 0
        stop()
    }
    function fail(error: unknown) {
        cleanup()
        reject(error)
    }
    function abort() {
        fail(signal.reason)
    }
    recorder.ondataavailable = ({ data }) => {
        bytes += data.size
        if (bytes > MAX_AUDIO_BYTES) {
            fail(new RangeError('Recording exceeds 25 MiB'))
        }
        else if (data.size) {
            chunks.push(data)
        }
    }
    recorder.onerror = () => fail(new Error('Microphone recording failed'))
    recorder.onstop = () => {
        if (!bytes) {
            fail(new Error('The microphone produced no audio'))
            return
        }
        const blob = new Blob(chunks, { type: chunks[0].type || recorder.mimeType })
        cleanup()
        resolve(blob)
    }
    recorder.start(1000)
    timer = setTimeout(stop, seconds * 1000)
    signal.addEventListener('abort', abort, { once: true })
    return { result, stop, cancel: () => fail(new DOMException('Recording cancelled', 'AbortError')) }
}

export const startMicrophone = async ({ signal = new AbortController().signal, maxSeconds = 120 }: {
    signal?: AbortSignal
    maxSeconds?: number
} = {}): Promise<MicrophoneRecording> => {
    signal.throwIfAborted()
    if (!Number.isFinite(maxSeconds) || maxSeconds <= 0 || maxSeconds > MAX_AUDIO_SECONDS) {
        throw new RangeError(`Choose a recording limit up to ${MAX_AUDIO_SECONDS} seconds`)
    }
    if (!globalThis.navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new DOMException('Microphone recording requires MediaRecorder in a secure context', 'NotSupportedError')
    }
    // Permission prompts cannot be aborted, so a late stream must still be released.
    let granted: MediaStream | undefined
    const pending = navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
        if (signal.aborted) {
            release(stream)
            throw signal.reason
        }
        granted = stream
        return stream
    })
    try {
        const stream = await waitForAudio(pending, signal)
        signal.throwIfAborted()
        return capture(stream, signal, maxSeconds)
    }
    catch (error) {
        if (granted) {
            release(granted)
        }
        throw error
    }
}
