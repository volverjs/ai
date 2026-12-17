<script setup lang="ts">
import { VvButton, VvIcon, VvProgress } from '@volverjs/ui-vue/components'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { models } from '~/models'
import { useRemoveBackground } from '~/vue'
import PjImageCaption from './PjImageCaption.vue'

const samples = [
    { id: '1492633423870-43d1cd2775eb', name: 'Portrait', alt: 'A smiling person wearing a flower crown' },
    { id: '1600352774373-7b992e5189de', name: 'Dog', alt: 'A brown dog sitting by a lake' },
    { id: '1494697536454-6f39e2cc972d', name: 'Car', alt: 'A red sports car on the road' },
    { id: '1558981001-792f6c0d5068', name: 'Motorcycle', alt: 'A motorcycle on a wooden pier' },
].map(sample => ({ ...sample, url: `https://images.unsplash.com/photo-${sample.id}?q=80&w=1024` }))

const model = 'BritishWerewolf/U-2-Netp'
const modelSize = (models[model].weightsBytes / 1e6).toFixed(1)
const { predict, isReady, progress } = useRemoveBackground({ model })
const input = ref<HTMLInputElement>()
const photo = ref<{ name: string, url: string, alt: string }>()
const source = computed(() => photo.value?.url)
const { resultUrl, isLoading, error, execute } = predict(source, { type: 'image/png' })
const showOriginal = ref(false)
const background = ref('transparent')
const dimensions = ref('')
const fileError = ref('')
const dragging = ref(false)
const preview = computed(() => showOriginal.value || !resultUrl.value ? source.value : resultUrl.value)
const downloadName = computed(() => `${photo.value?.name.replace(/\.[^.]+$/, '') || 'image'}-cutout.png`)
const percent = computed(() => {
    const value = progress.value['onnx/model.onnx']
    return Number.isFinite(value) ? Math.round(value) : undefined
})

const releaseFile = (url?: string) => {
    if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url)
    }
}
watch(source, (_, previous) => {
    releaseFile(previous)
    showOriginal.value = false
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
    showOriginal.value = false
    if (sample.url === source.value && error.value) {
        void execute()
    }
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
                    :aria-busy="isLoading"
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
                                JPEG, PNG or WebP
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
                                    Cutout
                                </button>
                            </fieldset>
                            <span v-else class="truncate text-14 font-semibold">{{ photo.name }}</span>
                            <VvButton icon="close" label="Clear" modifiers="action-quiet" @click="photo = undefined" />
                        </div>
                        <div class="cutout__image" :data-bg="resultUrl && !showOriginal ? background : undefined">
                            <img :src="preview" :alt="photo.alt" @load="onLoad">
                        </div>
                        <div v-if="isLoading" class="cutout__loading flex flex-col gap-xs" aria-live="polite">
                            <div class="flex justify-between gap-sm text-14">
                                <span>{{ isReady ? 'Removing background…' : 'Loading the model…' }}</span>
                                <span v-if="percent !== undefined">{{ percent }}%</span>
                            </div>
                            <VvProgress :value="percent" :max="100" label="Background removal" />
                        </div>
                        <div v-else-if="error" class="cutout__toolbar flex flex-wrap items-center justify-between gap-sm">
                            <p role="alert" class="text-14 text-danger-readable">
                                Could not process this image. {{ error.message }}
                            </p>
                            <VvButton icon="reload" modifiers="secondary" label="Retry" @click="execute()" />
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
                <p v-if="fileError" role="alert" class="mt-sm text-danger-readable">
                    {{ fileError }}
                </p>
                <div v-if="photo" class="cutout__actions flex items-center justify-between flex-wrap gap-sm mt-md">
                    <VvButton label="Replace" modifiers="secondary" icon="upload" @click="input?.click()" />
                    <VvButton v-if="resultUrl" :href="resultUrl" :download="downloadName" label="Download PNG" icon="download" />
                </div>
            </div>
            <div class="cutout__samples">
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
                <p class="text-14 text-word-2 leading-relaxed mt-md">
                    Choosing an image loads <a class="text-brand-readable underline" :href="`https://huggingface.co/${model}`" target="_blank" rel="noopener noreferrer">U²-Netp</a> ({{ modelSize }} MB) on first use. For best results, pick one distinct subject.
                </p>
            </div>
        </div>
        <PjImageCaption v-if="photo" :key="photo.url" :url="photo.url" :disabled="isLoading" />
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
