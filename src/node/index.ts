import type { EmbeddingSource } from '../SemanticSearch.js'
import type { NodeEmbeddingModel, NodeImageModel } from './assets.js'
import type { Encoding, GuideMask, PixelOutput, Result } from './protocol.js'
import type { RuntimeOptions } from './runtime.js'
import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { link, open, unlink } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import process from 'node:process'
import { isUint8Array } from 'node:util/types'
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE } from '../imageErrors.js'
import { embeddingIdentity, models } from '../models.js'
import { SemanticSearch as SearchIndex } from '../SemanticSearch.js'
import { MAX_EMBEDDING_BATCH_SIZE } from '../types/embedding.js'
import { isNodeEmbeddingModel, isNodeImageModel } from './assets.js'
import { checkImage, copyImage } from './media.js'
import { GuideMaskError } from './protocol.js'
import { ModelRuntime } from './runtime.js'

export { createGlossary } from '../glossary.js'
export type { ImageErrorCode } from '../imageErrors.js'
export { type IndexData, InvalidIndexError } from '../indexSnapshot.js'
export { embeddingIdentity } from '../models.js'
export { ocrAssets } from '../ocrAssets.js'
export * from '../SemanticSearch.js'
export { transcriptionLanguages } from '../speech.js'
export { formatTranscript, type TranscriptFormat } from '../subtitles.js'
export { resolveSourceLanguage, resolveTranslationPair } from '../translationSource.js'
export { MAX_EMBEDDING_BATCH_SIZE } from '../types/embedding.js'
export type { OcrLanguage, OcrLayout, OcrResult, OcrRotation, OcrWord } from '../types/ocr.js'
export { MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, type Transcript, TRANSCRIPTION_SAMPLE_RATE, type TranscriptSegment } from '../types/transcription.js'
export type { GlossaryOptions, LanguagePrediction, TranslationGlossary, TranslationPair } from '../types/translation.js'
export type { NodeEmbeddingModel, NodeImageModel, NodeTranscriptionModel, NodeTranslationModel } from './assets.js'
export * from './documents.js'
export * from './ImageEmbedding.js'
export * from './language.js'
export { Ocr, type OcrOptions, type OcrRequest, Transcription, type TranscriptionInput, type TranscriptionOptions, type TranscriptionRequest } from './media.js'

export type { GuideMask, PixelOutput } from './protocol.js'

export type RemoveBackgroundOptions = RuntimeOptions & { model?: NodeImageModel }
export type RemoveBackgroundRequest = Encoding & { signal?: AbortSignal, guideMask?: GuideMask }
export type PixelRequest = Omit<RemoveBackgroundRequest, 'type' | 'quality'> & { type?: never, quality?: never }
export type RemoveBackgroundResult = Result<Buffer>
export type EmbeddingOptions = RuntimeOptions & { model: NodeEmbeddingModel }
export type EmbeddingRequest = { signal?: AbortSignal }
export type EmbeddingResult = Result<Float32Array[]>
export const MAX_EMBEDDING_TEXT_BYTES = 16 * 1024

const checkGuide = (guide: GuideMask) => {
    const { data, width, height, feather = 0 } = guide ?? {}
    if (!isUint8Array(data) || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
        || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS || data.byteLength !== width * height) {
        throw new GuideMaskError('Provide one guide byte per oriented image pixel')
    }
    if (!Number.isInteger(feather) || feather < 0 || feather > 64) {
        throw new GuideMaskError('Guide feather must be an integer from 0 to 64 pixels')
    }
    return { data: data.subarray(0, width * height), width, height, feather }
}

export class RemoveBackground extends ModelRuntime {
    constructor({ model = 'Xenova/modnet', ...options }: RemoveBackgroundOptions = {}) {
        if (!isNodeImageModel(model)) {
            throw new RangeError('Choose MODNet or U²-Netp on CPU')
        }
        super(model, options)
    }

    #cutout(source: Uint8Array, { signal, type, quality, refineEdges = false, guideMask }: RemoveBackgroundRequest, channels?: 1 | 4) {
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        const input = checkImage(source)
        if (channels && (type !== undefined || quality !== undefined)) {
            throw new TypeError('Raw output does not take encoding options')
        }
        if (type !== undefined && type !== 'image/png' && type !== 'image/webp') {
            throw new TypeError('Choose PNG or WebP output')
        }
        if (quality !== undefined && (type !== 'image/webp' || !Number.isFinite(quality) || quality < 0 || quality > 1)) {
            throw new RangeError('Quality must be between 0 and 1 and applies only to WebP')
        }
        if (typeof refineEdges !== 'boolean') {
            throw new TypeError('refineEdges must be a boolean')
        }
        const guide = guideMask === undefined ? undefined : checkGuide(guideMask)
        const bytes = input.byteLength + (guide?.data.byteLength ?? 0)
        return this.submit(bytes, signal, key => ({
            action: 'predict',
            key,
            input: copyImage(input),
            refineEdges,
            ...(guide && { guideMask: { ...guide, data: new Uint8Array(guide.data) } }),
            ...(channels ? { channels } : { type: type ?? 'image/png', quality }),
        }))
    }

    async predict(source: Uint8Array, options: RemoveBackgroundRequest = {}): Promise<RemoveBackgroundResult> {
        const result = await this.#cutout(source, options)
        if (!Buffer.isBuffer(result.output)) {
            throw new TypeError('Expected encoded image bytes')
        }
        return { ...result, output: result.output }
    }

    async #raw<C extends 1 | 4>(source: Uint8Array, options: PixelRequest, channels: C): Promise<Result<PixelOutput<C>>> {
        const { status, key, output } = await this.#cutout(source, options, channels)
        if (!('channels' in output) || output.channels !== channels || !(output.data instanceof ArrayBuffer)) {
            throw new TypeError('Unexpected cutout pixel format')
        }
        const { data, width, height } = output
        if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
            || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS
            || data.byteLength !== width * height * channels) {
            throw new TypeError('Unexpected cutout dimensions')
        }
        return { status, key, output: { width, height, channels, data: Buffer.from(data) } }
    }

    /** Oriented sRGB pixels with straight alpha, including any refined edge colors. */
    predictPixels(source: Uint8Array, options: PixelRequest = {}) {
        return this.#raw(source, options, 4)
    }

    /** Final alpha only, one byte per oriented pixel. */
    predictMask(source: Uint8Array, options: PixelRequest = {}) {
        return this.#raw(source, options, 1)
    }

    async* predictBatch(sources: Iterable<Uint8Array>, options: Omit<RemoveBackgroundRequest, 'guideMask'> = {}) {
        const { type, quality, signal, refineEdges } = options
        const lifetime = this.lifetime
        if (isUint8Array(sources) || typeof sources === 'string') {
            throw new TypeError('Pass an iterable of images, not a single image')
        }
        let index = 0
        signal?.throwIfAborted()
        lifetime.throwIfAborted()
        if ('guideMask' in options && options.guideMask !== undefined) {
            throw new GuideMaskError('Use a separate prediction for each guided image')
        }
        for (const source of sources) {
            const result = await this.predict(source, { type, quality, signal, refineEdges })
            signal?.throwIfAborted()
            lifetime.throwIfAborted()
            yield { index, ...result }
            signal?.throwIfAborted()
            lifetime.throwIfAborted()
            index++
        }
    }
}

export class Embedding extends ModelRuntime implements EmbeddingSource {
    readonly #model: NodeEmbeddingModel

    constructor({ model, ...options }: EmbeddingOptions) {
        if (!isNodeEmbeddingModel(model)) {
            throw new RangeError('Choose a MiniLM embedding model from the catalog')
        }
        super(model, options)
        this.#model = model
    }

    get dimensions() { return models[this.#model].dimensions }
    get indexIdentity() { return embeddingIdentity(this.#model) }

    async embed(input: string | readonly string[], { signal }: EmbeddingRequest = {}): Promise<EmbeddingResult> {
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        const batch = typeof input === 'string' ? [input] : input
        if (!Array.isArray(batch) || !batch.length || batch.length > MAX_EMBEDDING_BATCH_SIZE) {
            throw new RangeError(`Provide 1 to ${MAX_EMBEDDING_BATCH_SIZE} texts per batch`)
        }
        const texts: string[] = []
        let bytes = 0
        const count = batch.length
        for (let i = 0; i < count; i++) {
            const text = batch[i]
            if (typeof text !== 'string') {
                throw new TypeError('Embedding inputs must be strings')
            }
            const size = text.length > MAX_EMBEDDING_TEXT_BYTES ? text.length : Buffer.byteLength(text)
            if (size > MAX_EMBEDDING_TEXT_BYTES) {
                throw new RangeError(`Each text must fit in ${MAX_EMBEDDING_TEXT_BYTES} UTF-8 bytes`)
            }
            if (!text.trim()) {
                throw new TypeError('Embedding inputs cannot be blank')
            }
            bytes += size
            texts.push(text)
        }
        const { key, output } = await this.submit(bytes, signal, key => ({ action: 'embed', key, texts }))
        const width = this.dimensions
        if (!(output instanceof Float32Array) || output.length !== count * width) {
            throw new TypeError('Unexpected embedding tensor shape or type')
        }
        const vectors = texts.map((_, i) => {
            // Never expose another input's vector or the IPC backing store.
            const vector = output.slice(i * width, (i + 1) * width)
            const norm = Math.hypot(...vector)
            if (!Number.isFinite(norm) || Math.abs(norm - 1) > 0.0001) {
                throw new RangeError('Expected a finite unit embedding')
            }
            return vector
        })
        return { status: 'result', key, output: vectors }
    }
}

export class SemanticSearch<T extends object> extends SearchIndex<T> {
    constructor(source: EmbeddingSource) {
        super(source)
    }

    /** Publish the last complete snapshot under a new name in a trusted, private directory. */
    async saveIndex(path: string, { signal }: { signal?: AbortSignal } = {}) {
        if (extname(path) !== '.vvai') {
            throw new TypeError('Choose a new .vvai file')
        }
        const target = resolve(path)
        const data = await this.exportIndex({ signal })
        const temporary = join(dirname(target), `.${randomUUID()}.tmp`)
        const file = await open(temporary, 'wx', 0o600)
        try {
            try {
                await file.writeFile(new Uint8Array(data), { signal })
                await file.sync()
            }
            finally {
                await file.close()
            }
            // Unlike rename, link fails atomically if another writer already published this name.
            signal?.throwIfAborted()
            await link(temporary, target)
            return data.byteLength
        }
        finally {
            // Cleanup cannot undo publication and must not hide a conflicting writer's EEXIST.
            await unlink(temporary).catch(() => {
                process.emitWarning('Could not remove a private temporary search index', { code: 'AI_INDEX_CLEANUP' })
            })
        }
    }
}
