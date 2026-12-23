import type { TranscriptionOptions } from './models'
import type { Transcript, TranscriptionInput, TranscriptionInputEvent, TranscriptionRequest } from './types'
import { audioSamples } from './audio'
import { modelInfo, runtimeOptions } from './models'
import { transcriptionLanguage } from './speech'
import { WorkerProxy } from './WorkerProxy'
import TranscriptionWorker from './workers/transcription?worker'

export { transcriptionLanguage, transcriptionLanguages } from './speech'

export class Transcription extends WorkerProxy<Transcript> {
    private readonly options: TranscriptionOptions
    private attached = false

    constructor(options: TranscriptionOptions) {
        super()
        if (modelInfo(options.model)?.task !== 'automatic-speech-recognition') {
            throw new TypeError('Choose a transcription model from the catalog')
        }
        this.options = { ...runtimeOptions(options), model: options.model }
    }

    public init(config?: Omit<TranscriptionRequest, 'language'>) {
        return this.initialize(() => {
            if (!this.attached) {
                this.attachWorker(new TranscriptionWorker())
                this.attached = true
            }
            this.worker.postMessage({ action: 'init', options: this.options } satisfies TranscriptionInputEvent)
        }, config)
    }

    public async transcribe(input: TranscriptionInput, config: TranscriptionRequest) {
        const { signal: caller, onProgress } = config
        const signal = this.lifetimeSignal(caller)
        signal.throwIfAborted()
        const language = transcriptionLanguage(config.language)
        if (!language) {
            throw new RangeError('Unsupported Whisper language')
        }
        const samples = await audioSamples(input, signal)
        await this.init({ signal, onProgress })
        return this.request((key) => {
            this.worker.postMessage({ action: 'transcribe', key, samples, language } satisfies TranscriptionInputEvent, [samples.buffer])
        }, { signal })
    }
}
