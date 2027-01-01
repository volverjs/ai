import { VolverPlugin } from '@volverjs/ui-vue'
import { normal } from '@volverjs/ui-vue/icons'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import Playground from '../docs/pages/examples/visual-search.vue'
import { ImageEmbedding, WorkerStatus } from '../src'

const projection = () => ({ status: WorkerStatus.Result as const, key: 'test', output: new Float32Array(512).fill(1, 0, 1) })
const mount = async () => {
    const image = vi.spyOn(ImageEmbedding.prototype, 'embedImage').mockImplementation(async () => projection())
    const text = vi.spyOn(ImageEmbedding.prototype, 'embedText').mockImplementation(async () => projection())
    const terminate = vi.spyOn(ImageEmbedding.prototype, 'terminate')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    let next = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:sample-${next++}`)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['sample'])))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        arc: vi.fn(),
        translate: vi.fn(),
        rect: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        beginPath: vi.fn(),
        fill: vi.fn(),
        fillRect: vi.fn(),
        drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D)
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 100, height: 100, close: vi.fn() })))
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp(Playground).use(VolverPlugin, { iconsCollections: [normal] })
    app.component('RouterLink', { render: () => h('a') })
    onTestFinished(() => {
        app.unmount()
        root.remove()
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })
    app.mount(root)
    await vi.waitFor(() => expect(root.querySelectorAll('ol img')).toHaveLength(12))
    const click = async (label: string) => {
        const button = [...root.querySelectorAll('button')].find(el => el.textContent.trim() === label)!
        expect(button.disabled).toBe(false)
        button.focus()
        button.click()
        await nextTick()
    }
    const choose = (name: string, ...files: File[]) => {
        const field = root.querySelector(`input[name="${name}"]`)!
        Object.defineProperty(field, 'files', { value: files, configurable: true })
        field.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return { root, click, choose, image, text, terminate, revoke }
}

it('prepares sample previews without model calls, ranks only on request and clears all preview URLs', async () => {
    const { root, click, image, text, terminate, revoke } = await mount()
    expect(image).not.toHaveBeenCalled()
    expect(text).not.toHaveBeenCalled()
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    expect(image).toHaveBeenCalledTimes(12)
    expect(terminate).toHaveBeenCalledOnce()
    await click('Find similar')
    await vi.waitFor(() => expect(root.querySelectorAll('ol img')).toHaveLength(11))
    expect(image).toHaveBeenCalledTimes(12)
    expect(root.querySelector('ol')!.textContent).not.toContain('red circle')
    expect(text).not.toHaveBeenCalled()
    const field = root.querySelector<HTMLInputElement>('input[name="description"]')!
    expect(field.value).toBe('')
    field.value = 'a blue square'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    await click('Search by text')
    await vi.waitFor(() => expect(root.querySelector('output')!.textContent).toContain('ranked by description'))
    expect(text).toHaveBeenCalledOnce()
    expect(root.querySelectorAll('ol img')).toHaveLength(12)
    await click('Clear all')
    expect(root.querySelectorAll('ol img')).toHaveLength(0)
    expect(terminate).toHaveBeenCalledTimes(2)
    expect(revoke).toHaveBeenCalledTimes(12)
})

const jpeg = () => new File([Uint8Array.of(255, 216, 255, 42)], 'reference.jpg', { type: 'image/jpeg' })
const enterColor = async (root: HTMLElement, value: string) => {
    const field = root.querySelector<HTMLInputElement>('input[name="padding-hex"]')!
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    return field
}

it('keeps only the requested model, reuses catalog vectors and retries a failed switch', async () => {
    const { root, click, choose, image, text, terminate } = await mount()
    root.querySelector<HTMLInputElement>('input[value="contain"]')!.click()
    await nextTick()
    await enterColor(root, '3456ab')
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    expect(image.mock.instances[0]).toMatchObject({ terminated: true })
    for (let i = 1; i <= 2; i++) {
        await click('Search by text')
        await vi.waitFor(() => expect(text).toHaveBeenCalledTimes(i))
        await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('output')))
    }
    expect(text.mock.instances[0]).toBe(text.mock.instances[1])
    await click('Find similar')
    await vi.waitFor(() => expect(root.querySelector('output img')).toBeTruthy())
    expect(text.mock.instances[0]).toMatchObject({ terminated: false })
    expect(image).toHaveBeenCalledTimes(12)
    image.mockRejectedValueOnce(new Error('Failed to initialize'))
    choose('reference', jpeg())
    await vi.waitFor(() => expect(root.querySelector('.vv-alert--danger')).toBeTruthy())
    expect(text.mock.instances[0]).toMatchObject({ terminated: true })
    expect(terminate.mock.invocationCallOrder[1]).toBeLessThan(image.mock.invocationCallOrder[12])
    expect(image.mock.instances[12]).toMatchObject({ terminated: true })
    expect(root.querySelector('output img')).toBeTruthy()
    choose('reference', jpeg())
    await vi.waitFor(() => expect(root.querySelector('output')!.textContent).toContain('reference.jpg'))
    expect(image.mock.instances[13]).toMatchObject({ fit: 'contain', background: '#3456ab', terminated: false })
    const field = root.querySelector<HTMLInputElement>('input[name="description"]')!
    field.value = 'a blue circle'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    await click('Search by text')
    await vi.waitFor(() => expect(root.querySelector('output')!.textContent).toContain('a blue circle'))
    expect(image.mock.instances[13]).toMatchObject({ terminated: true })
    expect(terminate.mock.invocationCallOrder[3]).toBeLessThan(text.mock.invocationCallOrder[2])
    expect(text.mock.instances[2]).not.toBe(text.mock.instances[0])
    await click('Clear all')
    expect(terminate).toHaveBeenCalledTimes(5)
})

it('separates startup and model file progress from completed images, then stops the clock', async () => {
    const { root, click, image } = await mount()
    const first = Promise.withResolvers<ReturnType<typeof projection>>()
    const second = Promise.withResolvers<ReturnType<typeof projection>>()
    image.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    vi.useFakeTimers()
    onTestFinished(() => {
        vi.useRealTimers()
    })
    const timers = vi.getTimerCount()
    await click('Build index')
    await vi.advanceTimersByTimeAsync(2000)
    const bar = () => root.querySelector('progress')!
    expect(bar().hasAttribute('value')).toBe(false)
    expect(bar().parentElement!.querySelector('output')?.textContent).toContain('Preparing the image model')
    expect(root.textContent).toContain('2 s')
    const update = image.mock.calls[0][1]!.onProgress!
    const file = { status: WorkerStatus.Progress as const, file: 'onnx/vision_model_quantized.onnx', loaded: 40, total: 100, progress: 40, name: 'model' }
    update(file)
    await nextTick()
    expect(bar().position).toBeCloseTo(0.4)
    update({ ...file, progress: 100, loaded: 100 })
    await nextTick()
    expect(bar().hasAttribute('value')).toBe(false)
    first.resolve(projection())
    await vi.advanceTimersByTimeAsync(100)
    expect(root.textContent).toContain('Indexed 1 of 12')
    expect(bar().position).toBeCloseTo(1 / 12)
    await click('Stop and clear index')
    second.resolve(projection())
    update(file)
    await vi.advanceTimersByTimeAsync(1000)
    expect(root.querySelector('progress')).toBeNull()
    expect(root.textContent).toContain('Index cleared.')
    expect(vi.getTimerCount()).toBe(timers)
})

it('moves focus into search, reveals the ranking and invalidates a description when edited', async () => {
    const { root, click } = await mount()
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    await click('Build index')
    await vi.waitFor(() => expect(document.activeElement).toBe(root.querySelector('input[name="description"]')))
    const field = root.querySelector<HTMLInputElement>('input[name="description"]')!
    const description = field.value
    await click('Search by text')
    await vi.waitFor(() => expect(root.querySelector('output')!.textContent).toContain(description))
    const summary = root.querySelector('output')!
    expect(document.activeElement).toBe(summary)
    expect(scroll.mock.instances).toContain(summary)
    field.value = 'a different description'
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(root.querySelector('ol')!.getAttribute('aria-label')).toBe('Collection'))
    expect(summary.textContent).not.toContain(description)
    await click('Find similar')
    await vi.waitFor(() => expect(summary.querySelector('img')?.getAttribute('src')).toBe('blob:sample-0'))
    expect(summary.textContent).toContain('red circle')
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(summary)
    await click('Clear all')
    expect(document.activeElement?.textContent?.trim()).toBe('Open images')
})

it('keeps the active image ranking and index when a replacement fails or is canceled', async () => {
    const { root, click, choose, terminate, revoke, image } = await mount()
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    choose('reference', jpeg())
    await vi.waitFor(() => expect(root.querySelector('output img')).toBeTruthy())
    const url = root.querySelector('output img')!.getAttribute('src')
    choose('catalog', jpeg(), new File(['bad'], 'private.png'))
    await vi.waitFor(() => expect(root.querySelector('.vv-alert--danger')?.textContent).toContain('Image 2'))
    expect(root.textContent).not.toContain('private.png')
    expect(root.querySelectorAll('ol img')).toHaveLength(12)
    expect(root.querySelector('output img')!.getAttribute('src')).toBe(url)
    expect(revoke).not.toHaveBeenCalledWith(url)
    const pending = Promise.withResolvers<ImageBitmap>()
    vi.mocked(createImageBitmap).mockReturnValueOnce(pending.promise)
    choose('catalog', jpeg())
    await vi.waitFor(() => expect(root.textContent).toContain('Cancel selection'))
    await click('Cancel selection')
    pending.resolve({ width: 10, height: 10, close: vi.fn() } as unknown as ImageBitmap)
    await click('Find similar')
    await vi.waitFor(() => expect(root.querySelectorAll('ol img')).toHaveLength(11))
    expect(image).toHaveBeenCalledTimes(13)
    expect(terminate).toHaveBeenCalledOnce()
    expect(revoke).toHaveBeenCalledWith(url)
    choose('catalog', jpeg())
    await vi.waitFor(() => expect(root.querySelectorAll('ol img')).toHaveLength(1))
    expect(terminate).toHaveBeenCalledTimes(2)
    expect(root.querySelector('form')).toBeNull()
    expect(root.querySelector('output img')).toBeNull()
    expect(document.activeElement?.textContent?.trim()).toBe('Build index')
})

it('shows both download sizes in the collapsed summary without starting inference', async () => {
    const { root, image, text } = await mount()
    const details = root.querySelector<HTMLDetailsElement>('#visual-downloads')!
    const summary = details.querySelector('summary')!
    expect(details.open).toBe(false)
    expect(summary.textContent).toContain('89 MB')
    expect(summary.textContent).toContain('65 MB')
    summary.click()
    await nextTick()
    expect(details.open).toBe(true)
    expect(details.textContent).toContain('WebAssembly')
    expect(details.textContent).toContain('tokenizer')
    expect(details.textContent).toContain('stay on this device')
    summary.click()
    await nextTick()
    expect(details.open).toBe(false)
    expect(image).not.toHaveBeenCalled()
    expect(text).not.toHaveBeenCalled()
})

it('syncs the picker, hex value, quick colors and reset without starting a download', async () => {
    const { root, click, image, text } = await mount()
    root.querySelector<HTMLInputElement>('input[value="contain"]')!.click()
    await nextTick()
    const picker = root.querySelector<HTMLInputElement>('input[name="padding-color"]')!
    expect(picker.value).toBe('#ffffff')
    const hex = await enterColor(root, '#3A6B90')
    expect(picker.value).toBe('#3a6b90')
    expect(root.querySelector<HTMLImageElement>('ol img')!.style.backgroundColor).toMatch(/#3a6b90|rgb\(58, 107, 144\)/u)
    for (const [label, value] of [['Neutral gray', '#808080'], ['White', '#ffffff'], ['Black', '#000000']]) {
        const button = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
        button.click()
        await nextTick()
        expect(button.getAttribute('aria-pressed')).toBe('true')
        expect(picker.value).toBe(value)
        expect(hex.value).toBe(value)
    }
    picker.value = '#012abc'
    picker.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(hex.value).toBe('#012abc')
    await click('Reset')
    expect(picker.value).toBe('#ffffff')
    expect(hex.value).toBe('#ffffff')
    expect(image).not.toHaveBeenCalled()
    expect(text).not.toHaveBeenCalled()
})

it('keeps the active ranking for incomplete and equivalent hex values, and clears it only for a new color', async () => {
    const { root, click, terminate, image } = await mount()
    root.querySelector<HTMLInputElement>('input[value="contain"]')!.click()
    await nextTick()
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    await click('Find similar')
    await vi.waitFor(() => expect(root.querySelector('output img')).toBeTruthy())
    for (const value of ['', '#abc', '#12345z', '#12345678']) {
        const field = await enterColor(root, value)
        expect(field.getAttribute('aria-invalid')).toBe('true')
        expect(root.querySelector<HTMLInputElement>('input[type="color"]')!.value).toBe('#ffffff')
        expect(root.querySelector('output img')).toBeTruthy()
    }
    const field = await enterColor(root, '#FFFFFF')
    expect(field.getAttribute('aria-invalid')).not.toBe('true')
    expect(terminate).toHaveBeenCalledOnce()
    await enterColor(root, '#113355')
    expect(terminate).toHaveBeenCalledOnce()
    expect(root.querySelector('output img')).toBeNull()
    expect(root.querySelectorAll('ol img')).toHaveLength(12)
    await enterColor(root, '#ab')
    const build = [...root.querySelectorAll('button')].find(button => button.textContent.trim() === 'Build index')!
    expect(build.disabled).toBe(true)
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(field.value).toBe('#113355')
    expect(build.disabled).toBe(false)
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    expect(image.mock.instances.at(-1)).toMatchObject({ fit: 'contain', background: '#113355' })
})

it('discards a draft by touch without resetting a custom color or the ranking', async () => {
    const { root, click, image } = await mount()
    root.querySelector<HTMLInputElement>('input[value="contain"]')!.click()
    await nextTick()
    const field = await enterColor(root, '3a6b90')
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    await click('Find similar')
    await vi.waitFor(() => expect(root.querySelector('output img')).toBeTruthy())
    const ranking = root.querySelector('output')!.textContent
    await enterColor(root, '3a6')
    const hint = root.querySelector('fieldset[aria-labelledby="padding-label"] output#padding-error')!
    expect(hint.textContent).not.toContain('Escape')
    expect(root.querySelector('output[tabindex="-1"]')!.textContent).toBe(ranking)
    const keep = [...root.querySelectorAll('button')].find(button => button.textContent.trim() === 'Keep #3a6b90')!
    expect(keep.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await click('Keep #3a6b90')
    expect(field.value).toBe('#3a6b90')
    expect(root.querySelector('#padding-error')).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('#padding-color'))
    expect(root.querySelector('output')!.textContent).toBe(ranking)
    expect(image).toHaveBeenCalledTimes(12)
})

it('drops an unfinished color on switching modes, preserves the valid color and locks controls during indexing', async () => {
    const { root, click, image } = await mount()
    const selectFit = async (value: string) => {
        root.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.click()
        await nextTick()
    }
    await selectFit('contain')
    await enterColor(root, '0088FF')
    const hex = await enterColor(root, '#45')
    expect(hex.getAttribute('aria-describedby')).toContain('padding-error')
    expect(root.querySelector('#padding-error')?.textContent).toContain('#0088ff')
    await selectFit('cover')
    expect(root.querySelector('#padding-error')).toBeNull()
    await selectFit('contain')
    expect(root.querySelector<HTMLInputElement>('input[name="padding-hex"]')!.value).toBe('#0088ff')
    const pending = Promise.withResolvers<ReturnType<typeof projection>>()
    image.mockReturnValueOnce(pending.promise)
    await click('Build index')
    const controls = [...root.querySelectorAll<HTMLInputElement | HTMLButtonElement>('[aria-labelledby="padding-label"] input, [aria-labelledby="padding-label"] button')]
    expect(controls).toHaveLength(6)
    expect(controls.every(control => control.disabled)).toBe(true)
    await click('Stop and clear index')
    pending.resolve(projection())
    expect(controls.every(control => !control.disabled)).toBe(true)
    expect(root.querySelector<HTMLInputElement>('input[type="color"]')!.value).toBe('#0088ff')
})

it('previews both fits locally and invalidates the ranking and vectors but not the catalog on framing changes', async () => {
    const { root, click, image, terminate, revoke } = await mount()
    const fit = (value: string) => root.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!
    expect(fit('cover').checked).toBe(true)
    expect(root.querySelectorAll('fieldset img')).toHaveLength(2)
    fit('contain').click()
    await nextTick()
    expect(image).not.toHaveBeenCalled()
    await click('Build index')
    expect(fit('cover').disabled).toBe(true)
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    expect(image.mock.instances[0]).toMatchObject({ fit: 'contain', background: '#ffffff' })
    await click('Find similar')
    await vi.waitFor(() => expect(root.querySelector('output img')).toBeTruthy())
    const color = root.querySelector<HTMLInputElement>('input[type="color"]')!
    color.value = '#123456'
    color.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(root.querySelector('form')).toBeNull()
    expect(root.querySelector('output img')).toBeNull()
    expect(root.querySelectorAll('ol img')).toHaveLength(12)
    expect(terminate).toHaveBeenCalledOnce()
    expect(revoke).not.toHaveBeenCalled()
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    expect(image.mock.instances.at(-1)).toMatchObject({ fit: 'contain', background: '#123456' })
    fit('cover').click()
    await nextTick()
    expect(terminate).toHaveBeenCalledTimes(2)
    expect(root.querySelector('form')).toBeNull()
    expect(root.querySelector('input[type="color"]')).toBeNull()
    expect(root.querySelectorAll('ol img')).toHaveLength(12)
})

it('composites local previews onto neutral gray before displaying colored contain margins', async () => {
    const { root, choose, image } = await mount()
    root.querySelector<HTMLInputElement>('input[value="contain"]')!.click()
    await nextTick()
    const color = root.querySelector<HTMLInputElement>('input[type="color"]')!
    color.value = '#ff0000'
    color.dispatchEvent(new Event('input', { bubbles: true }))
    const context = document.createElement('canvas').getContext('2d')!
    vi.mocked(context.fillRect).mockClear()
    choose('catalog', jpeg())
    await vi.waitFor(() => expect(root.querySelectorAll('ol img')).toHaveLength(1))
    expect(context.fillStyle).toBe('rgb(128 128 128)')
    expect(context.fillRect).toHaveBeenCalledBefore(vi.mocked(context.drawImage))
    const preview = root.querySelector<HTMLImageElement>('ol img')!
    expect(preview.classList.contains('object-contain')).toBe(true)
    expect(preview.style.backgroundColor).toMatch(/#ff0000|rgb\(255, 0, 0\)/u)
    expect(image).not.toHaveBeenCalled()
})

it('stops initialization and ignores late embeddings without losing the selected catalog', async () => {
    const { root, click, image, terminate } = await mount()
    const pending = Promise.withResolvers<ReturnType<typeof projection>>()
    image.mockReturnValueOnce(pending.promise)
    await click('Build index')
    await click('Stop and clear index')
    expect(document.activeElement?.textContent?.trim()).toBe('Build index')
    expect(image.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(terminate).toHaveBeenCalledOnce()
    pending.resolve(projection())
    await nextTick()
    expect(root.querySelector('form')).toBeNull()
    expect(root.querySelectorAll('ol img')).toHaveLength(12)
    await click('Build index')
    await vi.waitFor(() => expect(root.querySelector('form')).toBeTruthy())
    expect(image).toHaveBeenCalledTimes(13)
})
