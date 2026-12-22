import type { DocumentCorners, OcrRotation } from '../src'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref, shallowRef } from 'vue'
import { useCornerDrag } from '../docs/composables/useCornerDrag'
import { fullPage } from '../src/documentGeometry'

const viewport = { offsetLeft: 0, offsetTop: 0, width: 320, height: 640 }
const setup = (rotation: OcrRotation = 0) => {
    vi.stubGlobal('visualViewport', { ...viewport })
    const stage = document.createElement('div')
    const bounds = new DOMRect(30, 60, 260, 500)
    stage.getBoundingClientRect = () => bounds
    const corners = shallowRef<DocumentCorners>(fullPage)
    const scope = effectScope()
    const api = scope.run(() => useCornerDrag(ref(stage), corners, ref(rotation)))!
    const handle = document.createElement('button')
    const captured = new Set<number>()
    handle.setPointerCapture = id => captured.add(id)
    handle.hasPointerCapture = id => captured.has(id)
    handle.releasePointerCapture = id => captured.delete(id)
    handle.addEventListener('pointerdown', event => api.startDrag(0, event))
    handle.addEventListener('pointermove', api.drag)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
        handle.addEventListener(type, api.endDrag)
    }
    const fire = (type: string, clientX = 30, clientY = 60, pointerId = 1, button = 0) => {
        handle.dispatchEvent(new PointerEvent(type, { clientX, clientY, pointerId, button }))
    }
    return { ...api, bounds, corners, scope, captured, fire }
}

afterEach(() => vi.unstubAllGlobals())

it('keeps the original grab offset and ignores other pointers and secondary buttons', () => {
    const { fire, corners, loupe, scope, captured } = setup()
    try {
        fire('pointerdown', 30, 60, 1, 2)
        expect(loupe.value).toBeUndefined()
        fire('pointerdown', 49, 50)
        expect(loupe.value).toBeDefined()
        fire('pointermove', 49, 50)
        expect(corners.value[0]).toEqual({ x: 0, y: 0 })
        fire('pointerdown', 100, 200, 2)
        fire('pointermove', 100, 200, 2)
        fire('pointerup', 100, 200, 2)
        expect(captured).toEqual(new Set([1]))
        expect(corners.value[0]).toEqual({ x: 0, y: 0 })
        fire('pointermove', 114, 300)
        expect(corners.value[0]).toEqual({ x: 0.25, y: 0.5 })
        expect(corners.value.slice(1)).toEqual(fullPage.slice(1))
    }
    finally {
        scope.stop()
    }
})

it.each([0, 90, 180, 270] as const)('magnifies the selected point in the oriented image at %i degrees', (rotation) => {
    const { fire, loupe, scope } = setup(rotation)
    try {
        fire('pointerdown')
        fire('pointermove', 95, 185)
        const swap = rotation === 90 || rotation === 270
        expect(loupe.value?.image).toEqual({
            width: swap ? '1500px' : '780px',
            height: swap ? '780px' : '1500px',
            transform: `translate(-50%, -50%) translate(195px, 375px) rotate(${rotation}deg)`,
        })
    }
    finally {
        scope.stop()
    }
})

it('flips below the top edge, clamps at both sides and follows the visual viewport', () => {
    const { fire, loupe, corners, scope } = setup()
    try {
        fire('pointerdown')
        expect(loupe.value?.position).toMatchObject({ left: '8px', top: '100px', width: '112px' })
        fire('pointermove', 450, 700)
        expect(corners.value[0]).toEqual({ x: 1, y: 1 })
        expect(loupe.value?.position).toMatchObject({ left: '200px', top: '408px' })
        vi.stubGlobal('visualViewport', { offsetLeft: 60, offsetTop: 100, width: 240, height: 240 })
        fire('pointermove', 75, 220)
        expect(loupe.value?.position).toEqual({ left: '68px', top: '108px', width: '72px', height: '72px' })
    }
    finally {
        scope.stop()
    }
})

it.each(['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'pagehide', 'dispose'])('hides the lens and stops dragging on %s', (type) => {
    const { fire, loupe, scope, captured, corners } = setup()
    try {
        fire('pointerdown')
        expect(loupe.value).toBeDefined()
        if (type === 'dispose') {
            scope.stop()
        }
        else if (type === 'pagehide' || type === 'blur') {
            window.dispatchEvent(new Event(type))
        }
        else {
            fire(type)
        }
        fire('pointermove', 200, 200)
        expect(loupe.value).toBeUndefined()
        expect(captured.size).toBe(0)
        expect(corners.value).toEqual(fullPage)
    }
    finally {
        scope.stop()
    }
})
