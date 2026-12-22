<script setup lang="ts">
import type { DocumentCorners, OcrRotation } from '~/index'
import { VvButton, VvCheckbox } from '@volverjs/ui-vue/components'
import { computed, onScopeDispose, ref, shallowRef, toRef, watch } from 'vue'
import { useCornerDrag } from '@/composables/useCornerDrag'
import { usePagePreview } from '@/composables/usePagePreview'
import { fullPage, validateCorners } from '~/documentGeometry'
import { prepareDocument } from '~/index'

const props = defineProps<{ image: Blob, rotation: OcrRotation }>()
const emit = defineEmits<{ apply: [file: File], cancel: [] }>()
const angle = ref(props.rotation)
const prepared = shallowRef<Blob>()
const { preview, dimensions, imageStyle, onLoad } = usePagePreview(toRef(props, 'image'), angle)
const { preview: corrected } = usePagePreview(prepared, ref(0))
const stage = ref<HTMLElement>()
const corners = shallowRef<DocumentCorners>(fullPage)
const enhance = ref(false)
const error = ref('')
const pending = shallowRef<AbortController>()
const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left']
const outline = computed(() => corners.value.map(p => `${p.x * 100},${p.y * 100}`).join(' '))
const invalid = computed(() => {
    try {
        validateCorners(corners.value)
        return ''
    }
    catch {
        return 'Keep the corners apart and in clockwise order.'
    }
})
const { startDrag, drag, endDrag, stopDrag, move, loupe } = useCornerDrag(stage, corners, angle)
watch(corners, () => error.value = '')
const resetCorners = () => {
    stopDrag()
    corners.value = fullPage
    error.value = ''
}
const nudge = (index: number, event: KeyboardEvent) => {
    const step = event.shiftKey ? 0.05 : 0.005
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft')
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp')
    if (!pending.value && (dx || dy)) {
        event.preventDefault()
        const point = corners.value[index]
        move(index, point.x + dx * step, point.y + dy * step)
    }
}
const rotate = () => {
    resetCorners()
    angle.value = ((angle.value + 90) % 360) as OcrRotation
}
const process = async () => {
    if (pending.value || invalid.value || !dimensions.value) {
        return
    }
    stopDrag()
    const controller = new AbortController()
    pending.value = controller
    error.value = ''
    try {
        const output = await prepareDocument(props.image, {
            corners: corners.value,
            rotation: angle.value,
            enhance: enhance.value,
            signal: controller.signal,
        })
        if (!controller.signal.aborted) {
            prepared.value = output
        }
    }
    catch (cause) {
        if (!controller.signal.aborted) {
            error.value = cause instanceof Error ? cause.message : 'Could not prepare the document.'
        }
    }
    finally {
        pending.value = undefined
    }
}
const apply = () => {
    if (prepared.value) {
        emit('apply', new File([prepared.value], 'scan.png', { type: 'image/png' }))
    }
}
onScopeDispose(() => pending.value?.abort())
</script>

<template>
    <div class="scan flex flex-col gap-md">
        <template v-if="!corrected">
            <p id="corner-guide" class="text-14 text-word-2">
                Drag a corner to see a magnified view. Use the arrow keys to fine-tune its position, or Shift and an arrow for larger steps.
            </p>
            <div class="scan__frame" @contextmenu.prevent>
                <div ref="stage" class="scan__stage" :style="imageStyle">
                    <img :src="preview" alt="Page to straighten" draggable="false" @load="onLoad" @error="error = 'Cannot open this image.'">
                    <template v-if="dimensions">
                        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                            <path :d="`M0 0H100V100H0Z M${outline} Z`" fill-rule="evenodd" />
                            <polygon :points="outline" fill="none" vector-effect="non-scaling-stroke" />
                        </svg>
                        <button
                            v-for="(corner, i) of corners" :key="i" type="button" class="scan__corner"
                            :style="{ left: `${corner.x * 100}%`, top: `${corner.y * 100}%` }" :disabled="!!pending"
                            :aria-label="`${names[i]} corner, ${Math.round(corner.x * 100)}% across, ${Math.round(corner.y * 100)}% down`" aria-describedby="corner-guide"
                            @pointerdown="startDrag(i, $event)" @pointermove="drag"
                            @pointerup="endDrag" @pointercancel="endDrag" @lostpointercapture="endDrag"
                            @keydown="nudge(i, $event)"
                        >
                            <span>{{ i + 1 }}</span>
                        </button>
                    </template>
                </div>
            </div>
            <Teleport to="body">
                <div v-if="loupe" aria-hidden="true" class="scan__loupe" :style="loupe.position">
                    <img :src="preview" :style="loupe.image" alt="" draggable="false">
                    <svg viewBox="0 0 112 112">
                        <path d="M55 36h2v16h-2z M55 60h2v16h-2z M36 55h16v2H36z M60 55h16v2H60z" />
                    </svg>
                </div>
            </Teleport>
            <div class="flex flex-wrap gap-sm">
                <VvButton modifiers="action" label="Full page" :disabled="!!pending" @click="resetCorners" />
                <VvButton modifiers="action" label="Rotate 90°" :disabled="!!pending" @click="rotate" />
            </div>
            <VvCheckbox v-model="enhance" :value="true" :unchecked-value="false" name="scan-contrast" label="Enhance text contrast in grayscale" :disabled="!!pending" />
        </template>
        <template v-else>
            <img class="scan__preview" :src="corrected" alt="Straightened document preview">
            <p class="text-14 text-word-2">
                Check the page edges before replacing the image. Existing drafts will be cleared.
            </p>
        </template>
        <p v-if="invalid || error" role="alert" class="text-danger-readable">
            {{ invalid || error }}
        </p>
        <div class="flex flex-wrap items-center gap-sm">
            <template v-if="corrected">
                <VvButton label="Use image" icon="check" @click="apply" />
                <VvButton label="Adjust again" modifiers="secondary" @click="prepared = undefined" />
            </template>
            <VvButton v-else label="Preview scan" :loading="!!pending" :disabled="!dimensions || !!pending || !!invalid" @click="process" />
            <VvButton label="Cancel" modifiers="action-quiet" @click="emit('cancel')" />
        </div>
    </div>
</template>

<style scoped lang="scss">
.scan {
    &__frame {
        padding: var(--spacing-24);
        user-select: none;
        -webkit-touch-callout: none;
    }

    &__stage {
        position: relative;
        width: 100%;
        margin: auto;
        background: var(--color-white);

        img {
            position: absolute;
            top: 50%;
            left: 50%;
            width: var(--image-width, 100%);
            max-width: none;
            pointer-events: none;
            transform: translate(-50%, -50%) rotate(var(--image-rotation, 0deg));
        }

        svg {
            position: absolute;
            inset: 0;
            height: 100%;
            width: 100%;
            pointer-events: none;
        }

        path { fill: var(--color-black); opacity: 0.5; }
        polygon { stroke: var(--color-brand-graphic); stroke-width: var(--border-2); }
    }

    &__corner {
        position: absolute;
        transform: translate(-50%, -50%);
        display: grid;
        place-items: center;
        width: max(44px, var(--spacing-44));
        height: max(44px, var(--spacing-44));
        padding: 0;
        border: 0;
        background: transparent;
        appearance: none;
        text-align: center;
        line-height: 1;
        font-weight: var(--font-semibold);
        cursor: grab;
        touch-action: none;

        span {
            display: grid;
            place-items: center;
            box-sizing: border-box;
            width: var(--spacing-36);
            height: var(--spacing-36);
            border-radius: var(--rounded-full);
            border: var(--border-2) solid var(--color-white);
            background: var(--color-brand);
            color: var(--color-brand-contrast);
            pointer-events: none;
        }

        &:active { cursor: grabbing; }

        &:focus-visible {
            border-radius: var(--rounded-full);
            outline: var(--border-2) solid var(--color-brand-graphic);
            outline-offset: var(--spacing-2);
        }
    }

    &__loupe {
        position: fixed;
        z-index: var(--z-tooltip);
        overflow: hidden;
        pointer-events: none;
        user-select: none;
        box-sizing: border-box;
        border-radius: var(--rounded-full);
        border: var(--border-2) solid var(--color-white);
        outline: var(--border) solid var(--color-black);
        box-shadow: var(--shadow-lg);
        background: var(--color-surface-3);

        img {
            position: absolute;
            top: 50%;
            left: 50%;
            max-width: none;
            max-height: none;
        }

        svg {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            fill: var(--color-white);
            stroke: var(--color-black);
        }
    }

    &__preview { width: 100%; max-height: 65vh; object-fit: contain; }
}
</style>
