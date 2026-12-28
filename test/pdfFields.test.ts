import type { DocumentPage } from '../src/documents'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { usePdfFields } from '../docs/composables/usePdfFields'

const sample: DocumentPage = {
    number: 1,
    pageCount: 2,
    source: 'native',
    text: 'ID: AB-01\n03/04/2026\nEUR 1.234\nnoexport@example.org',
    width: 900,
    height: 600,
    blocks: [],
}
const setup = () => {
    const page = shallowRef<DocumentPage | undefined>({ ...sample })
    const documentId = ref('doc:v1')
    const scope = effectScope()
    const ui = scope.run(() => usePdfFields(page, documentId))!
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:example')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    return { ui, page, documentId, scope, create, revoke }
}

afterEach(() => vi.restoreAllMocks())

it('exports only explicitly approved fields, without draft content, and revokes old URLs', async () => {
    const { ui, scope, create, revoke } = setup()
    try {
        expect(ui.fields.value).toBeUndefined()
        ui.extract()
        const [id, date, , email] = ui.fields.value!
        expect(create).not.toHaveBeenCalled()
        expect(() => ui.decide(date, 'approved')).toThrow(RangeError)
        ui.decide(email, 'rejected')
        expect(ui.url.value).toBe('')
        ui.decide(id, 'approved')
        expect(ui.approved.value).toHaveLength(1)
        const file = create.mock.calls[0][0] as Blob
        expect(file.type).toBe('application/json')
        expect(JSON.parse(await file.text())).toEqual([{ ...id, approval: 'approved' }])
        ui.decide(id, 'rejected')
        expect(ui.approved.value).toHaveLength(1)
        ui.decide(ui.approved.value[0], 'pending')
        expect(revoke).toHaveBeenCalledWith('blob:example')
        expect(ui.url.value).toBe('')
    }
    finally {
        scope.stop()
    }
})

it.each(['reread', 'navigate', 'file', 'date', 'decimal', 'dispose'])('discards approvals and ignores stale decisions on %s', (action) => {
    const { ui, page, documentId, scope, revoke } = setup()
    try {
        ui.extract()
        const prior = ui.fields.value![0]
        ui.decide(prior, 'approved')
        if (action === 'reread') {
            page.value = { ...sample }
        }
        else if (action === 'navigate') {
            page.value = { ...sample, number: 2 }
        }
        else if (action === 'file') {
            documentId.value = 'doc:v2'
        }
        else if (action === 'date') {
            ui.dateOrder.value = 'DMY'
        }
        else if (action === 'decimal') {
            ui.decimal.value = ','
        }
        else {
            scope.stop()
        }
        expect(ui.fields.value).toBeUndefined()
        expect(ui.url.value).toBe('')
        expect(revoke).toHaveBeenCalledOnce()
        if (scope.active) {
            ui.extract()
            ui.decide(prior, 'approved')
            expect(ui.approved.value).toEqual([])
            if (action === 'date') {
                expect(ui.fields.value![1].normalized).toBe('2026-04-03')
            }
            if (action === 'decimal') {
                expect(ui.fields.value![2].normalized).toBe('EUR 1234.00')
            }
        }
    }
    finally {
        scope.stop()
    }
})
