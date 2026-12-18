import type { MicrophoneRecording } from '../microphone'
import type { TranscriptionOptions } from '../models'
import type { Transcript, TranscriptionInput, TranscriptionRequest } from '../types'
import { computed, getCurrentScope, shallowRef } from 'vue'
import { startMicrophone } from '../microphone'
import { runtimeOptions } from '../models'
import { Transcription } from '../Transcription'
import { useLatest } from './useLatest'
import { createWorkerPool, useWorkerState } from './useWorker'

const acquire = createWorkerPool<Transcription>()

export const useTranscription = (options: TranscriptionOptions & { global?: boolean }) => {
    const key = JSON.stringify([options.model, runtimeOptions(options)])
    const transcription = acquire(() => new Transcription(options), options.global, key)
    const { init: initialize, ...state } = useWorkerState(transcription)
    const init = () => initialize(signal => transcription.init({ signal }))
    const { run, ...operation } = useLatest<Transcript | undefined>(undefined)
    const scope = getCurrentScope()
    const transcribe = (input: TranscriptionInput, { language }: Pick<TranscriptionRequest, 'language'>) =>
        run(async (signal) => {
            if (scope && !scope.active) {
                return undefined
            }
            return (await transcription.transcribe(input, { language, signal })).output
        })
    return { init, transcribe, ...state, ...operation }
}

export const useMicrophone = () => {
    const scope = getCurrentScope()
    const active = shallowRef<MicrophoneRecording>()
    const { run, ...operation } = useLatest<Blob | undefined>(undefined)
    const record = (maxSeconds?: number) => run(async (signal) => {
        if (scope && !scope.active) {
            return undefined
        }
        active.value = undefined
        const session = await startMicrophone({ signal, maxSeconds })
        try {
            if (!signal.aborted) {
                active.value = session
            }
            return await session.result
        }
        finally {
            if (active.value === session) {
                active.value = undefined
            }
        }
    })
    const stop = () => {
        if (active.value) {
            active.value.stop()
        }
        else {
            operation.cancel()
        }
    }
    const isRecording = computed(() => !!active.value)
    return { record, stop, isRecording, ...operation }
}
