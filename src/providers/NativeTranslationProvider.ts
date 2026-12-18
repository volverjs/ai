import type { TranslationAvailability, TranslationCapabilities, TranslationPair, WorkerProgressEvent } from '../types'
import { nativeAvailability, nativeBlocked, nativeProgress } from './native'

interface BrowserSession {
    translate: (text: string, options: { signal?: AbortSignal }) => Promise<string>
    destroy: () => void
}

type BrowserPair = { sourceLanguage: string, targetLanguage: string }
interface BrowserAPI {
    availability: (pair: BrowserPair) => Promise<TranslationAvailability | null>
    create: (options: BrowserPair & {
        signal: AbortSignal
        monitor: (monitor: EventTarget) => void
    }) => Promise<BrowserSession>
}

const api = () => {
    if (typeof window === 'undefined') {
        return
    }
    const candidate = (window as Window & { Translator?: BrowserAPI }).Translator
    return typeof candidate?.availability === 'function' && typeof candidate.create === 'function' ? candidate : undefined
}
const blocked = () => nativeBlocked('translator')
const browserPair = ({ from, to }: TranslationPair): BrowserPair => ({ sourceLanguage: from, targetLanguage: to })

export class NativeTranslationProvider {
    private session?: BrowserSession
    private readonly lifetime = new AbortController()

    static async availability(pair: TranslationPair): Promise<TranslationCapabilities['native']> {
        if (blocked()) {
            return 'blocked'
        }
        const browser = api()
        if (!browser) {
            return 'missing'
        }
        return nativeAvailability(browser.availability(browserPair(pair)))
    }

    async init(pair: TranslationPair, progress: (event: WorkerProgressEvent) => void) {
        if (blocked()) {
            throw new DOMException('Translation is blocked by Permissions Policy', 'NotAllowedError')
        }
        const browser = api()
        if (!browser) {
            throw new DOMException('Browser translation is not supported', 'NotSupportedError')
        }
        // The create signal controls the session lifetime, not a single request.
        const { signal } = this.lifetime
        const session = await browser.create({
            ...browserPair(pair),
            signal,
            monitor: monitor => monitor.addEventListener('downloadprogress', (event) => {
                if (!signal.aborted && !this.session) {
                    progress(nativeProgress(event, 'translation', `${pair.from} → ${pair.to}`))
                }
            }, { signal }),
        })
        if (signal.aborted) {
            session.destroy()
            throw signal.reason
        }
        this.session = session
    }

    async translate(text: string, signal?: AbortSignal) {
        if (!this.session) {
            throw new DOMException('Translation session is not ready', 'InvalidStateError')
        }
        return this.session.translate(text, { signal })
    }

    terminate() {
        if (this.session) {
            this.session.destroy()
            this.session = undefined
        }
        else {
            this.lifetime.abort()
        }
    }
}
