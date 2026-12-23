import type { WorkerProgressEvent } from './worker.js'

export type OcrLanguage = 'it' | 'en'
export type OcrLayout = 'auto' | 'block' | 'line'
export type OcrRotation = 0 | 90 | 180 | 270
export type OcrOptions = { language: OcrLanguage, assetBaseUrl?: string }
export type OcrRequest = {
    signal?: AbortSignal
    onProgress?: (progress: WorkerProgressEvent) => void
    layout?: OcrLayout
    rotation?: OcrRotation
}
export type OcrWord = {
    text: string
    confidence: number
    x: number
    y: number
    width: number
    height: number
}
export type OcrResult = {
    language: OcrLanguage
    rotation: OcrRotation
    text: string
    confidence: number | null
    width: number
    height: number
    words: OcrWord[]
}
export type OcrInputEvent
    = | { action: 'init', options: OcrOptions }
        | { action: 'recognize', key: string, image: Blob, layout: OcrLayout, rotation: OcrRotation }
        | { action: 'cancel', key: string }
