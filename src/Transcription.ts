import type { TranscriptionOptions } from './models'
import type { Transcript, TranscriptionInput, TranscriptionInputEvent, TranscriptionRequest } from './types'
import { audioSamples } from './audio'
import { modelInfo, runtimeOptions } from './models'
import { WorkerProxy } from './WorkerProxy'
import TranscriptionWorker from './workers/transcription?worker'

// The pinned multilingual Whisper generation config uses historical jw and tl tokens.
export const transcriptionLanguages: readonly string[] = Object.freeze(`af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu haw ha he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh`.split(' '))

const whisperAliases = new Map([['jv', 'jw'], ['fil', 'tl'], ['nb', 'no']])

export const transcriptionLanguage = (tag: string) => {
    if (!tag) {
        return undefined
    }
    const { language } = new Intl.Locale(tag)
    const code = whisperAliases.get(language) ?? language
    return transcriptionLanguages.includes(code) ? code : undefined
}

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
