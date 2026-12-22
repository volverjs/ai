import type { Ref } from 'vue'
import type { DocumentCorners, OcrRotation } from '../../src'
import { computed, onScopeDispose, shallowRef } from 'vue'

const zoom = 3
const margin = 8
const gap = 40

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const placement = (x: number, y: number) => {
    const viewport = window.visualViewport
    const left = (viewport?.offsetLeft ?? 0) + margin
    const top = (viewport?.offsetTop ?? 0) + margin
    const right = left + (viewport?.width ?? window.innerWidth) - 2 * margin
    const bottom = top + (viewport?.height ?? window.innerHeight) - 2 * margin
    const above = y - top
    const below = bottom - y
    const size = Math.min(112, right - left, Math.max(above, below) - gap)
    if (size < 48) {
        return
    }
    const preferred = above >= size + gap ? y - gap - size : y + gap
    return {
        left: `${clamp(x - size / 2, left, right - size)}px`,
        top: `${clamp(preferred, top, bottom - size)}px`,
        width: `${size}px`,
        height: `${size}px`,
    }
}

type Drag = {
    index: number
    pointerId: number
    target: HTMLElement
    offsetX: number
    offsetY: number
    bounds: DOMRect
}

export const useCornerDrag = (stage: Ref<HTMLElement | undefined>, corners: Ref<DocumentCorners>, angle: Ref<OcrRotation>) => {
    const active = shallowRef<Drag>()
    const loupe = computed(() => {
        if (!active.value) {
            return
        }
        const { bounds, index } = active.value
        const { x, y } = corners.value[index]
        const position = placement(bounds.left + x * bounds.width, bounds.top + y * bounds.height)
        if (!position) {
            return
        }
        // Sample the oriented page, not the overlay or the finger's offset within the hit target.
        const width = bounds.width * zoom
        const height = bounds.height * zoom
        const swap = angle.value === 90 || angle.value === 270
        return {
            position,
            image: {
                width: `${swap ? height : width}px`,
                height: `${swap ? width : height}px`,
                transform: `translate(-50%, -50%) translate(${(0.5 - x) * width}px, ${(0.5 - y) * height}px) rotate(${angle.value}deg)`,
            },
        }
    })

    const startDrag = (index: number, event: PointerEvent) => {
        if (active.value || event.button !== 0 || !stage.value) {
            return
        }
        const target = event.currentTarget as HTMLButtonElement
        const bounds = stage.value.getBoundingClientRect()
        if (target.disabled || !bounds.width || !bounds.height) {
            return
        }
        target.setPointerCapture(event.pointerId)
        const point = corners.value[index]
        active.value = {
            index,
            pointerId: event.pointerId,
            target,
            offsetX: event.clientX - bounds.left - point.x * bounds.width,
            offsetY: event.clientY - bounds.top - point.y * bounds.height,
            bounds,
        }
    }
    const move = (index: number, x: number, y: number) => {
        const next: [...DocumentCorners] = [...corners.value]
        next[index] = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) }
        corners.value = next
    }
    const drag = (event: PointerEvent) => {
        const current = active.value
        if (!current || current.pointerId !== event.pointerId || !stage.value) {
            return
        }
        const bounds = stage.value.getBoundingClientRect()
        if (!bounds.width || !bounds.height) {
            return
        }
        active.value = { ...current, bounds }
        move(current.index, (event.clientX - current.offsetX - bounds.left) / bounds.width, (event.clientY - current.offsetY - bounds.top) / bounds.height)
    }
    const stopDrag = () => {
        const current = active.value
        active.value = undefined
        if (current?.target.hasPointerCapture(current.pointerId)) {
            current.target.releasePointerCapture(current.pointerId)
        }
    }
    const endDrag = (event: PointerEvent) => {
        if (active.value?.pointerId === event.pointerId) {
            stopDrag()
        }
    }
    window.addEventListener('blur', stopDrag)
    window.addEventListener('pagehide', stopDrag)
    onScopeDispose(() => {
        stopDrag()
        window.removeEventListener('blur', stopDrag)
        window.removeEventListener('pagehide', stopDrag)
    })
    return { startDrag, drag, endDrag, stopDrag, move, loupe }
}
