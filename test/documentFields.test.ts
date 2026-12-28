import type { DocumentPage, FieldOptions } from '../src/documents'
import { expect, it } from 'vitest'
import { extractDocumentFields, reviewDocumentField } from '../src/documents'
import { extractDocumentFields as extractNode } from '../src/node/documents'

const page = (text: string): DocumentPage => ({
    number: 2,
    pageCount: 3,
    width: 900,
    height: 600,
    source: 'native',
    text,
    blocks: [...text.matchAll(/\S+/gu)].map(([text], i) => ({ text, x: i * 10, y: 1, width: 9, height: 8 })),
})
const fields = (text: string, options?: FieldOptions) => extractDocumentFields('manual:v2', page(text), options)

it('keeps exact original spans and only the relevant word boxes, in page order', () => {
    const input = page('💡 Fattura n. AX-204, 29/02/2024\nTotale €\u00A01.234,50\nmail+pdf@example.org +39 02 1234 5678')
    input.preview = new Uint8ClampedArray(16)
    const rows = extractDocumentFields('manual:v2', input)
    expect(rows).toEqual(extractNode('manual:v2', input))
    expect(rows.map(r => [r.kind, r.text, r.normalized])).toEqual([
        ['identifier', 'AX-204', 'AX-204'],
        ['date', '29/02/2024', '2024-02-29'],
        ['amount', '€\u00A01.234,50', 'EUR 1234.50'],
        ['email', 'mail+pdf@example.org', 'mail+pdf@example.org'],
        ['phone', '+39 02 1234 5678', '+390212345678'],
    ])
    for (const row of rows) {
        expect(row).toMatchObject({ documentId: 'manual:v2', page: 2, source: 'native', width: 900, height: 600, coverage: 'full', approval: 'pending', validation: 'valid' })
        expect(row).not.toHaveProperty('preview')
        expect(row.text).toBe(input.text.slice(row.start, row.end))
    }
    expect(rows[0].start).toBe(input.text.indexOf('AX-204'))
    expect(rows[2].regions.map(r => r.x)).toEqual([60, 70])
    input.blocks[6].x = 0
    expect(rows[2].regions[0].x).toBe(60)
})

it.each([
    ['2024-02-29', 'valid', '2024-02-29'],
    ['1900-02-29', 'invalid', undefined],
    ['2000-02-29', 'valid', '2000-02-29'],
    ['31.04.2026', 'invalid', undefined],
    ['03/04/2026', 'ambiguous', undefined],
    ['03/03/2026', 'valid', '2026-03-03'],
    ['12/31/2026', 'valid', '2026-12-31'],
    ['10/11/26', 'ambiguous', undefined],
    ['31/12/0000', 'invalid', undefined],
])('checks calendar dates without the system locale or time zone: %s', (text, validation, normalized) => {
    const rows = fields(text)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ text, validation, check: 'calendar' })
    expect(rows[0].normalized).toBe(normalized)
})

it('uses only explicit date order and does not silently swap invalid components', () => {
    expect(fields('03/04/2026', { dateOrder: 'DMY' })[0].normalized).toBe('2026-04-03')
    expect(fields('03/04/2026', { dateOrder: 'MDY' })[0].normalized).toBe('2026-03-04')
    expect(fields('31/12/2026', { dateOrder: 'MDY' })[0].validation).toBe('invalid')
    expect(fields('2026-12-31', { dateOrder: 'MDY' })[0].normalized).toBe('2026-12-31')
})

it.each([
    ['1.234,56 EUR', 'valid', 'EUR 1234.56'],
    ['USD 1,234.50', 'valid', 'USD 1234.50'],
    ['-€ 12,5', 'valid', 'EUR -12.50'],
    ['- 12,30 EUR', 'ambiguous', undefined],
    ['EUR -12,30', 'valid', 'EUR -12.30'],
    ['−12,30 EUR', 'valid', 'EUR -12.30'],
    ['€ 1..234,50', 'invalid', undefined],
    ['EUR 1,000.00 USD', 'ambiguous', undefined],
    ['£9007199254740993.99', 'valid', 'GBP 9007199254740993.99'],
    ['EUR 0', 'valid', 'EUR 0.00'],
    ['1 234,50 €', 'ambiguous', undefined],
    ['2 150,00 €', 'ambiguous', undefined],
    ['1\u2009234,50 €', 'ambiguous', undefined],
    ['- 100,00 €', 'ambiguous', undefined],
    ['€ 1.234', 'ambiguous', undefined],
    ['1,234 USD', 'ambiguous', undefined],
    ['$20.00', 'ambiguous', undefined],
    ['(EUR 100)', 'ambiguous', undefined],
    ['100- EUR', 'ambiguous', undefined],
    ['€ 12,34.56', 'invalid', undefined],
    ['USD 123.4567', 'invalid', undefined],
])('keeps exact decimal candidates without rounding or inferring currency: %s', (text, validation, normalized) => {
    const rows = fields(text)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ text, validation, check: 'currency' })
    expect(rows[0].normalized).toBe(normalized)
})

it('does not silently approve incomplete values, unsupported signs or a truncated phone number', () => {
    for (const text of ['-         3.50 EUR', '£100.00%', 'EUR 10.00+', 'EUR 100 -', '+4412345678/123', '+1 202 555 0119 ext. 47', '+39 02--1234567']) {
        expect(fields(text).some(row => row.validation === 'valid'), text).toBe(false)
    }
    expect(fields('EUR 1,000.50 and GBP 12.30').map(f => f.normalized)).toEqual(['EUR 1000.50', 'GBP 12.30'])
    expect(fields('Total 12,50 EUR.')).toHaveLength(1)
})

it.each([
    'Canone mensile - EUR 50,00',
    '\u201350,00 €',
    '20\u201330 €',
    '€ 50\u2013100',
    '€ 2,5 milioni',
    '€ 1,5 mln',
    'USD 3.75 million',
    'EUR 1\t300',
    'EUR 1\u202F300',
    '+39 333 1234567 2 pezzi',
    '+39 02 1234567 interno 12',
    '+39 02 1234567, int. 12',
    'Fattura n. 45 / 2026',
    'Protocollo 2026\u201300123',
    'Ordine 123 456 789',
])('never approves a numeric fragment or an uncertain scale: %s', (text) => {
    for (const row of fields(text)) {
        expect(row.normalized).toBeUndefined()
        expect(row.validation).not.toBe('valid')
        expect(() => reviewDocumentField(row, 'approved')).toThrow(RangeError)
    }
})

it('does not silently turn an unsupported mailbox into an unrelated address', () => {
    expect(fields('d\'angelo@Example.ORG')[0].normalized).toBe('d\'angelo@example.org')
    for (const text of ['a!name@example.net', 'a#b@example.org', 'a&other@example.org', 'part’name@example.org']) {
        expect(fields(text)).toEqual([])
    }
})

it.each([
    '€ 12:50',
    '12:50 EUR',
    'EUR 12.50 %',
    'GBP 20\u00AD000',
    'EUR 23\u200B000,12',
    '1#500 EUR',
    'ID: X15+B',
    'ID: A-1,200',
    'ID: AB123:45',
    'ID: 1.000,00',
    'ID: AX-42#2',
    'ID: A1\u0301B',
    'ID: ABC1//example.org',
    '2026-03-14\u200B12',
    '2026-03-14#15',
    '2026-03-14T20:45',
    'ISBN: 9780306406157+1',
    'ISBN: 9780306406157/1',
    'ISBN: 9780306406157.42',
    '+39 1234567\u2011890',
    '+12025550167    77',
    '+1 202 555 0119#12',
    'tel:+39 3331234567;ext=003',
])('does not make the recognizable part of a longer token approvable: %s', (text) => {
    expect(fields(text).filter(row => row.validation === 'valid')).toEqual([])
})

it.each([
    'Call +39 333 123 4567 24 hours a day',
    '+39 02 1234567 - 24 ore su 24',
    '+39 02 1234567. 24 ore',
    '+39 333 1234\n567',
    '+39 333 1234\u0085567',
    '+44 20 7946 0958 (ext. 12)',
    '+44 20 7946 0958 (int. 12)',
    'USD 1.2 trillion',
    'EUR 5 mio',
    'EUR 5\nmilioni',
    'from USD 1.5 to 2 million',
    'da EUR 1,5 a 2 milioni',
    'mario.\nrossi@example.org',
    '-info@example.org',
])('requires clarification instead of guessing at a field boundary or scale: %s', (text) => {
    const rows = fields(text)
    expect(rows).toHaveLength(1)
    const [row] = rows
    expect(row.text).toBe(text.slice(row.start, row.end))
    expect(row.validation).toBe('ambiguous')
    expect(row.normalized).toBeUndefined()
    expect(() => reviewDocumentField(row, 'approved')).toThrow(RangeError)
})

it('does not approve a truncated field across punctuation and hidden continuations', () => {
    for (const mark of ['\u200B', '\u00AD', '\u0301', '\u{E0001}', '\u{1D165}']) {
        expect(fields(`EUR 12.${mark}50`)).toEqual([])
        expect(fields(`ID: AX-42.${mark}2`)).toEqual([])
        expect(fields(`EUR 12,${mark}50`)).toEqual([])
    }
    expect(fields('EUR 12.\nID: AX-42.').map(r => r.normalized)).toEqual(['EUR 12.00', 'AX-42'])
})

it('keeps possible email continuations after local-part punctuation out of approved exports', () => {
    for (const mark of ['\'', '%', '+', '.', '_', '-']) {
        const address = `d${mark}angelo@example.org`
        expect(fields(address)[0].normalized).toBe(address)
        const [part] = fields(`d${mark}\r\nangelo@example.org`)
        expect(part).toMatchObject({ kind: 'email', text: 'angelo@example.org', validation: 'ambiguous' })
        expect(part.normalized).toBeUndefined()
        expect(() => reviewDocumentField(part, 'approved')).toThrow(RangeError)
    }
})

it('matches complete scale words and extension markers without consuming other words', () => {
    for (const scale of ['K', 'm', 'bn', 'tn', 'mln', 'mld', 'mio', 'mila', 'milione', 'miliardi', 'bilioni', 'trilione', 'thousands', 'million', 'billions', 'trillions']) {
        const text = `USD 8 ${scale}`
        expect(fields(text)).toMatchObject([{ text, validation: 'ambiguous' }])
    }
    for (const suffix of ['/17', '#12', ' x. 011', ' (extension: 14)', ';ext=003', ', int. 12', ' interno 24']) {
        const text = `+1 202 555 0119${suffix}`
        expect(fields(text)).toMatchObject([{ text, validation: 'ambiguous' }])
    }
    expect(fields('USD 8 monthly')[0].normalized).toBe('USD 8.00')
    expect(fields('Invoice: 12 September 2024\nOrdine: 11 dic. 2026')).toEqual([])
    expect(fields('ABC2026-03-26 \u{10400}12/31/2026 2026-12-25').map(f => f.text)).toEqual(['2026-12-25'])
    expect(fields('1/2/26 1/2/026 1/2/2026 1/2/20260').map(f => f.text)).toEqual(['1/2/26', '1/2/2026'])
})

it('separates a compact invoice number marker from the exact code without stripping a SKU prefix', () => {
    const text = 'Fattura n.123\nInvoice no.0045\nOrdine N.007/25\nSKU: N.123\nInvoice: N.ORTH-79'
    const rows = fields(text)
    expect(rows.map(f => f.normalized)).toEqual(['123', '0045', '007/25', 'N.123', 'N.ORTH-79'])
    for (const row of rows) {
        expect(row.normalized).toBe(text.slice(row.start, row.end))
        expect(row.regions).toHaveLength(1)
    }
})

it('does not approve a partial bank reference, written date or URL as a labelled code', () => {
    for (const text of ['Rif. IT60 X054 2811', 'Invoice: 12 May 2024', 'Fattura 15 maggio 2025', 'Ref shop.it/p1?id=22']) {
        expect(fields(text), text).toEqual([])
    }
    expect(fields('Invoice: 12 paid in full')[0].normalized).toBe('12')
    expect(fields('Invoice: 12 paid 2024')[0].normalized).toBe('12')
    expect(fields('Ref IT60 note')[0].normalized).toBe('IT60')
    expect(fields('Ref: Q-45?')[0].normalized).toBe('Q-45')
})

it('separates adjacent date and amount columns without losing the source offsets', () => {
    const text = '💡 14/03/2026 123,45 EUR\nEUR 9,99, 2026-12-05\nUSD 25.75 30.04.2026'
    const rows = fields(text)
    expect(rows.map(r => r.normalized)).toEqual(['2026-03-14', 'EUR 123.45', 'EUR 9.99', '2026-12-05', 'USD 25.75', '2026-04-30'])
    for (const row of rows) {
        expect(row.text).toBe(text.slice(row.start, row.end))
    }
    expect(fields(text, { kinds: ['amount'] })).toEqual(rows.filter(r => r.kind === 'amount'))
})

it('keeps ISBN-13 checks authoritative even when their labels are configured explicitly', () => {
    const options = { identifierLabels: ['ISBN', 'isbn-13', 'Invoice'] }
    const rows = fields('ISBN 9780306406157\nISBN-13 9780306406158\nISBN 9780\nInvoice: 0017', options)
    expect(rows.map(row => [row.text, row.check, row.validation])).toEqual([
        ['9780306406157', 'isbn13', 'valid'],
        ['9780306406158', 'isbn13', 'invalid'],
        ['0017', 'syntax', 'valid'],
    ])
})

it('keeps contact and URI boundaries separate without leaking credentials into a candidate', () => {
    expect(fields('https://user:sample@example.org')).toEqual([])
    expect(fields('Email:qa@example.org\u0085help@example.org; mailto:box@example.org').map(f => f.text))
        .toEqual(['qa@example.org', 'help@example.org', 'box@example.org'])
})

it('supports explicit decimal separators without changing what the page says', () => {
    expect(fields('€ 1.234', { decimalSeparator: ',' })[0].normalized).toBe('EUR 1234.00')
    expect(fields('€ 1.234', { decimalSeparator: '.' })[0].validation).toBe('invalid')
    expect(fields('€ 1,23', { decimalSeparator: '.' })[0].validation).toBe('invalid')
})

it('keeps email case in the local part and accepts only international phone candidates', () => {
    const rows = fields('Write to User+mail@Example.ORG. Tel: +1 (202) 555-0118. Local: 020 555 0118')
    expect(rows.map(r => r.normalized)).toEqual(['User+mail@example.org', '+12025550118'])
    expect(fields('bad..name@example.org')[0].validation).toBe('invalid')
    expect(fields('+0123456789')[0].validation).toBe('invalid')
    expect(fields('+44 (0)20 7946 0123')[0].validation).toBe('ambiguous')
    expect(fields('https://user@example.org/path')).toEqual([])
    expect(fields('EUR 20A   DOC-2026-04-03   12.345,67   9780306406157   2026-03-011')).toEqual([])
})

it('checks labelled ISBN-13 separately from ordinary identifier syntax and treats custom labels literally', () => {
    const rows = fields('ISBN: 978-0-306-40615-7\nISBN-13 9780306406158\nRef: T-001')
    expect(rows.map(r => [r.text, r.check, r.validation])).toEqual([
        ['978-0-306-40615-7', 'isbn13', 'valid'],
        ['9780306406158', 'isbn13', 'invalid'],
        ['T-001', 'syntax', 'valid'],
    ])
    expect(rows[0].normalized).toBe('9780306406157')
    expect(fields('LOT: X-004\nRef: T-001', { identifierLabels: ['lot'] }).map(r => r.text)).toEqual(['X-004'])
    expect(fields('ID: 00051\nEUR 25', { kinds: ['identifier'] }).map(r => r.normalized)).toEqual(['00051'])
})

it('preserves repeated occurrences without guessing geometry or approving a conflicting interpretation', () => {
    const input = page('a@example.org a@example.org')
    input.blocks.pop()
    const rows = extractDocumentFields('x', input)
    expect(rows.map(r => r.start)).toEqual([0, 14])
    expect(rows.every(r => r.coverage === 'none')).toBe(true)
    const conflict = fields('ID: 2026-04-22')
    expect(conflict.map(r => r.kind).sort()).toEqual(['date', 'identifier'])
    expect(conflict.every(r => r.validation === 'ambiguous' && r.normalized === undefined)).toBe(true)
    expect(fields('ID: 2026-04-22', { kinds: ['date'] })[0].validation).toBe('ambiguous')
    const ocr = page('EUR 12.50')
    ocr.source = 'ocr'
    ocr.blocks.pop()
    expect(extractDocumentFields('x', ocr)[0]).toMatchObject({ source: 'ocr', coverage: 'none', regions: [] })
    ocr.source = 'native'
    expect(extractDocumentFields('x', ocr)[0].coverage).toBe('partial')
})

it('separates checks from explicit decisions and cannot approve edited or deserialized candidates', () => {
    const [item, ambiguous, invalid] = fields('ID: T-002\n03/04/2026\n31/02/2026')
    const yes = reviewDocumentField(item, 'approved')
    expect(yes).toEqual({ ...item, approval: 'approved' })
    expect(item.approval).toBe('pending')
    expect(reviewDocumentField(yes, 'pending')).toEqual(item)
    expect(reviewDocumentField(invalid, 'rejected').validation).toBe('invalid')
    expect(Object.isFrozen(item) && Object.isFrozen(item.regions) && Object.isFrozen(item.regions[0])).toBe(true)
    for (const field of [ambiguous, invalid, { ...item, text: 'forged' }, JSON.parse(JSON.stringify(item))]) {
        expect(() => reviewDocumentField(field, 'approved')).toThrow()
    }
    expect(() => reviewDocumentField(item, 'unknown' as never)).toThrow(TypeError)
})

it('rejects invalid limits and options even on blank pages', () => {
    const empty = { ...page(''), source: 'none' as const }
    expect(extractDocumentFields('a', empty)).toEqual([])
    expect(() => extractDocumentFields(' ', empty)).toThrow(TypeError)
    expect(() => extractDocumentFields('a', { ...empty, number: 0 })).toThrow(RangeError)
    const sparse: string[] = []
    sparse.length = 1
    for (const opts of [{ dateOrder: 'auto' }, { decimalSeparator: '!' }, { kinds: ['nope'] }, { kinds: [] }, { kinds: sparse }, { identifierLabels: sparse }, { identifierLabels: ['*'] }, { identifierLabels: ['a'.repeat(33)] }]) {
        expect(() => extractDocumentFields('a', empty, opts as never)).toThrow()
    }
    expect(() => fields('2024-01-01\n'.repeat(1001))).toThrow(RangeError)
    expect(() => fields('x'.repeat(200001))).toThrow(RangeError)
})
