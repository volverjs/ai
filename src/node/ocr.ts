import type { OcrLanguage } from '../types/ocr.js'
import type { Recognition } from './protocol.js'
import { readText } from '../workers/ocrEngine.js'
import { decode } from './image.js'
import { localOcr } from './localAssets.js'

export const load = async (modelPath: string, language: OcrLanguage) => {
    const engine = await localOcr(modelPath, language)
    return async ({ input, layout, rotation }: Recognition, signal: AbortSignal) => {
        const pixels = await decode(input, rotation)
        signal.throwIfAborted()
        return { ...readText(engine, pixels, layout), rotation }
    }
}
