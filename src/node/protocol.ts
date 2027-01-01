import type { Buffer } from 'node:buffer'
import type { ImageErrorCode } from '../imageErrors.js'
import type { OcrLanguage, OcrLayout, OcrResult, OcrRotation } from '../types/ocr.js'
import type { Transcript } from '../types/transcription.js'
import type { NodeModel } from './assets.js'
import type { Wave } from './wave.js'

export type Model = NodeModel | `ocr:${OcrLanguage}`
export type Encoding = { type?: 'image/png' | 'image/webp', quality?: number, refineEdges?: boolean }
export type PixelOutput<C extends 1 | 4 = 1 | 4> = { data: Buffer<ArrayBuffer>, width: number, height: number, channels: C }
export type PixelReply = Omit<PixelOutput, 'data'> & { data: ArrayBuffer }
export type GuideMask = {
    /** One byte per oriented pixel: 0 removes, 255 keeps, all other values are undecided. */
    data: Uint8Array
    width: number
    height: number
    /** Width of the transition into undecided pixels, from 0 (default) to 64 pixels. */
    feather?: number
}
export type Prediction = { action: 'predict', key: string, input: Buffer, channels?: 1 | 4, guideMask?: GuideMask } & Encoding
export type Recognition = { action: 'recognize', key: string, input: Buffer, layout: OcrLayout, rotation: OcrRotation }
export type Speech = { action: 'transcribe', key: string, input: Float32Array | Wave, language: string }
export type Batch = { action: 'embed' | 'translate', key: string, texts: string[] }
export type VisualRequest = { action: 'visual', key: string, input: Buffer | string, padding?: string }
export type Inference = Prediction | Batch | Recognition | Speech | VisualRequest
export type Command = Inference | { action: 'init', model: Model, modelPath: string } | { action: 'cancel', key: string }
export type Result<T> = { status: 'result', key: string, output: T }
export type Ready = { status: 'ready' }
export type Reply = Ready | Result<Buffer | PixelReply | Float32Array | string[] | OcrResult | Transcript> | { status: 'error', key?: string, message: string, code?: 'ERR_AI_TOKEN_LIMIT' | ImageErrorCode | GuideMaskError['code'] }

export class GuideMaskError extends RangeError {
    readonly code = 'ERR_AI_GUIDE_MASK'
}

export class TranslationLimitError extends Error {}
