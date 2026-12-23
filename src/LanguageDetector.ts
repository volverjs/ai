import type { LanguagePrediction, WorkerProgressEvent } from './types'
import { detectionSample } from './providers/languages'
import { nativeAvailability, nativeBlocked, nativeProgress } from './providers/native'
import { WorkerStatus } from './types'
import { WorkerProxy } from './WorkerProxy'
import LocalDetectorWorker from './workers/languageDetector?worker'

export type { LanguagePrediction } from './types'
export type LanguageDetectionSource = Pick<LanguageDetector, 'detect'>
export type LanguageDetectionOptions = { provider?: 'native' | 'local' | 'auto', allowFallback?: boolean }
export type LanguageDetectionCapabilities
    = | { native: 'available', provider: 'native', download: 'none' }
        | { native: 'downloadable' | 'downloading', provider: 'native', download: 'browser' }
        | { native: 'unchecked' | 'missing' | 'unavailable', provider: 'local', download: 'bundled' }
        | { native: 'blocked' | 'missing' | 'unavailable' | 'unknown' | 'unchecked', provider: null, download: null }

interface BrowserSession {
    detect: (text: string, options: { signal?: AbortSignal }) => Promise<LanguagePrediction[]>
    destroy: () => void
}

interface BrowserAPI {
    availability: () => Promise<unknown>
    create: (options: {
        signal: AbortSignal
        monitor: (monitor: EventTarget) => void
    }) => Promise<BrowserSession>
}

const api = () => {
    if (typeof window === 'undefined') {
        return
    }
    const candidate = (window as Window & { LanguageDetector?: BrowserAPI }).LanguageDetector
    return typeof candidate?.availability === 'function' && typeof candidate.create === 'function' ? candidate : undefined
}

export const getLanguageDetectionCapabilities = async ({ provider = 'native' }: LanguageDetectionOptions = {}): Promise<LanguageDetectionCapabilities> => {
    if (nativeBlocked('language-detector')) {
        return { native: 'blocked', provider: null, download: null }
    }
    if (provider === 'local') {
        return typeof Worker === 'undefined'
            ? { native: 'unchecked', provider: null, download: null }
            : { native: 'unchecked', provider: 'local', download: 'bundled' }
    }
    const browser = api()
    const native = browser ? await nativeAvailability(browser.availability()) : 'missing'
    if (native === 'available') {
        return { native, provider: 'native', download: 'none' }
    }
    if (native === 'downloadable' || native === 'downloading') {
        return { native, provider: 'native', download: 'browser' }
    }
    if (provider === 'auto' && (native === 'missing' || native === 'unavailable') && typeof Worker !== 'undefined') {
        return { native, provider: 'local', download: 'bundled' }
    }
    return { native, provider: null, download: null }
}

export class LanguageDetector extends WorkerProxy<LanguagePrediction[]> {
    private session?: BrowserSession
    private opening?: AbortController
    private readonly options: LanguageDetectionOptions

    constructor({ provider = 'native', allowFallback }: LanguageDetectionOptions = {}) {
        super()
        this.options = { provider, allowFallback }
    }

    get provider() {
        if (this.ready) {
            return this.session ? 'native' : 'local'
        }
        return undefined
    }

    private async open() {
        const { provider, allowFallback } = this.options
        const choice = provider === 'auto' ? await getLanguageDetectionCapabilities(this.options) : undefined
        if (!this.hasWaiters || this.terminated) {
            throw new DOMException('Detector selection cancelled', 'AbortError')
        }
        if (choice?.native === 'blocked' || nativeBlocked('language-detector')) {
            throw new DOMException('Language detection is blocked by Permissions Policy', 'NotAllowedError')
        }
        if (choice?.provider === null) {
            throw new DOMException('No supported language detector', 'NotSupportedError')
        }
        if (provider === 'local' || choice?.provider === 'local') {
            if (provider === 'auto' && allowFallback !== true) {
                throw new DOMException('Confirm the bundled detector with allowFallback', 'NotAllowedError')
            }
            if (typeof Worker === 'undefined') {
                throw new DOMException('Local detection requires a Web Worker', 'NotSupportedError')
            }
            this.attachWorker(new LocalDetectorWorker())
            return
        }
        await this.openNative()
    }

    private async openNative() {
        const browser = api()
        if (!browser) {
            throw new DOMException('Browser language detection is not supported', 'NotSupportedError')
        }
        // The create signal belongs to the whole session, not to an individual init caller.
        this.opening = new AbortController()
        const events = new AbortController()
        try {
            const session = await browser.create({
                signal: this.opening.signal,
                monitor: monitor => monitor.addEventListener('downloadprogress', event =>
                    this.publish(nativeProgress(event, 'language-detection', 'Language detector')), { signal: events.signal }),
            })
            if (this.terminated) {
                session.destroy()
                return
            }
            this.session = session
        }
        finally {
            events.abort()
            this.opening = undefined
        }
        this.publish({ status: WorkerStatus.Ready })
    }

    public init(config?: { signal?: AbortSignal, onProgress?: (progress: WorkerProgressEvent) => void }) {
        return this.initialize(() => {
            this.open().catch(error => this.publish({ status: WorkerStatus.Error, error }))
        }, config)
    }

    public async detect(text: string, { signal }: { signal?: AbortSignal } = {}) {
        signal?.throwIfAborted()
        if (!text.trim()) {
            throw new TypeError('Provide non-empty text for language detection')
        }
        if (this.initializing) {
            await this.init({ signal })
        }
        if (this.provider === 'local') {
            // ELD scores only the first 1,000 UTF-16 code units. Do not copy the full document.
            const sample = detectionSample(text)
            return this.request(key => this.worker.postMessage({ action: 'detect', key, text: sample }), { signal })
        }
        const session = this.session
        if (!session) {
            throw new DOMException('Call init() before detecting a language', 'InvalidStateError')
        }
        return this.request((key) => {
            session.detect(text, { signal }).then(
                output => this.publish({ status: WorkerStatus.Result, output, key }),
                error => this.publish({ status: WorkerStatus.Error, error, key }),
            )
        }, { signal })
    }

    public override terminate() {
        if (!this.terminated) {
            super.terminate()
            this.opening?.abort()
            this.session?.destroy()
            this.session = undefined
        }
    }
}
