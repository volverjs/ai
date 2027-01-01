import type { ClipTower } from '../models.js'
import type { ImageFit, ImageFraming } from '../visual.js'
import type { RuntimeOptions } from './runtime.js'
import { Buffer } from 'node:buffer'
import { checkedVector, checkPrompt, dimensions, imagePadding, imageSpace } from '../visual.js'
import { VisualIndex } from '../visualIndex.js'
import { checkImage, copyImage } from './media.js'
import { ModelRuntime } from './runtime.js'

type Request = { signal?: AbortSignal }
export type { ImageFit } from '../visual.js'
export type ImageEmbeddingOptions = RuntimeOptions & ImageFraming
export class ImageSearch<T extends object = Record<string, unknown>> extends VisualIndex<T, Uint8Array> {}

class Tower extends ModelRuntime {
    constructor(tower: ClipTower, options: RuntimeOptions) {
        super(tower, options)
    }

    async project(input: Uint8Array | string, signal?: AbortSignal, padding?: string) {
        const bytes = typeof input === 'string' ? Buffer.byteLength(input) : input.byteLength
        const result = await this.submit(bytes, signal, key => ({
            action: 'visual',
            key,
            padding,
            input: typeof input === 'string' ? input : copyImage(input),
        }))
        return { ...result, output: checkedVector(result.output) }
    }
}

/** Experimental CLIP projections. Each modality starts its own lazy, local CPU process. */
export class ImageEmbedding {
    readonly #vision: Tower
    readonly #text: Tower
    readonly #padding?: string

    constructor(options: ImageEmbeddingOptions = {}) {
        this.#padding = imagePadding(options)
        this.#vision = new Tower('clip-vision', options)
        this.#text = new Tower('clip-text', options)
    }

    get dimensions() { return dimensions }
    get fit(): ImageFit { return this.#padding ? 'contain' : 'cover' }
    get background() { return this.#padding }
    get indexIdentity() { return imageSpace(this.#padding) }
    get visionReady() { return this.#vision.ready }
    get textReady() { return this.#text.ready }
    get terminated() { return this.#vision.terminated }

    async embedImage(input: Uint8Array, { signal }: Request = {}) {
        signal?.throwIfAborted()
        return this.#vision.project(checkImage(input), signal, this.#padding)
    }

    async embedText(input: string, { signal }: Request = {}) {
        signal?.throwIfAborted()
        checkPrompt(input)
        return this.#text.project(input, signal)
    }

    async terminate() {
        await Promise.all([this.#vision.terminate(), this.#text.terminate()])
    }
}
