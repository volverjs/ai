<script setup lang="ts">
import type { DocumentField, DocumentPage, DocumentPassage } from '~/documents'
import { VvAlert, VvButton, VvDialog, VvSelect } from '@volverjs/ui-vue/components'
import { computed, nextTick, ref, watch } from 'vue'
import { passageAnchor, usePdfViewport } from '@/composables/usePdfViewport'

const props = defineProps<{ page: DocumentPage, busy: boolean, error?: string, passage?: DocumentPassage | DocumentField, query?: string }>()
const emit = defineEmits<{ navigate: [page: number], cancel: [] }>()
const target = ref<HTMLElement>()
const canvas = ref<HTMLCanvasElement>()
const viewer = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const expandButton = ref<InstanceType<typeof VvButton>>()
const expanded = ref(false)
const boxes = ref(false)
const navigation = ref<HTMLElement>()
let restore: HTMLSelectElement | undefined
watch(() => props.busy, async (busy) => {
    if (busy) {
        const active = document.activeElement
        restore = active instanceof HTMLSelectElement && navigation.value?.contains(active) ? active : undefined
        return
    }
    const select = restore
    restore = undefined
    await nextTick()
    if (select && (document.activeElement === document.body || document.activeElement instanceof HTMLDialogElement)) {
        select.focus({ preventScroll: true })
    }
})
const navigate = (number: number) => {
    if (!props.busy && number >= 1 && number <= props.page.pageCount && number !== props.page.number) {
        emit('navigate', number)
    }
}
const pages = computed(() => Array.from({ length: props.page.pageCount }, (_, index) => ({
    label: `${index + 1}/${props.page.pageCount}`,
    value: index + 1,
})))
const anchor = computed(() => props.passage && passageAnchor(props.passage, props.query))
const { zoom, maxZoom, change, fit, reveal, start, move, stop, keydown } = usePdfViewport(viewport, () => props.page.number, () => {
    const box = anchor.value
    const el = canvas.value
    if (!box || !el) {
        return undefined
    }
    return {
        x: (box.x + box.width / 2) * el.clientWidth / props.page.width,
        y: (box.y + box.height / 2) * el.clientHeight / props.page.height,
    }
})
watch(expanded, fit)
watch([() => props.page, canvas, boxes, () => props.passage], ([page, el, , passage]) => {
    if (!page.preview || !el) {
        return
    }
    el.width = page.width
    el.height = page.height
    const context = el.getContext('2d')!
    context.putImageData(new ImageData(page.preview, page.width, page.height), 0, 0)
    if (passage) {
        context.fillStyle = getComputedStyle(el).color
        context.globalAlpha = 0.3
        for (const box of passage.regions) {
            context.fillRect(box.x, box.y, box.width, box.height)
        }
        context.globalAlpha = 1
    }
    if (boxes.value) {
        context.strokeStyle = getComputedStyle(el).color
        context.lineWidth = Math.max(1, page.width / 750)
        for (const box of page.blocks) {
            context.strokeRect(box.x, box.y, box.width, box.height)
        }
    }
}, { flush: 'post' })
const revealSelection = () => {
    if (props.passage && canvas.value && viewer.value) {
        reveal(canvas.value, viewer.value)
    }
}
defineExpose({ revealSelection })
watch([() => props.passage, canvas], async ([passage, el]) => {
    if (passage && el) {
        await nextTick()
        if (el === canvas.value && passage === props.passage) {
            revealSelection()
        }
    }
}, { flush: 'post' })
</script>

<template>
    <div class="min-w-0">
        <VvDialog v-model="expanded" aria-label="Document preview" modifiers="fullscreen" class="pdf-dialog" @close="expandButton?.$el?.focus()">
            <template #header>
                <output class="text-14" aria-live="polite">
                    <template v-if="busy">Reading page…</template>
                    <template v-else>Page {{ page.number }} of {{ page.pageCount }}</template>
                </output>
                <VvButton v-if="busy" label="Cancel" aria-label="Cancel reading" modifiers="action" @click="emit('cancel')" />
                <VvButton class="pdf-close" icon="minimize" title="Exit full screen" aria-label="Exit full screen" modifiers="action-quiet" @click="expanded = false" />
            </template>
            <div ref="target" class="h-full" />
        </VvDialog>
        <Teleport v-if="target" :to="target" :disabled="!expanded">
            <div ref="viewer" class="pdf-viewer flex flex-col min-w-0" :class="{ 'h-full': expanded }">
                <div class="pdf-toolbar flex flex-wrap items-center justify-between bg-surface-2">
                    <fieldset ref="navigation" class="pdf-controls flex items-center" aria-label="Page navigation">
                        <VvButton icon="chevron-left" title="Previous page" aria-label="Previous page" modifiers="action-quiet" :aria-disabled="busy || page.number === 1" @click="navigate(page.number - 1)" />
                        <VvSelect name="pdf-page" aria-label="Go to page" class="pdf-pages mb-0" :model-value="page.number" :options="pages" :disabled="busy || page.pageCount === 1" @update:model-value="navigate" />
                        <VvButton icon="chevron-right" title="Next page" aria-label="Next page" modifiers="action-quiet" :aria-disabled="busy || page.number === page.pageCount" @click="navigate(page.number + 1)" />
                        <VvButton :label="boxes ? 'Hide boxes' : 'Show boxes'" :pressed="boxes" :disabled="!page.blocks.length" modifiers="action-quiet" @click="boxes = !boxes" />
                    </fieldset>
                    <fieldset class="pdf-controls flex items-center" aria-label="Preview zoom">
                        <VvButton icon="zoom-out" title="Zoom out" aria-label="Zoom out" modifiers="action-quiet" :aria-disabled="zoom === 100" @click="change(-1)" />
                        <output class="text-14" aria-label="Zoom relative to page width">{{ zoom }}%</output>
                        <VvButton icon="zoom-in" title="Zoom in" aria-label="Zoom in" modifiers="action-quiet" :aria-disabled="zoom === maxZoom" @click="change(1)" />
                        <VvButton label="Fit width" modifiers="action-quiet" @click="fit" />
                        <VvButton v-if="!expanded" ref="expandButton" icon="maximize" title="Full screen" aria-label="Full screen" modifiers="action-quiet" @click="expanded = true" />
                    </fieldset>
                </div>
                <VvAlert v-if="expanded && error" modifiers="danger" :title="error" />
                <div class="pdf-frame" :class="{ 'pdf-frame--expanded': expanded }" :style="{ aspectRatio: `${page.width} / ${page.height}` }">
                    <section ref="viewport" tabindex="-1" class="pdf-viewport overflow-auto" :class="{ 'pdf-zoomed': zoom > 100 }" aria-label="Document preview">
                        <canvas
                            ref="canvas" class="block max-w-none text-brand-graphic" :aria-label="`Original page ${page.number}`"
                            tabindex="0" aria-describedby="pdf-controls-help" :style="{ width: `${zoom}%` }" @keydown="keydown"
                            @pointerdown="start" @pointermove="move" @pointerup="stop" @pointercancel="stop" @lostpointercapture="stop"
                            @dblclick="zoom === maxZoom ? fit() : change(1, $event)"
                        />
                    </section>
                </div>
                <p id="pdf-controls-help" class="text-word-2 text-14 mt-sm">
                    <template v-if="passage">
                        <strong v-if="'kind' in passage">{{ passage.coverage === 'full' ? 'Field location highlighted.' : 'Only part of this field could be highlighted.' }}</strong>
                        <strong v-else-if="passage.coverage === 'none'">No reliable boxes for this passage.</strong>
                        <strong v-else-if="passage.coverage === 'partial'">Only part of this passage could be highlighted.</strong>
                        <strong v-else>Selected passage highlighted.</strong>
                    </template>
                    Drag or scroll to pan. Focus the preview and use + or - to zoom, 0 to fit.
                </p>
            </div>
        </Teleport>
    </div>
</template>

<style scoped>
.pdf-dialog {
    --vv-dialog-height: 100dvh;
    --vv-dialog-element-content-padding: var(--spacing-sm);
}

.pdf-toolbar {
    padding: var(--spacing-4);
    gap: var(--spacing-4);
}

.pdf-controls {
    flex: 1 1 17rem;
    justify-content: space-between;
    max-width: 26rem;
}

.pdf-close,
.pdf-controls :deep(button) {
    min-width: 44px;
    min-height: 44px;
}

.pdf-pages {
    --vv-select-element-input-min-height: 44px;
    --input-spacing-left: var(--spacing-6);
    --input-spacing-right: var(--spacing-4);
    --input-spacing-top: var(--spacing-6);
    --input-spacing-bottom: var(--spacing-6);

    max-width: 8rem;
}

.pdf-frame {
    position: relative;
    width: 100%;
    min-height: min(14rem, 50dvh);
    max-height: 72dvh;
    background: var(--color-surface-2);
}

.pdf-frame--expanded {
    flex: 1;
    min-height: 8rem;
    max-height: none;
}

.pdf-viewport {
    position: absolute;
    inset: 0;
    overflow-anchor: none;
}

.pdf-viewport:has(canvas:focus-visible) {
    outline: var(--border-2) solid var(--color-brand-graphic);
    outline-offset: -2px;
}

canvas {
    height: auto;
    user-select: none;
    touch-action: manipulation;
    -webkit-touch-callout: none;
}

.pdf-zoomed {
    overscroll-behavior: contain;
}

.pdf-zoomed canvas {
    cursor: grab;
}

.pdf-zoomed canvas:active {
    cursor: grabbing;
}
</style>
