import assert from 'node:assert/strict'
import process from 'node:process'
import { DocumentReader, extractDocumentFields } from '@volverjs/ai/node'
import { pdfFixture } from './pdfFixture.mjs'

const modelPath = process.argv[2]
assert(modelPath, 'Pass a verified root containing PDFium and English OCR assets')

// Fixed annotations: kind, printed span, expected normalization or non-valid status.
const samples = [
    [
        ['date', '2025-11-28', '2025-11-28'],
        ['amount', 'EUR 175,80', 'EUR 175.80'],
        ['email', 'contact@example.org', 'contact@example.org'],
        ['phone', '+1 202 555 0143', '+12025550143'],
        ['identifier', 'AB-9873', 'AB-9873', 'Order: '],
    ],
    [
        ['date', '23/01/2025', '2025-01-23'],
        ['amount', 'USD 9,750.25', 'USD 9750.25'],
        ['email', 'support+it@example.com', 'support+it@example.com'],
        ['phone', '+44 20 7946 0136', '+442079460136'],
        ['identifier', '9783161484100', '9783161484100', 'ISBN: '],
    ],
    [
        ['date', '05/06/2023', 'ambiguous'],
        ['amount', '2.345 EUR', 'ambiguous'],
        ['email', 'Help.Desk@EXAMPLE.NET', 'Help.Desk@example.net'],
        ['phone', '+1-202-555-0198', '+12025550198'],
        ['identifier', '001739', '001739', 'Invoice: '],
    ],
    [
        ['date', '2023-02-29', 'invalid'],
        ['amount', 'GBP 0.99', 'GBP 0.99'],
        ['email', 'qa@example.net', 'qa@example.net'],
        ['phone', '+12025550167', '+12025550167'],
        ['identifier', '9783161484101', 'invalid', 'ISBN: '],
    ],
    [
        ['date', '08.12.2024', 'ambiguous'],
        ['amount', '-42.00 USD', 'USD -42.00'],
        ['email', 'qa@example.net', 'qa@example.net'],
        ['phone', '+44 20 7946 0187', '+442079460187'],
        ['identifier', 'ZX_046-7', 'ZX_046-7', 'SKU: '],
    ],
    [
        [null, 'Version 2026-03-123'],
        [null, 'Units 1234.56'],
        [null, 'No address: name at example dot org'],
        [null, 'Asset 0000123456789'],
        [null, 'Serial without a label: XY-222'],
    ],
]
const pdf = pdfFixture([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${samples.length} /Kids [${samples.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...samples.flatMap((rows, i) => {
        const lines = rows.map(([, text, , label = ''], j) => `BT /F1 14 Tf 20 ${170 - 28 * j} Td (${label}${text}) Tj ET`)
        const stream = lines.join('\n')
        return [
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`,
            `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
        ]
    }),
])

const kinds = ['date', 'amount', 'email', 'phone', 'identifier']
for (const ocr of ['never', 'always']) {
    const reader = new DocumentReader({ modelPath, language: 'en', ocr })
    const source = ocr === 'never' ? 'native' : 'ocr'
    const counts = Object.fromEntries(kinds.map(kind => [kind, { tp: 0, fp: 0, fn: 0, wrongValue: 0 }]))
    try {
        let pages = 0
        for await (const page of reader.read(pdf)) {
            assert.equal(page.number, ++pages)
            const expected = samples[pages - 1].filter(([kind]) => kind !== null)
            for (const field of extractDocumentFields('sample', page)) {
                assert.equal(field.source, source)
                assert.equal(field.approval, 'pending')
                assert.equal(field.text, page.text.slice(field.start, field.end))
                const match = expected.findIndex(([kind, text]) => field.kind === kind && field.text === text)
                const score = counts[field.kind]
                if (match < 0) {
                    score.fp++
                    continue
                }
                const [, , value] = expected.splice(match, 1)[0]
                score.tp++
                if ((field.normalized ?? field.validation) !== value) {
                    score.wrongValue++
                }
            }
            for (const [kind] of expected) {
                counts[kind].fn++
            }
        }
        assert.equal(pages, samples.length)
        for (const [kind, { tp, fp, fn, wrongValue }] of Object.entries(counts)) {
            const precision = tp + fp ? tp / (tp + fp) : null
            const recall = tp / (tp + fn)
            console.log(JSON.stringify({ source, kind, tp, fp, fn, wrongValue, precision, recall }))
            if (source === 'native') {
                assert.deepEqual([tp, fp, fn, wrongValue], [5, 0, 0, 0])
            }
        }
    }
    finally {
        await reader.terminate()
    }
}
