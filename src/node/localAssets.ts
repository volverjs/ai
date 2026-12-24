import type { OcrLanguage } from '../types/ocr.js'
import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { ocrAssets } from '../ocrAssets.js'
import { createOcr } from '../workers/ocrEngine.js'

export const readAsset = async (directory: string, asset: { file: string, bytes: number, integrity: string }) => {
    const path = join(directory, asset.file)
    const info = await lstat(path)
    if (!info.isFile() || info.size !== asset.bytes || await realpath(path) !== path) {
        throw new Error('Invalid local asset')
    }
    const bytes = await readFile(path)
    if (`sha256-${createHash('sha256').update(bytes).digest('base64')}` !== asset.integrity) {
        throw new Error('Unexpected local asset digest')
    }
    return bytes
}

export const localOcr = async (modelPath: string, language: OcrLanguage) => {
    const directory = join(await realpath(modelPath), 'ocr')
    const binary = await readAsset(directory, ocrAssets.core)
    const compressed = await readAsset(directory, ocrAssets[language])
    const trained = gunzipSync(compressed, { maxOutputLength: 6 * 1024 * 1024 })
    return createOcr(language, binary, trained)
}
