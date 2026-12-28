import type { DocumentPage } from '../src/documents'
import { VolverPlugin } from '@volverjs/ui-vue'
import { normal } from '@volverjs/ui-vue/icons'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import Playground from '../docs/pages/examples/documents.vue'
import { DocumentReader } from '../src/documents'

const mount = async (source: DocumentPage['source'] = 'native', text = 'ID: AX-204') => {
    const read = vi.spyOn(DocumentReader.prototype, 'read').mockImplementation(async function* () {
        const blocks = text.split(' ').map((word, i) => ({ text: word, x: i * 40, y: 1, width: 30, height: 12 }))
        yield { number: 1, pageCount: 1, width: 400, height: 600, source, text, blocks }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp(Playground).use(VolverPlugin, { iconsCollections: [normal] })
    onTestFinished(() => {
        app.unmount()
        root.remove()
        vi.restoreAllMocks()
    })
    app.mount(root)
    const click = async (label: string) => {
        const button = [...root.querySelectorAll('button')].find(el => el.textContent.trim() === label)!
        button.focus()
        button.click()
        await nextTick()
        await nextTick()
    }
    const input = root.querySelector('#pdf-file')!
    Object.defineProperty(input, 'files', { value: [new File(['test'], 'example.pdf')] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    await click('Read first page')
    await vi.waitFor(() => expect(root.querySelector('.pdf-fields')).toBeTruthy())
    await click('Extract fields')
    return { root, click, read, row: root.querySelector('.pdf-field-list li') }
}

it('reveals the first candidate and keeps focus on its row through each decision', async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    const { click, row } = await mount()
    expect(row).toBeTruthy()
    expect(document.activeElement).toBe(row)
    expect(scroll.mock.instances).toContain(row)
    for (const [action, state] of [['Approve', 'approved'], ['Undo', 'pending'], ['Reject', 'rejected'], ['Undo', 'pending']]) {
        await click(action)
        expect(document.activeElement).toBe(row)
        expect(row?.getAttribute('aria-label')).toBe(`Identifier: AX-204, PDF text, valid (format only), ${state}`)
    }
    await click('Clear fields')
    expect(document.activeElement?.textContent.trim()).toBe('Extract fields')
})

it('does not clear fields while the extract control cannot receive focus', async () => {
    const { click, root, row, read } = await mount()
    const pending = Promise.withResolvers<DocumentPage>()
    read.mockImplementationOnce(async function* () {
        yield await pending.promise
    })
    await click('Read again')
    const clear = [...root.querySelectorAll('button')].find(el => el.textContent.trim() === 'Clear fields')!
    expect(clear.disabled).toBe(true)
    clear.click()
    await nextTick()
    expect(row?.isConnected).toBe(true)
    await click('Cancel reading')
    pending.resolve({ number: 1, pageCount: 1, source: 'none', blocks: [], text: '', width: 400, height: 600 })
    await vi.waitFor(() => expect(clear.disabled).toBe(false))
    await click('Clear fields')
    expect(document.activeElement?.textContent.trim()).toBe('Extract fields')
})

it('refocuses the preview when the same field is selected twice without another read', async () => {
    const { click, root, read } = await mount()
    const canvas = root.querySelector('canvas')!
    const scroll = vi.spyOn(root.querySelector('.pdf-viewport')!, 'scrollIntoView')
    for (let i = 0; i < 2; i++) {
        await click('Show on page')
        expect(document.activeElement).toBe(canvas)
    }
    expect(scroll).toHaveBeenCalledTimes(2)
    expect(read).toHaveBeenCalledOnce()
})

it('focuses the result message when the page contains no supported fields', async () => {
    const { root, row } = await mount('native', 'No fields')
    expect(row).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('.pdf-fields output'))
})

it.each(['native', 'ocr'] as const)('shows a recognition warning only for OCR, not for native text: %s', async (source) => {
    const { root, row, click } = await mount(source, 'ga@example.net')
    const warning = root.querySelector('.pdf-fields .vv-alert--warning')
    expect(!!warning).toBe(source === 'ocr')
    const approve = [...row!.querySelectorAll('button')].find(el => el.textContent.trim() === 'Approve')!
    expect(approve.disabled).toBe(false)
    if (source === 'ocr') {
        expect(warning?.textContent).toContain('OCR')
        expect(warning?.contains(document.getElementById(approve.getAttribute('aria-describedby')!))).toBe(true)
        expect(row!.textContent).toContain('OCR')
    }
    else {
        expect(approve.hasAttribute('aria-describedby')).toBe(false)
    }
    expect(root.querySelector('a[download]')).toBeNull()
    await click('Clear fields')
    expect(root.querySelector('.pdf-fields .vv-alert--warning')).toBeNull()
})
