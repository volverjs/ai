import type { TranslationAvailability, TranslationCapabilities, TranslationPair, WorkerProgressEvent } from '../types'
import { WorkerStatus } from '../types'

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

type Policy = { allowsFeature: (feature: string) => boolean, features?: () => string[] }

const api = () => {
    if (typeof window === 'undefined') {
        return
    }
    const candidate = (window as Window & { Translator?: BrowserAPI }).Translator
    return typeof candidate?.availability === 'function' && typeof candidate.create === 'function' ? candidate : undefined
}
const blocked = () => {
    if (typeof document === 'undefined') {
        return false
    }
    const doc = document as Document & { permissionsPolicy?: Policy, featurePolicy?: Policy }
    const policy = doc.permissionsPolicy ?? doc.featurePolicy
    return policy && (!policy.features || policy.features().includes('translator')) && !policy.allowsFeature('translator')
}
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
        // Some embedded browsers expose Translator but never settle availability().
        // A timeout is indeterminate, not permission to download a fallback model.
        let timer: ReturnType<typeof setTimeout> | undefined
        const status = await Promise.race([
            browser.availability(browserPair(pair)),
            new Promise<null>((resolve) => {
                timer = setTimeout(resolve, 5000, null)
            }),
        ]).finally(() => clearTimeout(timer))
        switch (status) {
            case 'available':
            case 'downloadable':
            case 'downloading':
            case 'unavailable':
                return status
            default:
                return 'unknown'
        }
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
                const { loaded, total } = event as ProgressEvent
                if (!signal.aborted && !this.session) {
                    progress({
                        status: WorkerStatus.Progress,
                        task: 'translation',
                        name: 'native',
                        file: `${pair.from} → ${pair.to}`,
                        loaded,
                        total: total || 1,
                        progress: 100 * loaded / (total || 1),
                    })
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
