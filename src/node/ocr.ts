import type { OcrLanguage } from '../types/ocr.js'
import type { Recognition } from './protocol.js'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { ocrAssets } from '../ocrAssets.js'
import { createOcr, readText } from '../workers/ocrEngine.js'
import { decode } from './image.js'

const readAsset = async (directory: string, asset: typeof ocrAssets[keyof typeof ocrAssets]) => {
    const path = join(directory, asset.file)
    const info = await lstat(path)
    if (!info.isFile() || info.size !== asset.bytes || await realpath(path) !== path) {
        throw new Error('Invalid OCR asset')
    }
    const bytes = await readFile(path)
    if (`sha256-${createHash('sha256').update(bytes).digest('base64')}` !== asset.integrity) {
        throw new Error('Unexpected OCR asset digest')
    }
    return bytes
}

export const load = async (modelPath: string, language: OcrLanguage) => {
    const directory = join(await realpath(modelPath), 'ocr')
    const binary = await readAsset(directory, ocrAssets.core)
    const compressed = await readAsset(directory, ocrAssets[language])
    const trained = gunzipSync(compressed, { maxOutputLength: 6 * 1024 * 1024 })
    const engine = await createOcr(language, binary, trained)
    return async ({ input, layout, rotation }: Recognition, signal: AbortSignal) => {
        const pixels = await decode(input, rotation)
        signal.throwIfAborted()
        return { ...readText(engine, pixels, layout), rotation }
    }
}
