import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { createKeywordSearch, DocumentReader, extractDocumentFields, MAX_PDF_PAGES, reviewDocumentField, splitDocumentPage } from '@volverjs/ai/node'
import { pdfFixture } from './pdfFixture.mjs'

const modelPath = join(import.meta.dirname, 'local assets')
await mkdir(modelPath)
const binary = join(modelPath, 'pdfium.wasm')
await copyFile(process.argv[2], binary)
const verify = () => execFileSync(process.execPath, [join(import.meta.dirname, 'node_modules/@volverjs/ai/dist/node/cli.js'), 'models', 'verify', 'pdfium', '--model-path', modelPath], { encoding: 'utf8' })
assert.match(verify(), /Verified pdfium/)

const fixture = (pages = 3, line = 'Local PDF') => {
    const text = `BT /F1 14 Tf 20 60 Td (${line}) Tj ET`
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${i + 5} 0 R`).join(' ')}] >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
        ...Array.from({ length: pages }, (_, i) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] /Resources << /Font << /F1 3 0 R >> >> /Rotate ${i === 1 ? 90 : 0} ${i === 2 ? '' : '/Contents 4 0 R'} ${i === 0 ? `/Annots [${5 + pages} 0 R]` : ''} >>`),
        '<< /Type /Annot /Subtype /Square /Rect [20 10 80 40] /IC [1 0 0] /C [1 0 0] /F 4 >>',
    ]
    return pdfFixture(objects)
}
const reader = new DocumentReader({ modelPath })
const source = fixture()
const pages = reader.read(source, { preview: true })
const first = pages.next()
source.fill(0)
const { value: one } = await first
assert.equal(one.pageCount, 3)
assert.equal(one.text, 'Local PDF')
assert.equal(one.source, 'native')
assert.deepEqual(one.blocks.map(word => word.text), ['Local', 'PDF'])
assert.equal(one.preview.length, one.width * one.height * 4)
const stamp = (one.width * 285 + 120) * 4
assert.deepEqual([...one.preview.slice(stamp, stamp + 4)], [255, 0, 0, 255], 'Preview must include the red annotation')
await assert.rejects(reader.read(fixture()).next(), { code: 'busy' })
one.number = 100
const { value: two } = await pages.next()
assert.equal(two.number, 2)
assert.equal(two.width, one.height)
assert.equal(two.height, one.width)
for (const page of [one, two]) {
    for (const { x, y, width, height } of page.blocks) {
        assert(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= page.width && y + height <= page.height)
        let ink = false
        for (let row = y; row < y + height; row++) {
            const start = 4 * (row * page.width + x)
            ink ||= page.preview.subarray(start, start + 4 * width).some(value => value < 100)
        }
        assert(ink, 'Each text box must cover ink in the oriented preview')
    }
}
assert.equal((await pages.next()).value.source, 'none')
assert((await pages.next()).done)
const failure = new Error('Rejected progress')
await assert.rejects(reader.readPassages(fixture(), {
    documentId: 'v1',
    onProgress: async () => {
        throw failure
    },
}), error => error === failure)
const progress = []
const passages = await reader.readPassages(fixture(), { documentId: 'v1', onProgress: (page, total) => progress.push([page, total]) })
assert.deepEqual(progress, [[1, 3], [2, 3], [3, 3]])
assert.equal(passages.length, 2)
assert.deepEqual(passages[1], splitDocumentPage('v1', two)[0])
assert.deepEqual(passages[1].regions, two.blocks.map(({ x, y, width, height }) => ({ x, y, width, height })))
const keyword = createKeywordSearch(passages, { id: 'id', fields: ['text'] })
assert.deepEqual(keyword('pdf').map(({ item }) => item.page), [1, 2])
assert(!passages.some(row => 'preview' in row))
const sample = fixture(3, 'ID: X-45, 2026-03-15')
const candidates = await reader.readFields(sample, { documentId: 'v2' })
assert.deepEqual(candidates.map(f => [f.page, f.kind, f.text]), [[1, 'identifier', 'X-45'], [1, 'date', '2026-03-15'], [2, 'identifier', 'X-45'], [2, 'date', '2026-03-15']])
for await (const page of reader.read(sample, { preview: true })) {
    const fields = extractDocumentFields('v2', page)
    assert.deepEqual(fields, candidates.filter(f => f.page === page.number))
    for (const field of fields) {
        assert.equal(field.text, page.text.slice(field.start, field.end))
        assert.equal(field.coverage, 'full')
        assert.equal(field.approval, 'pending')
        assert.equal(reviewDocumentField(field, 'approved').approval, 'approved')
        assert(!('preview' in field))
    }
}
const auto = new DocumentReader({ modelPath, language: 'en', ocr: 'auto' })
const stream = auto.read(fixture())
assert.equal((await stream.next()).value.preview, undefined)
assert.equal((await stream.next()).value.source, 'native')
await assert.rejects(stream.next(), { code: 'ocr', page: 3 })
await assert.rejects(reader.read(fixture(), { page: 4 }).next(), { code: 'page', page: 4 })
await assert.rejects(reader.read(fixture(MAX_PDF_PAGES + 1)).next(), { code: 'limit' })
await assert.rejects(reader.read(Buffer.from('%PDF-1.4\ninvalid')).next(), { code: 'invalid' })
const controller = new AbortController()
const interrupted = reader.read(fixture(), { signal: controller.signal })
await interrupted.next()
controller.abort()
await assert.rejects(interrupted.next(), { name: 'AbortError' })
const early = reader.read(fixture())
assert.equal((await early.next()).value.number, 1)
await early.return()
await writeFile(binary, 'invalid')
await assert.rejects(reader.read(fixture()).next(), { code: 'asset' })
await reader.terminate()
await assert.rejects(reader.read(fixture()).next(), { name: 'InvalidStateError' })
console.log('PASS: offline PDFium, CLI, page provenance, rotated word boxes, lazy OCR, limits, cancellation and retry without peers')
