import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'

export const pdfFixture = (objects) => {
    let doc = '%PDF-1.4\n'
    const offsets = objects.map((body, i) => {
        const offset = doc.length
        doc += `${i + 1} 0 obj\n${body}\nendobj\n`
        return `${String(offset).padStart(10, '0')} 00000 n \n`
    })
    const start = doc.length
    doc += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
    assert.equal(Buffer.byteLength(doc), doc.length, 'Fixture offsets require ASCII')
    return Buffer.from(doc)
}
