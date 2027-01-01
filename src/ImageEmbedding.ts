import type { ClipTower, RuntimeOptions } from './models'
import type { EmbeddingRequest } from './types'
import type { ImageFit, ImageFraming } from './visual'
import type { ClipEvent } from './workers/imageEmbedding'
import { checkImageBytes, imageType, InvalidImageType } from './imageErrors'
import { waitForMedia } from './media'
import { runtimeOptions } from './models'
import { checkedVector, checkPrompt, dimensions, imagePadding, imageSpace } from './visual'
import { VisualIndex } from './visualIndex'
import { WorkerProxy } from './WorkerProxy'
import ImageEmbeddingWorker from './workers/imageEmbedding?worker'

export type { ImageFit } from './visual'
export type ImageEmbeddingOptions = RuntimeOptions & ImageFraming
export class ImageSearch<T extends object = Record<string, unknown>> extends VisualIndex<T, Blob> {}

class Tower extends WorkerProxy<Float32Array> {
    constructor(private readonly tower: ClipTower, private readonly options: RuntimeOptions) {
        super(new ImageEmbeddingWorker())
    }

    async project(input: Blob | string, request: EmbeddingRequest, padding?: string) {
        await this.initialize(() => {
            this.worker.postMessage({ action: 'init', tower: this.tower, options: this.options } satisfies ClipEvent)
        }, request)
        const result = await this.request((key) => {
            this.worker.postMessage({ action: 'visual', input, key, padding } satisfies ClipEvent)
        }, request)
        return { ...result, output: checkedVector(result.output) }
    }
}

/** Experimental CLIP projections. Only the requested modality starts a worker and loads weights. */
export class ImageEmbedding {
    readonly #options: RuntimeOptions
    readonly #padding?: string
    readonly #life = new AbortController()
    #vision?: Tower
    #text?: Tower

    constructor(options: ImageEmbeddingOptions = {}) {
        this.#padding = imagePadding(options)
        this.#options = runtimeOptions(options)
    }

    get dimensions() { return dimensions }
    get fit(): ImageFit { return this.#padding ? 'contain' : 'cover' }
    get background() { return this.#padding }
    get indexIdentity() { return imageSpace(this.#padding) }
    get visionReady() { return this.#vision?.ready ?? false }
    get textReady() { return this.#text?.ready ?? false }
    get terminated() { return this.#life.signal.aborted }

    async embedImage(input: Blob, request: EmbeddingRequest = {}) {
        const signal = request.signal ? AbortSignal.any([this.#life.signal, request.signal]) : this.#life.signal
        signal.throwIfAborted()
        if (!(input instanceof Blob)) {
            throw new InvalidImageType('Pass a local image Blob or File')
        }
        checkImageBytes(input.size)
        const header = await waitForMedia(input.slice(0, 12).arrayBuffer(), signal)
        signal.throwIfAborted()
        const blob = input.slice(0, input.size, imageType(new Uint8Array(header)))
        if (!this.#vision || this.#vision.terminated) {
            this.#vision = new Tower('clip-vision', this.#options)
        }
        return this.#vision.project(blob, { signal, onProgress: request.onProgress }, this.#padding)
    }

    async embedText(input: string, request: EmbeddingRequest = {}) {
        request.signal?.throwIfAborted()
        this.#life.signal.throwIfAborted()
        checkPrompt(input)
        if (!this.#text || this.#text.terminated) {
            this.#text = new Tower('clip-text', this.#options)
        }
        return this.#text.project(input, request)
    }

    terminate() {
        this.#life.abort(new DOMException('Image embedding terminated', 'InvalidStateError'))
        this.#vision?.terminate()
        this.#text?.terminate()
    }
}
