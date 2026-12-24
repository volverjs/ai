import type { WrappedPdfiumModule as Pdf } from '@embedpdf/pdfium'
import type { OcrLanguage } from '../types/ocr.js'
import type { DocumentBlock, DocumentPage, PageCommand, PageReply } from './stream.js'
import { init } from '@embedpdf/pdfium'
import { readText } from '../workers/ocrEngine.js'
import { DocumentError, MAX_PDF_PAGES } from './stream.js'

type Engine = Parameters<typeof readText>[0]
type LoadOcr = (language: OcrLanguage, root?: string) => Promise<Engine>
type Size = { width: number, height: number }
type Bounds = Size & { x: number, y: number }
type Open = NonNullable<PageCommand['open']>

const sizeOf = (pdf: Pdf, page: number) => {
    const w = pdf.FPDF_GetPageWidth(page)
    const h = pdf.FPDF_GetPageHeight(page)
    if (!(w >= 1 && h >= 1 && w <= 4096 && h <= 4096)) {
        throw new DocumentError('limit')
    }
    const scale = Math.min(3, 3072 / Math.max(w, h), Math.sqrt(6_000_000 / (w * h)))
    return { width: Math.max(1, Math.floor(w * scale)), height: Math.max(1, Math.floor(h * scale)) }
}

const render = (pdf: Pdf, page: number, { width, height }: Size) => {
    const bitmap = pdf.FPDFBitmap_Create(width, height, 1)
    if (!bitmap) {
        throw new DocumentError('page')
    }
    try {
        if (!pdf.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xFFFFFFFF)) {
            throw new DocumentError('page')
        }
        // FPDF_ANNOT includes static annotations; FPDF_REVERSE_BYTE_ORDER gives RGBA instead of BGRA.
        pdf.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0x01 | 0x10)
        const ptr = pdf.FPDFBitmap_GetBuffer(bitmap)
        if (!ptr || pdf.FPDFBitmap_GetStride(bitmap) !== width * 4) {
            throw new DocumentError('page')
        }
        return new Uint8ClampedArray(pdf.pdfium.HEAPU8.subarray(ptr, ptr + width * height * 4))
    }
    finally {
        pdf.FPDFBitmap_Destroy(bitmap)
    }
}

const position = (pdf: Pdf, page: number, text: number, ptr: number, { width, height }: Size) => {
    const device = (x: number, y: number) => {
        // PageToDevice applies the PDF crop, rotation and bottom-left to top-left conversion.
        if (!pdf.FPDF_PageToDevice(page, 0, 0, width, height, 0, x, y, ptr + 32, ptr + 36)) {
            throw new DocumentError('page')
        }
        const view = pdf.pdfium.HEAP32
        return { x: Math.max(0, Math.min(width, view[ptr / 4 + 8])), y: Math.max(0, Math.min(height, view[ptr / 4 + 9])) }
    }
    return (index: number): Bounds | undefined => {
        if (!pdf.FPDFText_GetCharBox(text, index, ptr, ptr + 8, ptr + 16, ptr + 24)) {
            return
        }
        const view = pdf.pdfium.HEAPF64
        const i = ptr / 8
        const a = device(view[i], view[i + 3])
        const b = device(view[i + 1], view[i + 2])
        if (a.x !== b.x && a.y !== b.y) {
            return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) }
        }
        return undefined
    }
}

const union = (a: Bounds, b: Bounds) => {
    const x = Math.min(a.x, b.x)
    const y = Math.min(a.y, b.y)
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

const textLayer = (pdf: Pdf, page: number, size: Size) => {
    const handle = pdf.FPDFText_LoadPage(page)
    if (!handle) {
        throw new DocumentError('page')
    }
    const ptr = pdf.pdfium.wasmExports.malloc(40)
    try {
        const count = pdf.FPDFText_CountChars(handle)
        if (!ptr || count < 0 || count > 100000) {
            throw new DocumentError('limit')
        }
        const box = position(pdf, page, handle, ptr, size)
        const blocks: DocumentBlock[] = []
        let text = ''
        let word = ''
        let bounds: Bounds | undefined
        const flush = () => {
            if (bounds && word) {
                blocks.push({ text: word, ...bounds })
            }
            word = ''
            bounds = undefined
        }
        for (let i = 0; i < count; i++) {
            const code = pdf.FPDFText_GetUnicode(handle, i)
            const char = code > 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : '\uFFFD'
            text += char
            if (/\s/u.test(char)) {
                flush()
                continue
            }
            word += char
            const rect = box(i)
            if (rect) {
                bounds = bounds ? union(bounds, rect) : rect
            }
        }
        flush()
        return { text: text.replace(/\r\n?/gu, '\n').trim(), blocks }
    }
    finally {
        pdf.pdfium.wasmExports.free(ptr)
        pdf.FPDFText_ClosePage(handle)
    }
}

const openDocument = async (input: Open, binary: ArrayBuffer, loadOcr: LoadOcr) => {
    const pdf = await init({ wasmBinary: binary, print: () => {}, printErr: () => {} })
    pdf.FPDF_InitLibrary()
    // PDFium borrows the input allocation until the dedicated document process or worker exits.
    const ptr = pdf.pdfium.wasmExports.malloc(input.bytes.length)
    if (!ptr) {
        throw new DocumentError('limit')
    }
    pdf.pdfium.HEAPU8.set(input.bytes, ptr)
    const doc = pdf.FPDF_LoadMemDocument(ptr, input.bytes.length, '')
    if (!doc) {
        throw new DocumentError(pdf.FPDF_GetLastError() === 4 ? 'password' : 'invalid')
    }
    if (pdf.FPDF_GetSecurityHandlerRevision(doc) >= 0) {
        throw new DocumentError('password')
    }
    const pageCount = pdf.FPDF_GetPageCount(doc)
    if (pageCount < 1 || pageCount > MAX_PDF_PAGES) {
        throw new DocumentError('limit')
    }
    let engine: Engine | undefined
    const recognize = async (size: Size, data: Uint8ClampedArray<ArrayBuffer>) => {
        try {
            engine ??= await loadOcr(input.language!, input.root)
            const { text, words } = readText(engine, { ...size, data }, 'auto')
            return { text, blocks: words }
        }
        catch {
            throw new DocumentError('ocr')
        }
    }
    return async (number: number, preview: boolean): Promise<DocumentPage> => {
        const page = number <= pageCount && pdf.FPDF_LoadPage(doc, number - 1)
        if (!page) {
            throw new DocumentError('page')
        }
        try {
            const size = sizeOf(pdf, page)
            const layer = input.ocr === 'always' ? undefined : textLayer(pdf, page, size)
            const useOcr = !layer || (input.ocr === 'auto' && !/[\p{L}\p{N}]/u.test(layer.text))
            const rgba = preview || useOcr ? render(pdf, page, size) : undefined
            const result = useOcr ? await recognize(size, rgba!) : layer!
            const method = useOcr ? 'ocr' : 'native'
            const source = result.text ? method : 'none'
            return { number, pageCount, ...size, source, ...result, ...(preview && { preview: rgba }) }
        }
        finally {
            pdf.FPDF_ClosePage(page)
        }
    }
}

export const createParser = (loadPdf: (root?: string) => Promise<ArrayBuffer>, loadOcr: LoadOcr) => {
    let read: Awaited<ReturnType<typeof openDocument>>
    return async ({ open, page, preview }: PageCommand): Promise<PageReply> => {
        try {
            if (open) {
                const binary = await loadPdf(open.root).catch(() => {
                    throw new DocumentError('asset')
                })
                read = await openDocument(open, binary, loadOcr)
            }
            return { result: await read(page, preview) }
        }
        catch (error) {
            return { error: error instanceof DocumentError ? error.code : 'page' }
        }
    }
}
