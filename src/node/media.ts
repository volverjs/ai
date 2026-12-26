import type { OcrLanguage, OcrLayout, OcrResult, OcrRotation } from '../types/ocr.js'
import type { Transcript } from '../types/transcription.js'
import type { NodeTranscriptionModel } from './assets.js'
import type { Result } from './protocol.js'
import type { RuntimeOptions } from './runtime.js'
import { Buffer } from 'node:buffer'
import { isFloat32Array, isUint8Array } from 'node:util/types'
import { checkImageBytes, InvalidImageType } from '../imageErrors.js'
import { checkLength, checkSamples, transcriptionLanguage } from '../speech.js'
import { MAX_AUDIO_BYTES } from '../types/transcription.js'
import { ModelRuntime } from './runtime.js'
import { parseWave } from './wave.js'

export type OcrOptions = RuntimeOptions & { language: OcrLanguage }
export type OcrRequest = { signal?: AbortSignal, layout?: OcrLayout, rotation?: OcrRotation }
export type TranscriptionOptions = RuntimeOptions & { model: NodeTranscriptionModel }
export type TranscriptionRequest = { language: string, signal?: AbortSignal }
export type TranscriptionInput = Uint8Array | Float32Array

const png = Buffer.from('89504e470d0a1a0a', 'hex')
const jpeg = Buffer.from('ffd8ff', 'hex')

export const checkImage = (source: Uint8Array) => {
    if (!isUint8Array(source)) {
        throw new InvalidImageType('Pass encoded image bytes, not a path or URL')
    }
    const size = source.byteLength
    checkImageBytes(size)
    // An explicit end keeps the admitted view fixed if a shared buffer grows before the copy.
    return source.subarray(0, size)
}

export const copyImage = (source: Uint8Array) => {
    const bytes = Buffer.from(source)
    if (bytes.subarray(0, 8).equals(png) || bytes.subarray(0, 3).equals(jpeg)
        || (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')) {
        return bytes
    }
    throw new InvalidImageType('Provide a PNG, JPEG or WebP image')
}

export class Ocr extends ModelRuntime {
    constructor({ language, ...options }: OcrOptions) {
        if (language !== 'it' && language !== 'en') {
            throw new RangeError('Choose Italian (it) or English (en) for OCR')
        }
        super(`ocr:${language}`, options)
    }

    async recognize(source: Uint8Array, { signal, layout = 'block', rotation = 0 }: OcrRequest = {}): Promise<Result<OcrResult>> {
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        const input = checkImage(source)
        if (!['auto', 'block', 'line'].includes(layout) || ![0, 90, 180, 270].includes(rotation)) {
            throw new RangeError('Choose auto, block or line layout and 0, 90, 180 or 270 degrees clockwise')
        }
        const { key, output } = await this.submit(input.byteLength, signal, key => ({ action: 'recognize', key, input: copyImage(input), layout, rotation }))
        if (!('words' in output) || !Array.isArray(output.words) || output.rotation !== rotation) {
            throw new TypeError('Unexpected OCR result')
        }
        return { status: 'result', key, output }
    }
}

export class Transcription extends ModelRuntime {
    constructor({ model, ...options }: TranscriptionOptions) {
        if (model !== 'Xenova/whisper-tiny') {
            throw new RangeError('Choose Whisper Tiny for Node transcription')
        }
        super(model, options)
    }

    async transcribe(source: TranscriptionInput, { language, signal }: TranscriptionRequest): Promise<Result<Transcript>> {
        signal?.throwIfAborted()
        this.lifetime.throwIfAborted()
        const code = typeof language === 'string' && transcriptionLanguage(language)
        if (!code) {
            throw new RangeError('Unsupported Whisper language')
        }
        if (isFloat32Array(source)) {
            checkLength(source.length)
        }
        else if (!isUint8Array(source) || !source.byteLength || source.byteLength > MAX_AUDIO_BYTES) {
            throw new TypeError('Pass WAV bytes up to 25 MiB or mono Float32Array at 16 kHz')
        }
        const { key, output } = await this.submit(source.byteLength, signal, (key) => {
            const input = isFloat32Array(source) ? new Float32Array(source) : parseWave(Buffer.from(source))
            if (input instanceof Float32Array) {
                checkSamples(input, true)
            }
            return { action: 'transcribe', key, input, language: code }
        })
        if (!('segments' in output) || !Array.isArray(output.segments) || output.language !== code) {
            throw new TypeError('Unexpected transcription result')
        }
        return { status: 'result', key, output }
    }
}
