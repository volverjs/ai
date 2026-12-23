import type { OcrLayout, OcrOptions, OcrResult, OcrWord, WorkerProgressEvent } from '../types'
import type { TesseractApi, TesseractModule } from './tesseractTypes'
import createCore from 'tesseract.js-core/tesseract-core-lstm.js'
import { assetRoot } from '../assetRoot'
import { ocrAssets } from '../ocrAssets'
import { WorkerStatus } from '../types'

type Engine = { module: TesseractModule, api: TesseractApi, language: OcrOptions['language'] }
type Asset = typeof ocrAssets[keyof typeof ocrAssets]

const loadAsset = async (asset: Asset, root?: string) => {
    const { bytes, file, integrity } = asset
    const notify = (loaded: number) => postMessage({
        status: WorkerStatus.Progress,
        file,
        name: 'ocr',
        loaded,
        total: bytes,
        progress: loaded / bytes * 100,
    } satisfies WorkerProgressEvent)
    notify(0)
    const response = await fetch(root ? root + file : asset.url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        integrity,
        signal: AbortSignal.timeout(90000),
    })
    if (!response.ok) {
        throw new Error(`Cannot load ${file} (HTTP ${response.status})`)
    }
    const data = await response.arrayBuffer()
    if (data.byteLength !== bytes) {
        throw new Error(`Unexpected size for ${file}`)
    }
    notify(bytes)
    return data
}

export const loadOcr = async ({ language, assetBaseUrl }: OcrOptions): Promise<Engine> => {
    if (language !== 'it' && language !== 'en') {
        throw new RangeError('Unsupported OCR language')
    }
    if (typeof DecompressionStream === 'undefined' || typeof WebAssembly === 'undefined') {
        throw new DOMException('OCR requires gzip decompression and WebAssembly', 'NotSupportedError')
    }
    const root = assetBaseUrl === undefined ? undefined : assetRoot(assetBaseUrl)
    const binary = await loadAsset(ocrAssets.core, root)
    const compressed = await loadAsset(ocrAssets[language], root)
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))
    const trained = new Uint8Array(await new Response(stream).arrayBuffer())
    return createOcr(language, new Uint8Array(binary), trained)
}

export async function createOcr(language: OcrOptions['language'], wasmBinary: Uint8Array, trained: Uint8Array): Promise<Engine> {
    // Tesseract diagnostics can include recognized text. Never send them to the console.
    const module = await createCore({ wasmBinary, print: () => {}, printErr: () => {} })
    const code = language === 'it' ? 'ita' : 'eng'
    const path = `${code}.traineddata`
    module.FS.writeFile(path, trained)
    const api = new module.TessBaseAPI()
    try {
        if (api.Init(null, code, 1) !== 0) {
            throw new Error('Cannot initialize OCR language data')
        }
        return { module, api, language }
    }
    catch (error) {
        api.End()
        module.destroy(api)
        throw error
    }
    finally {
        module.FS.unlink(path)
    }
}

export const ocrWords = (tsv: string, imageWidth: number, imageHeight: number) => {
    const words: OcrWord[] = []
    for (const row of tsv.split('\n')) {
        // TSV level 5 is a word. Columns 6 through 10 are left, top, width, height and confidence.
        if (!row.startsWith('5\t')) {
            continue
        }
        const fields = row.split('\t')
        const text = fields.slice(11).join('\t').trim()
        const [x, y, width, height, confidence] = fields.slice(6, 11).map(Number)
        if (text && [x, y, width, height].every(Number.isInteger) && x >= 0 && y >= 0 && width > 0 && height > 0
            && x + width <= imageWidth && y + height <= imageHeight && confidence >= 0 && confidence <= 100) {
            words.push({ text, x, y, width, height, confidence })
        }
    }
    return words
}

const modes = { auto: 3, block: 6, line: 7 } as const

export const readText = ({ api, module, language }: Engine, { data, width, height }: Pick<ImageData, 'data' | 'width' | 'height'>, layout: OcrLayout): Omit<OcrResult, 'rotation'> => {
    const pointer = module._malloc(width * height)
    if (!pointer) {
        throw new Error('Not enough memory to read this image')
    }
    try {
        // Allocate first: growing WebAssembly memory replaces the HEAPU8 view.
        const gray = module.HEAPU8.subarray(pointer, pointer + width * height)
        for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
            gray[i] = (77 * data[j] + 150 * data[j + 1] + 29 * data[j + 2] + 128) >> 8
        }
        api.SetPageSegMode(modes[layout])
        api.SetImage(pointer, width, height, 1, width)
        api.SetSourceResolution(300)
        if (api.Recognize(null) !== 0) {
            throw new Error('Text recognition failed')
        }
        const text = api.GetUTF8Text().trim()
        const words = text ? ocrWords(api.GetTSVText(0), width, height) : []
        const confidence = text ? api.MeanTextConf() : null
        return { text, words, confidence, language, width, height }
    }
    finally {
        module._free(pointer)
        api.Clear()
    }
}
