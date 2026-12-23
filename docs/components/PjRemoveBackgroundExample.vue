<script setup lang="ts">
import { VvButton, VvCheckbox, VvIcon, VvProgress } from '@volverjs/ui-vue/components'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useCutoutComparison } from '@/composables/useCutoutComparison'
import { MAX_IMAGE_BYTES } from '~/types'
import PjImageCaption from './PjImageCaption.vue'

const samples = [
    { id: '1492633423870-43d1cd2775eb', name: 'Portrait', alt: 'A smiling person wearing a flower crown' },
    { id: '1600352774373-7b992e5189de', name: 'Dog', alt: 'A brown dog sitting by a lake' },
    { id: '1494697536454-6f39e2cc972d', name: 'Car', alt: 'A red sports car on the road' },
    { id: '1558981001-792f6c0d5068', name: 'Motorcycle', alt: 'A motorcycle on a wooden pier' },
].map(sample => ({ ...sample, url: `https://images.unsplash.com/photo-${sample.id}?q=80&w=1024` }))

const input = ref<HTMLInputElement>()
const caption = ref<InstanceType<typeof PjImageCaption>>()
const photo = ref<{ name: string, url: string, alt: string }>()
const source = computed(() => photo.value?.url)
const { choices, choose, stop, loading, percent, error, preview, resultUrl, results, selected, showOriginal, refineEdges } = useCutoutComparison(source)
const background = ref('transparent')
const dimensions = ref('')
const fileError = ref('')
const dragging = ref(false)
const downloadName = computed(() => `${photo.value?.name.replace(/\.[^.]+$/, '') || 'image'}-${selected.value?.name}${refineEdges.value ? '-refined' : ''}.png`)

const releaseFile = (url?: string) => {
    if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url)
    }
}
watch(source, (_, previous) => {
    releaseFile(previous)
    dimensions.value = ''
    fileError.value = ''
}, { flush: 'sync' })
onScopeDispose(() => releaseFile(source.value))

const selectFile = (file?: File) => {
    dragging.value = false
    if (!file) {
        return
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        fileError.value = 'Choose a JPEG, PNG or WebP image.'
        return
    }
    if (!file.size || file.size > MAX_IMAGE_BYTES) {
        fileError.value = 'Choose a non-empty image of at most 25 MiB.'
        return
    }
    photo.value = { name: file.name, alt: file.name, url: URL.createObjectURL(file) }
}
const onChange = (event: Event) => {
    const el = event.target as HTMLInputElement
    selectFile(el.files?.[0])
    el.value = ''
}
const onLoad = (event: Event) => {
    const image = event.target as HTMLImageElement
    dimensions.value = `${image.naturalWidth} × ${image.naturalHeight} px`
}
const selectSample = (sample: typeof samples[number]) => {
    fileError.value = ''
    photo.value = sample
}
</script>

<template>
    <div class="cutout">
        <label for="cutout-photo" class="cutout__label">Photo for background removal</label>
        <input id="cutout-photo" ref="input" class="none" type="file" name="photo" accept="image/jpeg,image/png,image/webp" @change="onChange">
        <div class="cutout__workspace">
            <div class="min-w-0">
                <div
                    class="cutout__stage"
                    :class="{ 'cutout__stage--empty': !photo, 'cutout__stage--dragging': dragging }"
                    :aria-busy="!!loading"
                    @dragover.prevent="dragging = true"
                    @dragleave.self="dragging = false"
                    @drop.prevent="selectFile($event.dataTransfer?.files[0])"
                >
                    <div v-if="!photo" class="cutout__empty flex flex-col items-center gap-md text-center">
                        <VvIcon name="image" class="cutout__glyph" aria-hidden="true" />
                        <div>
                            <h2 class="text-18 font-semibold">
                                Drop a photo here
                            </h2>
                            <p class="text-14 text-word-2 mt-xs">
                                JPEG, PNG or WebP up to 25 MiB
                            </p>
                        </div>
                        <VvButton label="Choose image" icon="upload" @click="input?.click()" />
                    </div>
                    <template v-else>
                        <div class="cutout__toolbar flex flex-wrap items-center justify-between gap-sm">
                            <fieldset v-if="resultUrl" class="cutout__switch">
                                <legend class="cutout__label">
                                    Image view
                                </legend>
                                <button type="button" :aria-pressed="showOriginal" @click="showOriginal = true">
                                    Original
                                </button>
                                <button type="button" :aria-pressed="!showOriginal" @click="showOriginal = false">
                                    {{ selected?.name }}
                                </button>
                            </fieldset>
                            <span v-else class="truncate text-14 font-semibold">{{ photo.name }}</span>
                            <VvButton icon="close" label="Clear" modifiers="action-quiet" @click="photo = undefined" />
                        </div>
                        <div class="cutout__image" :data-bg="resultUrl && !showOriginal ? background : undefined">
                            <img :src="preview" :alt="photo.alt" @load="onLoad">
                        </div>
                        <div v-if="loading" class="cutout__loading flex flex-col gap-xs" aria-live="polite">
                            <div class="flex flex-wrap items-center justify-between gap-sm text-14">
                                <span v-if="percent !== undefined && percent < 100">Loading {{ loading.name }}: {{ percent }}%</span>
                                <span v-else>Processing with {{ loading.name }}…</span>
                                <VvButton modifiers="action-quiet" label="Cancel" @click="stop" />
                            </div>
                            <VvProgress :value="percent === 100 ? undefined : percent" :max="100" label="Background removal" />
                        </div>
                        <div v-else-if="resultUrl" class="cutout__toolbar flex flex-wrap items-center justify-between gap-sm">
                            <fieldset class="flex items-center gap-sm">
                                <legend class="cutout__label">
                                    Preview background
                                </legend>
                                <span class="text-14 text-word-2" aria-hidden="true">Preview</span>
                                <button
                                    v-for="color in ['transparent', 'white', 'black']" :key="color"
                                    type="button" class="cutout__swatch" :data-bg="color"
                                    :title="`Preview on ${color}`" :aria-label="`Preview on ${color}`"
                                    :aria-pressed="!showOriginal && background === color"
                                    @click="background = color; showOriginal = false"
                                />
                            </fieldset>
                            <span class="text-12 text-word-2">{{ dimensions }}</span>
                        </div>
                    </template>
                </div>
                <p v-if="fileError || error" role="alert" class="mt-sm text-danger-readable">
                    {{ fileError || error }}
                </p>
                <div v-if="photo" class="cutout__actions flex items-center justify-between flex-wrap gap-sm mt-md">
                    <VvButton label="Replace" modifiers="secondary" icon="upload" @click="input?.click()" />
                    <VvButton v-if="resultUrl && !showOriginal" :href="resultUrl" :download="downloadName" label="Download PNG" icon="download" />
                </div>
            </div>
            <div class="cutout__samples min-w-0">
                <section v-if="photo" class="flex flex-col gap-md mb-lg" aria-labelledby="cutout-models">
                    <div>
                        <h2 id="cutout-models" class="font-semibold">
                            {{ resultUrl ? 'Compare cutouts' : 'Choose a model' }}
                        </h2>
                        <p class="text-14 text-word-2 mt-xs">
                            Each model downloads only when you run it. Your photo stays on this device.
                        </p>
                    </div>
                    <VvCheckbox
                        v-model="refineEdges" class="cutout__refinement" name="refine-edges" label="Refine edges"
                        hint-label="For hard edges on products and vehicles. Leave off for hair or fur."
                        :value="true" :unchecked-value="false" :disabled="!!loading" switch
                    />
                    <div v-for="choice in choices" :key="choice.id" class="flex flex-col gap-xs">
                        <p class="text-14">
                            {{ choice.subject }} · <a class="text-brand-readable underline" :href="`https://huggingface.co/${choice.id}`" :aria-label="`${choice.name} model details, ${choice.size} MB`" target="_blank" rel="noopener noreferrer">{{ choice.size }} MB</a>
                        </p>
                        <VvButton
                            :label="`${results[choice.id] ? 'Show' : 'Run'} ${choice.name}`"
                            :modifiers="selected?.id === choice.id && !showOriginal ? 'primary' : 'secondary'"
                            :disabled="!!loading || !!caption?.loading" @click="fileError = ''; choose(choice)"
                        />
                    </div>
                </section>
                <div class="flex items-center justify-between gap-sm mb-sm">
                    <h2 class="font-semibold">
                        Try a sample
                    </h2>
                    <a class="text-12 text-brand-readable underline" href="https://unsplash.com" target="_blank" rel="noopener noreferrer">Unsplash</a>
                </div>
                <div class="cutout__gallery">
                    <button
                        v-for="sample in samples" :key="sample.id" class="cutout__sample" type="button"
                        :aria-pressed="source === sample.url" @click="selectSample(sample)"
                    >
                        <img :src="sample.url" :alt="sample.alt" referrerpolicy="no-referrer">
                        <span>{{ sample.name }}</span>
                    </button>
                </div>
                <p v-if="!photo" class="text-14 text-word-2 leading-relaxed mt-md">
                    Pick a photo, then run U²-Netp for objects or MODNet for portraits. You can compare both cutouts on light and dark backgrounds.
                </p>
            </div>
        </div>
        <PjImageCaption v-if="photo" :key="photo.url" ref="caption" :url="photo.url" :disabled="!!loading" />
    </div>
</template>

<style scoped lang="scss">
.cutout {
    container-type: inline-size;

    &__label {
        position: absolute;
        width: var(--spacing-px);
        height: var(--spacing-px);
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
    }

    &__workspace {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--spacing-lg);
    }

    &__stage {
        position: relative;
        overflow: hidden;
        border: var(--border) solid var(--color-surface-3);
        border-radius: var(--rounded-lg);
        background: var(--color-surface);
    }

    &__stage--empty {
        display: grid;
        place-items: center;
        min-height: clamp(16rem, 46cqi, 25rem);
        border: var(--border-2) dashed var(--color-surface-4);
        background: var(--color-surface-2);
    }

    &__stage--dragging {
        border-color: var(--color-brand-graphic);
        background: var(--color-surface-brand);

        > * { pointer-events: none; }
    }

    &__glyph {
        color: var(--color-brand-graphic);
        font-size: var(--text-48);
    }

    &__toolbar, &__loading {
        padding: var(--spacing-sm) var(--spacing-md);
    }

    &__switch {
        display: flex;
        flex-wrap: wrap;
        min-width: 0;
        gap: var(--spacing-2);
        padding: var(--spacing-4);
        background: var(--color-surface-2);
        border-radius: var(--rounded-md);

        button {
            padding: var(--spacing-6) var(--spacing-sm);
            font-size: var(--text-14);
            border-radius: var(--rounded);
            cursor: pointer;
            color: var(--color-word-2);
        }

        button[aria-pressed='true'] {
            background: var(--color-surface);
            color: var(--color-word);
            box-shadow: var(--shadow-sm);
            font-weight: var(--font-semibold);
        }
    }

    &__image {
        display: grid;
        place-items: center;
        background: var(--color-surface-2);
        height: clamp(15rem, 43cqi, 26rem);

        img {
            width: 100%;
            height: 100%;
            min-height: 0;
            object-fit: contain;
        }
    }

    [data-bg='transparent'] {
        background: repeating-conic-gradient(var(--color-surface-3) 0 25%, var(--color-surface-1) 0 50%) 0 0 / 24px 24px;
    }

    [data-bg='white'] { background: var(--color-white); }
    [data-bg='black'] { background: var(--color-black); }

    &__swatch {
        width: var(--spacing-24);
        height: var(--spacing-24);
        border: var(--border) solid var(--color-surface-4);
        border-radius: var(--rounded-full);
        cursor: pointer;
    }

    &__refinement {
        --vv-checkbox-element-hint-white-space: normal;
    }

    &__gallery {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: var(--spacing-sm);
    }

    &__sample {
        cursor: pointer;
        text-align: center;
        font-size: var(--text-12);
        color: var(--color-word-2);
        overflow-wrap: anywhere;

        img {
            display: block;
            width: 100%;
            aspect-ratio: 1.2;
            object-fit: cover;
            border-radius: var(--rounded-md);
            margin-bottom: var(--spacing-xs);
            transition: var(--transition-opacity);
        }

        &:hover img { opacity: var(--opacity-80); }
    }

    &__swatch[aria-pressed='true'], &__sample[aria-pressed='true'] img, button:focus-visible {
        outline: var(--border-2) solid var(--color-brand-graphic);
        outline-offset: var(--spacing-2);
    }

    @container (width < 21rem) {
        &__actions { flex-direction: column-reverse; align-items: stretch; }
        &__gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    @container (width >= 44rem) {
        &__workspace { grid-template-columns: minmax(0, 1fr) 30%; }
        &__gallery { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
}
</style>
