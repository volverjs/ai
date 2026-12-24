import type { Ref } from 'vue'
import { nextTick, onScopeDispose, ref, watch } from 'vue'

const steps = [100, 125, 150, 200, 250, 300, 400]

export const usePdfViewport = (viewport: Ref<HTMLElement | undefined>, page: () => number) => {
    const zoom = ref(100)
    let drag: { id: number, x: number, y: number, target: HTMLElement } | undefined
    const stop = (event?: PointerEvent) => {
        if (!drag || (event && drag.id !== event.pointerId)) {
            return
        }
        const { target, id } = drag
        drag = undefined
        if (target.hasPointerCapture(id)) {
            target.releasePointerCapture(id)
        }
    }
    const start = (event: PointerEvent) => {
        const view = viewport.value
        // Touch uses native two-axis scrolling, including inertia and browser pinch zoom.
        if (!view || drag || event.pointerType === 'touch' || event.button !== 0
            || (view.scrollWidth <= view.clientWidth && view.scrollHeight <= view.clientHeight)) {
            return
        }
        const target = event.currentTarget as HTMLElement
        target.setPointerCapture(event.pointerId)
        drag = { id: event.pointerId, x: view.scrollLeft + event.clientX, y: view.scrollTop + event.clientY, target }
    }
    const move = (event: PointerEvent) => {
        const view = viewport.value
        if (view && drag?.id === event.pointerId) {
            view.scrollLeft = drag.x - event.clientX
            view.scrollTop = drag.y - event.clientY
        }
    }
    const origin = () => {
        stop()
        viewport.value?.scrollTo(0, 0)
    }
    const fit = () => {
        zoom.value = 100
        origin()
    }
    const change = async (direction: 1 | -1, point?: MouseEvent) => {
        const view = viewport.value
        const next = steps[steps.indexOf(zoom.value) + direction]
        if (!view || !next) {
            return
        }
        stop()
        const rect = view.getBoundingClientRect()
        const x = point ? point.clientX - rect.left : view.clientWidth / 2
        const y = point ? point.clientY - rect.top : view.clientHeight / 2
        const width = view.scrollWidth
        const left = view.scrollLeft + x
        const top = view.scrollTop + y
        zoom.value = next
        await nextTick()
        if (width && zoom.value === next && viewport.value === view) {
            // A vertical scrollbar can change the width available to the scaled canvas.
            const ratio = view.scrollWidth / width
            view.scrollTo(left * ratio - x, top * ratio - y)
        }
    }
    const keydown = (event: KeyboardEvent) => {
        if (event.ctrlKey || event.metaKey || event.altKey) {
            return
        }
        if (event.key === '+' || event.key === '=') {
            void change(1)
        }
        else if (event.key === '-') {
            void change(-1)
        }
        else if (event.key === '0') {
            fit()
        }
        else {
            return
        }
        event.preventDefault()
    }
    watch(page, origin, { flush: 'post' })
    const release = () => stop()
    window.addEventListener('blur', release)
    onScopeDispose(() => {
        stop()
        window.removeEventListener('blur', release)
    })
    return { zoom, maxZoom: steps[steps.length - 1], change, fit, start, move, stop, keydown }
}
