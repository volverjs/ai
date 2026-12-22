import type { TesseractApi, TesseractModule } from '../src/workers/tesseractTypes'
import { afterEach, expect, it, vi } from 'vitest'
import { ocrAssets } from '../src/ocrAssets'
import { loadOcr, ocrWords, readText } from '../src/workers/ocrEngine'

const createCore = vi.hoisted(() => vi.fn())
vi.mock('tesseract.js-core/tesseract-core-lstm.js', () => ({ default: createCore }))

const line = '5\t1\t1\t1\t1\t1\t0\t0\t2\t1\t96.5\tLunedì'
const fake = () => {
    const api = {
        Init: vi.fn().mockReturnValue(0),
        SetPageSegMode: vi.fn(),
        SetImage: vi.fn(),
        SetSourceResolution: vi.fn(),
        Recognize: vi.fn().mockReturnValue(0),
        GetUTF8Text: vi.fn().mockReturnValue('Lunedì\n'),
        GetTSVText: vi.fn().mockReturnValue(line),
        MeanTextConf: vi.fn().mockReturnValue(96),
        Clear: vi.fn(),
        End: vi.fn(),
    } satisfies TesseractApi
    function TestApi() {
        return api
    }
    const module = {
        FS: { writeFile: vi.fn(), unlink: vi.fn() },
        TessBaseAPI: vi.fn(TestApi),
        HEAPU8: new Uint8Array(8),
        _malloc: vi.fn().mockReturnValue(4),
        _free: vi.fn(),
        destroy: vi.fn(),
    } satisfies TesseractModule
    createCore.mockResolvedValue(module)
    return { module, api, language: 'it' as const }
}
const pixels = { width: 2, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]) } as ImageData

afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})

it.each([['auto', 3], ['block', 6], ['line', 7]] as const)('uses the %s layout, reports pixel boxes and releases the allocation', (layout, mode) => {
    const engine = fake()
    const result = readText(engine, pixels, layout)
    expect(engine.api.SetPageSegMode).toHaveBeenCalledWith(mode)
    expect(engine.api.SetImage).toHaveBeenCalledWith(4, 2, 1, 1, 2)
    expect([...engine.module.HEAPU8.slice(4, 6)]).toEqual([255, 0])
    expect(result).toEqual({
        text: 'Lunedì',
        language: 'it',
        width: 2,
        height: 1,
        confidence: 96,
        words: [{ text: 'Lunedì', x: 0, y: 0, width: 2, height: 1, confidence: 96.5 }],
    })
    expect(engine.api.Clear).toHaveBeenCalledOnce()
    expect(engine.module._free).toHaveBeenCalledExactlyOnceWith(4)
})

it('distinguishes no text from an error and recovers after failure', () => {
    const engine = fake()
    engine.api.Recognize.mockReturnValueOnce(-1)
    expect(() => readText(engine, pixels, 'block')).toThrow('recognition failed')
    engine.api.GetUTF8Text.mockReturnValueOnce('  \n')
    expect(readText(engine, pixels, 'block')).toMatchObject({ text: '', confidence: null, words: [] })
    expect(engine.api.GetTSVText).not.toHaveBeenCalled()
    expect(engine.module._free).toHaveBeenCalledTimes(2)
    expect(engine.api.Clear).toHaveBeenCalledTimes(2)
})

it('drops non-word rows, missing text, invalid confidence and out-of-frame boxes', () => {
    const invalid = [line.replace('5\t1', '4\t1'), line.replace('96.5', '-1'), line.replace('Lunedì', ' '), '5\t1']
    expect(ocrWords(invalid.join('\n'), 2, 1)).toEqual([])
    expect(ocrWords(line, 1, 1)).toEqual([])
})

it('fetches only the pinned core and selected language, without credentials or runtime scripts', async () => {
    const { module } = fake()
    const fetch = vi.fn().mockResolvedValueOnce(new Response(new ArrayBuffer(ocrAssets.core.bytes))).mockResolvedValueOnce(new Response(new ArrayBuffer(ocrAssets.it.bytes)))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('DecompressionStream', class extends TransformStream {
        constructor() {
            super()
        }
    })
    vi.stubGlobal('postMessage', vi.fn())
    const engine = await loadOcr({ language: 'it', assetBaseUrl: 'https://static.example/ocr' })
    expect(engine.module).toBe(module)
    expect(fetch).toHaveBeenCalledTimes(2)
    for (const [i, asset] of [ocrAssets.core, ocrAssets.it].entries()) {
        expect(fetch).toHaveBeenNthCalledWith(i + 1, `https://static.example/ocr/${asset.file}`, expect.objectContaining({
            integrity: asset.integrity,
            credentials: 'omit',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
        }))
    }
    expect(module.FS.unlink).toHaveBeenCalledWith('ita.traineddata')
})

it('fails closed on a rejected or truncated asset without a remote fallback', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('offline', { status: 503 })).mockResolvedValueOnce(new Response('short'))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('postMessage', vi.fn())
    const options = { language: 'en', assetBaseUrl: 'https://static.example/images/' } as const
    await expect(loadOcr(options)).rejects.toThrow('503')
    await expect(loadOcr(options)).rejects.toThrow('Unexpected size')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(new Set(fetch.mock.calls.map(([url]) => url))).toEqual(new Set(['https://static.example/images/tesseract-core-lstm.wasm']))
    expect(createCore).not.toHaveBeenCalled()
})
