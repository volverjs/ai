import { expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { passageAnchor, usePdfViewport } from '../docs/composables/usePdfViewport'

const setup = (anchor?: () => { x: number, y: number } | undefined) => {
    const view = document.createElement('div')
    const canvas = document.createElement('canvas')
    view.append(canvas)
    const page = ref(1)
    const scope = effectScope()
    const api = scope.run(() => usePdfViewport(ref(view), () => page.value, anchor))!
    Object.defineProperties(view, {
        clientWidth: { value: 400 },
        clientHeight: { value: 560 },
        scrollWidth: { get: () => api.zoom.value * 4 },
        scrollHeight: { get: () => api.zoom.value * 5.6 },
    })
    view.getBoundingClientRect = () => new DOMRect(30, 60, 400, 560)
    const captured = new Set<number>()
    canvas.setPointerCapture = id => captured.add(id)
    canvas.hasPointerCapture = id => captured.has(id)
    canvas.releasePointerCapture = id => captured.delete(id)
    canvas.addEventListener('pointerdown', api.start)
    canvas.addEventListener('pointermove', api.move)
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        canvas.addEventListener(event, api.stop)
    }
    const pointer = (type: string, x: number, y: number, pointerId = 1, pointerType = 'mouse', button = 0) => {
        canvas.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId, pointerType, button }))
    }
    return { ...api, page, view, scope, pointer, captured }
}

it('targets the literal word only for complete coverage and otherwise uses a verified box', () => {
    const first = { x: 10, y: 120, width: 40, height: 20 }
    const code = { x: 80, y: 120, width: 40, height: 20 }
    const hit = { text: 'Code AX-204.', coverage: 'full' as const, regions: [first, code] }
    expect(passageAnchor(hit, 'ax-204')).toBe(code)
    expect(passageAnchor(hit, 'AX-204.')).toBe(code)
    expect(passageAnchor({ ...hit, text: 'Code AX-204' }, ' ax-204!? ')).toBe(code)
    expect(passageAnchor(hit, 'AX204')).toBe(first)
    expect(passageAnchor({ ...hit, text: 'Code ...' }, '...')).toBe(first)
    expect(passageAnchor({ ...hit, text: 'Code\u0085AX-204.' }, 'ax-204')).toBe(code)
    expect(passageAnchor({ ...hit, text: 'Code\uFEFFAX-204.,:;!?' }, 'ax-204')).toBe(code)
    expect(passageAnchor({ ...hit, text: `Code AX-204${'.'.repeat(360)}x` }, 'ax-204')).toBe(first)
    expect(passageAnchor(hit, 'what is the code?')).toBe(first)
    expect(passageAnchor({ ...hit, coverage: 'partial' }, 'ax-204')).toBe(first)
    expect(passageAnchor({ ...hit, coverage: 'none', regions: [] }, 'code')).toBeUndefined()
})

it('reveals the outer viewport, focuses the canvas once and keeps the selected point visible through zoom and fit', async () => {
    const { view, scope, reveal, change, fit } = setup(() => ({ x: view.scrollWidth * 0.75, y: view.scrollHeight * 0.8 }))
    const canvas = view.querySelector('canvas')!
    const focus = vi.spyOn(canvas, 'focus')
    const viewer = document.createElement('div')
    viewer.append(view)
    const toolbarScroll = vi.spyOn(viewer, 'scrollIntoView')
    const previewScroll = vi.spyOn(view, 'scrollIntoView')
    try {
        reveal(canvas, viewer)
        expect(focus).toHaveBeenCalledWith({ preventScroll: true })
        expect(toolbarScroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }))
        expect(previewScroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }))
        for (let i = 0; i < 6; i++) {
            await change(1)
            expect(view.scrollLeft + 200).toBeCloseTo(view.scrollWidth * 0.75)
            expect(view.scrollTop + 280).toBeCloseTo(view.scrollHeight * 0.8)
        }
        fit()
        await nextTick()
        expect(view.scrollTop + 280).toBeCloseTo(view.scrollHeight * 0.8)
        expect(focus).toHaveBeenCalledOnce()
    }
    finally {
        scope.stop()
    }
})

it('keeps the clicked point anchored, respects zoom limits and resets both axes to fit', async () => {
    const { change, fit, zoom, maxZoom, view, scope } = setup()
    try {
        await change(-1)
        expect(zoom.value).toBe(100)
        const point = new MouseEvent('dblclick', { clientX: 230, clientY: 300 })
        await change(1, point)
        expect([view.scrollLeft, view.scrollTop]).toEqual([50, 60])
        await change(1, point)
        expect([view.scrollLeft, view.scrollTop]).toEqual([100, 120])
        await change(-1, point)
        expect([view.scrollLeft, view.scrollTop]).toEqual([50, 60])
        for (let i = 0; i < 10; i++) {
            await change(1)
        }
        expect(zoom.value).toBe(maxZoom)
        fit()
        expect([zoom.value, view.scrollLeft, view.scrollTop]).toEqual([100, 0, 0])
    }
    finally {
        scope.stop()
    }
})

it('preserves browser zoom shortcuts and resets only the pan on a page change', async () => {
    const { keydown, zoom, view, scope, pointer, captured, page } = setup()
    try {
        const key = (key: string, ctrlKey = false) => {
            const event = new KeyboardEvent('keydown', { key, ctrlKey, cancelable: true })
            keydown(event)
            return event.defaultPrevented
        }
        expect(key('+', true)).toBe(false)
        expect(key('ArrowDown')).toBe(false)
        expect(key('+')).toBe(true)
        await nextTick()
        expect([view.scrollLeft, view.scrollTop]).toEqual([50, 70])
        pointer('pointerdown', 90, 100)
        pointer('pointermove', 60, 60)
        expect([view.scrollLeft, view.scrollTop]).toEqual([80, 110])
        page.value++
        await nextTick()
        expect(captured.size).toBe(0)
        expect([zoom.value, view.scrollLeft, view.scrollTop]).toEqual([125, 0, 0])
        expect(key('-')).toBe(true)
        expect(zoom.value).toBe(100)
        key('=')
        key('0')
        expect(zoom.value).toBe(100)
    }
    finally {
        scope.stop()
    }
})

it.each(['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'dispose'])('releases the active drag on %s and leaves touch scrolling native', async (event) => {
    const { change, view, scope, pointer, captured } = setup()
    try {
        pointer('pointerdown', 90, 100)
        expect(captured.size).toBe(0)
        await change(1, new MouseEvent('dblclick', { clientX: 30, clientY: 60 }))
        pointer('pointerdown', 90, 100, 1, 'touch')
        pointer('pointerdown', 90, 100, 1, 'mouse', 2)
        expect(captured.size).toBe(0)
        pointer('pointerdown', 90, 100)
        pointer('pointermove', 70, 50)
        pointer('pointermove', 0, 0, 2)
        pointer('pointerup', 0, 0, 2)
        expect(captured).toEqual(new Set([1]))
        if (event === 'dispose') {
            scope.stop()
        }
        else if (event === 'blur') {
            window.dispatchEvent(new Event('blur'))
        }
        else {
            pointer(event, 70, 50)
        }
        pointer('pointermove', 10, 10)
        expect(captured.size).toBe(0)
        expect([view.scrollLeft, view.scrollTop]).toEqual([20, 50])
    }
    finally {
        scope.stop()
    }
})
