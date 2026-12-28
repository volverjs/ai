import type { OcrLanguage } from '../types/ocr.js'
import type { DocumentField, FieldRequest } from './fields.js'
import type { DocumentPassage, PassageRequest } from './passages.js'
import { waitForMedia } from '../media.js'
import { fieldExtractor } from './fields.js'
import { passageLength, splitDocumentPage } from './passages.js'

export const MAX_PDF_BYTES = 25 * 1024 * 1024
export const MAX_PDF_PAGES = 100

export type DocumentBlock = {
    text: string
    x: number
    y: number
    width: number
    height: number
    confidence?: number
}
export type DocumentPage = {
    number: number
    pageCount: number
    source: 'native' | 'ocr' | 'none'
    text: string
    width: number
    height: number
    blocks: DocumentBlock[]
    /** Top-left RGBA pixels in the same coordinate system as blocks. */
    preview?: Uint8ClampedArray<ArrayBuffer>
}
export type ReaderOptions = {
    language?: OcrLanguage
    ocr?: 'never' | 'auto' | 'always'
    timeoutMs?: number
}
export type DocumentRequest = { signal?: AbortSignal, page?: number, preview?: boolean }
const messages = {
    input: 'Expected PDF bytes up to 25 MiB',
    asset: 'Cannot load the verified PDFium runtime',
    password: 'Encrypted PDFs are not supported',
    invalid: 'Cannot open this PDF',
    limit: 'PDF exceeds the page, text or rendering limit',
    page: 'Cannot read this PDF page',
    ocr: 'Cannot load or run OCR for this page',
    stopped: 'PDF worker stopped unexpectedly',
    timeout: 'PDF reading timed out',
    busy: 'Finish or cancel the current document first',
}
export class DocumentError extends Error {
    constructor(readonly code: keyof typeof messages, readonly page?: number) {
        super(messages[code])
        this.name = 'DocumentError'
    }
}

export const copyPdf = (input: Uint8Array) => {
    const size = input.byteLength
    if (!size || size > MAX_PDF_BYTES) {
        throw new DocumentError('input')
    }
    // Freeze the checked range even when the caller uses a growing shared buffer.
    return new Uint8Array(input.subarray(0, size))
}

const waitForProgress = async (pending: Promise<void>, signal: AbortSignal, timeoutMs: number) => {
    // The parser closes before the last page is delivered, so its timer cannot bound this wait.
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(new DocumentError('timeout')), timeoutMs)
    try {
        await waitForMedia(Promise.resolve(pending), AbortSignal.any([signal, deadline.signal]))
    }
    finally {
        clearTimeout(timer)
    }
}

export type PageCommand = {
    open?: { bytes: Uint8Array, root?: string, ocr: ReaderOptions['ocr'], language?: OcrLanguage }
    page: number
    preview: boolean
}
export type PageReply = { result: DocumentPage } | { error: DocumentError['code'] }
type Start = (receive: (message: PageReply) => void, fail: () => void) => {
    send: (message: PageCommand) => void
    close: () => void | Promise<void>
}

class Session {
    readonly #port: ReturnType<Start>
    readonly #signal: AbortSignal
    readonly #timeout: number
    readonly #release: () => void
    #pending?: ReturnType<typeof Promise.withResolvers<DocumentPage>>
    #timer?: ReturnType<typeof setTimeout>
    #page?: number
    #closed?: Promise<void>
    #failure: unknown
    readonly #abort = () => this.stop(this.#signal.reason)
    readonly #fail = () => this.stop(new DocumentError('stopped', this.#page))

    constructor(start: Start, signal: AbortSignal, timeout: number, release: () => void) {
        this.#signal = signal
        this.#timeout = timeout
        this.#release = release
        this.#port = start((message) => {
            if (!this.#pending) {
                return
            }
            if ('error' in message) {
                void this.stop(new DocumentError(message.error, this.#page))
                return
            }
            this.#pending.resolve(message.result)
            this.#pending = undefined
            this.#page = undefined
            // Bound the lifetime of a parser left suspended between iterator calls.
            this.#arm()
        }, this.#fail)
        signal.addEventListener('abort', this.#abort, { once: true })
    }

    #arm() {
        clearTimeout(this.#timer)
        this.#timer = setTimeout(() => this.stop(new DocumentError('timeout', this.#page)), this.#timeout)
    }

    stop(reason?: unknown) {
        if (!this.#closed) {
            this.#failure = reason
            clearTimeout(this.#timer)
            this.#signal.removeEventListener('abort', this.#abort)
            this.#pending?.reject(reason)
            this.#pending = undefined
            this.#closed = Promise.resolve(this.#port.close()).finally(this.#release)
        }
        return this.#closed
    }

    next(request: PageCommand) {
        if (this.#closed) {
            throw this.#failure
        }
        this.#page = request.page
        this.#arm()
        const task = Promise.withResolvers<DocumentPage>()
        this.#pending = task
        try {
            this.#port.send(request)
        }
        catch {
            void this.#fail()
        }
        return task.promise
    }
}

export abstract class PageReader<Input> {
    readonly #life = new AbortController()
    readonly #options: ReaderOptions
    readonly #start: Start
    readonly #root?: string
    #busy = false
    #session?: Session

    protected constructor({ language, ocr = 'never', timeoutMs = 120000 }: ReaderOptions, start: Start, root?: string) {
        if (!['never', 'auto', 'always'].includes(ocr) || ((language !== undefined || ocr !== 'never') && language !== 'it' && language !== 'en')) {
            throw new RangeError('Choose never, auto or always and specify it or en when enabling OCR')
        }
        if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) {
            throw new RangeError('Invalid PDF timeout')
        }
        this.#options = { language, ocr, timeoutMs }
        this.#root = root
        this.#start = start
    }

    protected abstract snapshot(input: Input, signal: AbortSignal): Promise<Uint8Array> | Uint8Array

    #startSession(signal: AbortSignal, page: number, release: () => void) {
        try {
            return new Session(this.#start, signal, this.#options.timeoutMs!, release)
        }
        catch {
            throw new DocumentError('stopped', page)
        }
    }

    async* read(input: Input, { page, preview = false, signal }: DocumentRequest = {}): AsyncGenerator<DocumentPage, void> {
        const lifetime = this.#life.signal
        const active = signal ? AbortSignal.any([lifetime, signal]) : lifetime
        active.throwIfAborted()
        if (this.#busy) {
            throw new DocumentError('busy')
        }
        if ((page !== undefined && (!Number.isInteger(page) || page < 1 || page > MAX_PDF_PAGES)) || typeof preview !== 'boolean') {
            throw new RangeError('Invalid PDF page number or preview option')
        }
        this.#busy = true
        let worker: Session | undefined
        const release = () => {
            this.#session = undefined
            this.#busy = false
        }
        try {
            const bytes = await this.snapshot(input, active)
            active.throwIfAborted()
            if (bytes.length > MAX_PDF_BYTES || ![37, 80, 68, 70, 45].every((v, i) => bytes[i] === v)) {
                throw new DocumentError('input')
            }
            const { language, ocr } = this.#options
            let number = page ?? 1
            worker = this.#startSession(active, number, release)
            this.#session = worker
            let result = await worker.next({ page: number, preview, open: { bytes, language, ocr, root: this.#root } })
            const last = page ?? result.pageCount
            while (number < last) {
                active.throwIfAborted()
                yield result
                active.throwIfAborted()
                result = await worker.next({ page: ++number, preview })
            }
            await worker.stop()
            active.throwIfAborted()
            yield result
        }
        finally {
            if (worker) {
                await worker.stop()
            }
            else {
                release()
            }
        }
    }

    /** Collect a complete reading before replacing any search records. Use read() for larger collections. */
    async readPassages(input: Input, { documentId, maxLength, signal, onProgress }: PassageRequest): Promise<DocumentPassage[]> {
        const active = signal ? AbortSignal.any([this.#life.signal, signal]) : this.#life.signal
        active.throwIfAborted()
        const limit = passageLength(documentId, maxLength)
        return this.#collect(input, active, onProgress, page => splitDocumentPage(documentId, page, { maxLength: limit }))
    }

    /** Read all pages without previews and return only pending field candidates. */
    async readFields(input: Input, { documentId, signal, onProgress, ...options }: FieldRequest): Promise<DocumentField[]> {
        const active = signal ? AbortSignal.any([this.#life.signal, signal]) : this.#life.signal
        active.throwIfAborted()
        return this.#collect(input, active, onProgress, fieldExtractor(documentId, options))
    }

    async #collect<T>(input: Input, active: AbortSignal, onProgress: PassageRequest['onProgress'], project: (page: DocumentPage) => T[]) {
        const records: T[] = []
        let length = 0
        for await (const page of this.read(input, { signal: active })) {
            length += page.text.length
            if (length > 1_000_000) {
                throw new DocumentError('limit', page.number)
            }
            let parts: T[]
            try {
                parts = project(page)
            }
            catch (error) {
                if (error instanceof RangeError) {
                    throw new DocumentError('limit', page.number)
                }
                throw error
            }
            if (records.length + parts.length > 10_000) {
                throw new DocumentError('limit', page.number)
            }
            records.push(...parts)
            const pending = onProgress?.(page.number, page.pageCount)
            if (pending) {
                await waitForProgress(pending, active, this.#options.timeoutMs!)
            }
        }
        active.throwIfAborted()
        return records
    }

    async terminate() {
        this.#life.abort(new DOMException('Document reader terminated', 'InvalidStateError'))
        await this.#session?.stop()
    }
}
