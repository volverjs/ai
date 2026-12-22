import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { startMicrophone, Transcription } from '../src'
import { audioSamples } from '../src/audio'
import { useMicrophone } from '../src/vue'

const audio = new Blob(['synthetic audio'], { type: 'audio/webm' })
const controller = () => new AbortController()

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.useRealTimers()
})

describe('browser audio decoding', () => {
    it('decodes at 16 kHz and averages channels without playing audio', async () => {
        const decode = vi.fn().mockResolvedValue({
            numberOfChannels: 2,
            length: 2,
            getChannelData: (i: number) => i ? [0.5, 0] : [0, -1],
        })
        const context = vi.fn(class {
            decodeAudioData = decode
        })
        vi.stubGlobal('OfflineAudioContext', context)
        const mono = await audioSamples(audio, controller().signal)
        expect(context).toHaveBeenCalledExactlyOnceWith(1, 1, 16000)
        expect(decode).toHaveBeenCalledOnce()
        expect([...mono]).toEqual([0.25, -0.5])
    })

    it('rejects invalid codecs and long recordings before loading weights', async () => {
        const decode = vi.fn().mockRejectedValueOnce(new Error('codec')).mockResolvedValue({ length: 4800001 })
        vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
        const speech = new Transcription({ model: 'Xenova/whisper-tiny' })
        await expect(speech.transcribe(audio, { language: 'en' })).rejects.toThrow('codec')
        await expect(speech.transcribe(audio, { language: 'en' })).rejects.toThrow('seconds')
        expect(() => speech.worker).toThrow()
        speech.terminate()
    })

    it('stops waiting for an outstanding decode on cancellation or termination', async () => {
        const pending = Promise.withResolvers<AudioBuffer>()
        const decode = vi.fn().mockReturnValue(pending.promise)
        vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
        const speech = new Transcription({ model: 'Xenova/whisper-tiny' })
        const caller = controller()
        const first = speech.transcribe(audio, { language: 'en', signal: caller.signal })
        const second = speech.transcribe(audio, { language: 'it' })
        await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2))
        caller.abort()
        await expect(first).rejects.toMatchObject({ name: 'AbortError' })
        speech.terminate()
        await expect(second).rejects.toMatchObject({ name: 'InvalidStateError' })
        pending.reject(new Error('late codec failure'))
    })
})

const media = () => {
    const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }]
    const stream = { getTracks: () => tracks }
    const getUserMedia = vi.fn().mockResolvedValue(stream)
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    class Recorder {
        state = 'inactive'
        ondataavailable?: (event: { data: Blob }) => void
        onstop?: () => void
        onerror?: () => void
        start = vi.fn(() => {
            this.state = 'recording'
        })

        stop = vi.fn(() => {
            this.state = 'inactive'
            queueMicrotask(() => {
                this.ondataavailable?.({ data: audio })
                this.onstop?.()
            })
        })
    }
    const recorder = new Recorder()
    vi.stubGlobal('MediaRecorder', class {
        constructor() {
            return recorder
        }
    })
    const released = () => tracks.forEach(track => expect(track.stop).toHaveBeenCalledOnce())
    return { recorder, getUserMedia, stream, released }
}

describe('microphone ownership', () => {
    it('stops every track immediately and returns only the final recording', async () => {
        const { recorder, getUserMedia, released } = media()
        const session = await startMicrophone()
        expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true })
        session.stop()
        session.stop()
        released()
        expect(recorder.stop).toHaveBeenCalledOnce()
        expect((await session.result).type).toBe(audio.type)
        released()
    })

    it('releases a stream granted after the user cancels the permission prompt', async () => {
        const { getUserMedia, stream, recorder, released } = media()
        const permission = Promise.withResolvers<typeof stream>()
        getUserMedia.mockReturnValueOnce(permission.promise)
        const caller = controller()
        const pending = startMicrophone({ signal: caller.signal })
        caller.abort()
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        permission.resolve(stream)
        await vi.waitFor(released)
        expect(recorder.start).not.toHaveBeenCalled()
    })

    it('stops a stream granted just before cancellation while the recorder is still pending', async () => {
        const { released, recorder } = media()
        const caller = controller()
        const pending = startMicrophone({ signal: caller.signal })
        queueMicrotask(() => caller.abort())
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
        released()
        expect(recorder.start).not.toHaveBeenCalled()
    })

    it('stops on the configured time limit and refuses invalid limits before requesting access', async () => {
        vi.useFakeTimers()
        const { getUserMedia, released } = media()
        await expect(startMicrophone({ maxSeconds: 301 })).rejects.toThrow(RangeError)
        expect(getUserMedia).not.toHaveBeenCalled()
        const session = await startMicrophone({ maxSeconds: 2 })
        await vi.advanceTimersByTimeAsync(2000)
        released()
        expect((await session.result).size).toBe(audio.size)
    })

    it('bounds a late recorder stop without relaxing the limit on imported files', async () => {
        vi.useFakeTimers()
        const { released } = media()
        const session = await startMicrophone({ maxSeconds: 300 })
        await vi.advanceTimersByTimeAsync(300000)
        const clip = await session.result
        released()
        const samples = new Float32Array(4806720)
        samples[0] = 0.5
        samples[4800000] = 1
        vi.stubGlobal('OfflineAudioContext', class {
            decodeAudioData = async () => ({ numberOfChannels: 1, length: samples.length, getChannelData: () => samples })
        })
        const pcm = await audioSamples(clip, controller().signal)
        expect(pcm.length).toBe(4800000)
        expect(pcm[0]).toBe(0.5)
        await expect(audioSamples(clip.slice(), controller().signal)).rejects.toThrow('300 seconds')
    })

    it('releases the stream if the codec cannot start', async () => {
        const { recorder, released } = media()
        recorder.start.mockImplementationOnce(() => {
            throw new Error('unsupported codec')
        })
        await expect(startMicrophone()).rejects.toThrow('unsupported codec')
        released()
    })

    it.each(['cancel', 'abort', 'error', 'oversize'])('discards all audio and releases the microphone on %s', async (reason) => {
        const { recorder, released } = media()
        const caller = controller()
        const session = await startMicrophone({ signal: caller.signal })
        recorder.ondataavailable?.({ data: audio })
        if (reason === 'cancel') {
            session.cancel()
        }
        else if (reason === 'abort') {
            caller.abort()
        }
        else if (reason === 'oversize') {
            recorder.ondataavailable?.({ data: { size: 26 * 1024 * 1024 } as Blob })
        }
        else {
            recorder.onerror?.()
        }
        released()
        await expect(session.result).rejects.toThrow()
    })

    it('does not start capture after a stop while permission is pending', async () => {
        const { getUserMedia, stream, recorder, released } = media()
        const permission = Promise.withResolvers<typeof stream>()
        getUserMedia.mockReturnValueOnce(permission.promise)
        const scope = effectScope()
        const mic = scope.run(() => useMicrophone())!
        const pending = mic.record()
        mic.stop()
        permission.resolve(stream)
        try {
            await new Promise(resolve => setTimeout(resolve, 0))
            expect(recorder.start).not.toHaveBeenCalled()
            released()
            expect(await pending).toBeUndefined()
        }
        finally {
            scope.stop()
        }
    })

    it('does not let a retained callback request the microphone after scope disposal', async () => {
        const { getUserMedia } = media()
        const scope = effectScope()
        const mic = scope.run(() => useMicrophone())!
        scope.stop()
        const late = mic.record()
        mic.cancel()
        await late
        expect(getUserMedia).not.toHaveBeenCalled()
    })

    it('does not request access on mount, and cancels recording on Vue scope disposal', async () => {
        const { getUserMedia, released } = media()
        const scope = effectScope()
        const mic = scope.run(() => useMicrophone())!
        expect(getUserMedia).not.toHaveBeenCalled()
        const result = mic.record()
        await vi.waitFor(() => expect(mic.isRecording.value).toBe(true))
        scope.stop()
        released()
        expect(await result).toBeUndefined()
        expect(mic.result.value).toBeUndefined()
        expect(mic.isRecording.value).toBe(false)
    })
})
