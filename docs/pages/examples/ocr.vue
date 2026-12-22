<script setup lang="ts">
import type { OcrRotation } from '~/index'
import { VvButton, VvIcon, VvSelect } from '@volverjs/ui-vue/components'
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import PjDocumentEditor from '@/components/PjDocumentEditor.vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjOcrTranslation from '@/components/PjOcrTranslation.vue'
import PjReviewedText from '@/components/PjReviewedText.vue'
import { useOcrReview } from '@/composables/useOcrReview'
import { useOcrTranslation } from '@/composables/useOcrTranslation'
import { usePagePreview } from '@/composables/usePagePreview'
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE, ocrAssets } from '~/index'
import { useCamera } from '~/vue'

const languages = [{ value: 'it', label: 'Italian' }, { value: 'en', label: 'English' }]
const layouts = [{ value: 'block', label: 'Text block' }, { value: 'line', label: 'Single line' }, { value: 'auto', label: 'Automatic' }]
const { image, language, layout, rotation, result, source, draft, error, status, busy, clipboard, exportUrl, cancel, recognize, approve, copy, rotate } = useOcrReview()
const input = ref<HTMLInputElement>()
const video = ref<HTMLVideoElement>()
const camera = useCamera()
const canCapture = !!navigator.mediaDevices?.getUserMedia
const usingCamera = computed(() => camera.isLoading.value || camera.isReady.value)
const editing = shallowRef<{ image: Blob, rotation: OcrRotation }>()
const candidate = shallowRef<File>()
const displayed = computed(() => candidate.value ?? image.value)
const preparing = computed(() => usingCamera.value || !!editing.value || !!candidate.value)
const locked = computed(() => busy.value || preparing.value)
const translation = useOcrTranslation(source, locked, image)
const boxes = ref(false)
const { preview, dimensions, imageStyle, onLoad: measure } = usePagePreview(displayed, rotation)
const onImage = (event: Event) => {
    const img = event.target as HTMLImageElement
    if (img.src !== preview.value) {
        return
    }
    const { naturalWidth: width, naturalHeight: height } = img
    const invalid = event.type === 'error' || !width || !height
    if (invalid || width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE || width * height > MAX_IMAGE_PIXELS) {
        if (candidate.value) {
            candidate.value = undefined
        }
        else {
            image.value = undefined
        }
        error.value = invalid ? 'Cannot open this image. Choose a valid PNG, JPEG or WebP.' : 'The image is too large. Resize it before reading.'
        return
    }
    // Committing the source invalidates both approved drafts. Wait for a successful decode.
    if (candidate.value) {
        image.value = candidate.value
        candidate.value = undefined
    }
    measure(event)
}
const size = computed(() => ((ocrAssets.core.bytes + ocrAssets[language.value].bytes) / 1e6).toFixed(1))
const resultLanguage = computed(() => languages.find(item => item.value === result.value?.language)?.label)
let revision = 0
const openCamera = async () => {
    if (!video.value || locked.value) {
        return
    }
    const current = ++revision
    error.value = ''
    await camera.start(video.value)
    if (current === revision && camera.error.value) {
        error.value = camera.error.value.name === 'NotAllowedError'
            ? 'Camera access was denied. You can still open an image.'
            : 'Could not start the camera. Open an image or try again.'
    }
}
const capture = async () => {
    const current = revision
    const shot = await camera.capture()
    if (current !== revision) {
        return
    }
    if (shot) {
        editing.value = { image: shot, rotation: 0 }
    }
    else if (camera.error.value) {
        error.value = 'Could not capture this frame. Try again.'
    }
}
const applyScan = (file: File) => {
    if (editing.value) {
        candidate.value = file
        editing.value = undefined
    }
}
const stopCapture = () => {
    revision++
    camera.stop()
    editing.value = undefined
}
watch(result, () => boxes.value = false)
const clear = () => {
    translation.close()
    stopCapture()
    image.value = undefined
    candidate.value = undefined
    error.value = ''
}
const selectFile = () => {
    const el = input.value
    const file = el?.files?.[0]
    if (!el || !file || locked.value) {
        return
    }
    revision++
    el.value = ''
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > MAX_IMAGE_BYTES) {
        error.value = 'Choose a non-empty PNG, JPEG or WebP up to 25 MiB.'
        return
    }
    candidate.value = file
}
const sample = () => {
    const current = ++revision
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 480
    const context = canvas.getContext('2d')!
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#162e37'
    context.font = '76px Arial, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const lines = language.value === 'it' ? ['Nuovo orario', 'Lunedì 9:30'] : ['Opening hours', 'Monday 9:30']
    lines.forEach((text, i) => context.fillText(text, 400, 190 + i * 100))
    canvas.toBlob((blob) => {
        if (current === revision && blob) {
            image.value = new File([blob], 'hours.png', { type: 'image/png' })
        }
    })
}
onMounted(() => window.addEventListener('pagehide', clear))
onScopeDispose(() => {
    revision++
    window.removeEventListener('pagehide', clear)
})
</script>

<template>
    <div class="ocr-demo w-full max-w-screen-lg mx-auto p-md">
        <PjHeader section="Examples" title="Read text from images" description="Review the text on your device, then translate it between Italian and English." />
        <div class="ocr-demo__workspace">
            <section class="min-w-0 flex flex-col gap-md" :class="{ 'ocr-demo__capture': preparing }" aria-labelledby="ocr-source">
                <div class="flex flex-wrap gap-sm items-center justify-between">
                    <h2 id="ocr-source" class="font-semibold text-18">
                        <template v-if="editing">
                            Adjust the page
                        </template>
                        <template v-else-if="usingCamera">
                            Camera preview
                        </template>
                        <template v-else>
                            Original image
                        </template>
                    </h2>
                    <VvButton v-if="image && !preparing" modifiers="action-quiet" label="Clear" icon="close" @click="clear" />
                </div>
                <input ref="input" class="none" type="file" name="image" aria-label="Local image" accept="image/png,image/jpeg,image/webp" @change="selectFile">
                <video v-show="usingCamera" ref="video" muted playsinline aria-label="Live camera preview" class="ocr-demo__video" />
                <p v-if="usingCamera" class="text-14 text-word-2">
                    Frame the whole page. The camera stops after one photo or two minutes. Audio is off.
                </p>
                <div v-if="usingCamera" class="flex flex-wrap gap-sm items-center">
                    <VvButton v-if="camera.isReady.value" label="Capture photo" icon="camera-on" @click="capture" />
                    <output v-else>Waiting for the camera…</output>
                    <VvButton modifiers="secondary" label="Cancel camera" @click="stopCapture" />
                </div>
                <PjDocumentEditor v-else-if="editing" v-bind="editing" @apply="applyScan" @cancel="stopCapture" />
                <div v-else-if="preview" class="ocr-demo__image" :style="imageStyle">
                    <img :key="preview" :src="preview" :alt="displayed?.name" @load="onImage" @error="onImage">
                    <svg v-if="!candidate && boxes && result?.rotation === rotation" aria-hidden="true" :viewBox="`0 0 ${result.width} ${result.height}`">
                        <rect
                            v-for="(word, i) in result.words" :key="i" :x="word.x" :y="word.y" :width="word.width" :height="word.height"
                            fill="none" vector-effect="non-scaling-stroke"
                        />
                    </svg>
                </div>
                <div v-else class="ocr-demo__empty flex flex-col items-center justify-center gap-sm text-center p-md">
                    <VvIcon name="image" class="text-36 text-word-2" aria-hidden="true" />
                    <p class="font-semibold">
                        Choose a clear, upright image
                    </p>
                    <p class="text-14 text-word-2">
                        PNG, JPEG or WebP up to 25 MiB
                    </p>
                </div>
                <div v-if="candidate" class="flex items-center gap-sm">
                    <output>Opening image…</output>
                    <VvButton label="Cancel" modifiers="secondary" @click="candidate = undefined" />
                </div>
                <div v-else-if="!preparing" class="flex flex-wrap items-center gap-sm">
                    <VvButton v-if="canCapture" label="Open camera" icon="camera-on" :disabled="busy" @click="openCamera" />
                    <VvButton :label="image ? 'Replace' : 'Open image'" icon="upload" modifiers="secondary" :disabled="busy" @click="input?.click()" />
                    <VvButton v-if="!image" label="Try a sample" modifiers="action" @click="sample" />
                    <template v-else>
                        <VvButton label="Adjust page" modifiers="action" :disabled="busy || !dimensions" @click="editing = { image, rotation }" />
                        <VvButton label="Rotate 90°" aria-label="Rotate 90 degrees clockwise" modifiers="action" :disabled="busy" @click="rotate" />
                    </template>
                    <VvButton v-if="result?.rotation === rotation && result.words.length" :label="boxes ? 'Hide word boxes' : 'Show word boxes'" modifiers="action" @click="boxes = !boxes" />
                </div>
            </section>
            <section v-show="!preparing" class="min-w-0 flex flex-col gap-md" aria-labelledby="ocr-reader">
                <h2 id="ocr-reader" class="font-semibold text-18">
                    Text recognition
                </h2>
                <div class="ocr-demo__controls">
                    <VvSelect v-model="language" class="mb-0" name="ocr-language" label="Language" :options="languages" :disabled="busy" />
                    <VvSelect v-model="layout" class="mb-0" name="ocr-layout" label="Page layout" :options="layouts" :disabled="busy" />
                </div>
                <p class="text-14 text-word-2 leading-relaxed">
                    Read text downloads Tesseract and the selected language on first use ({{ size }} MB). Your image stays in this tab.
                </p>
                <div class="flex flex-wrap gap-sm items-center">
                    <template v-if="busy">
                        <VvButton label="Cancel" modifiers="secondary" @click="cancel" />
                        <output>{{ status }}</output>
                    </template>
                    <VvButton v-else :label="result ? 'Read again' : 'Read text'" :disabled="!image || !dimensions" @click="recognize" />
                </div>
                <p v-if="error" role="alert" class="text-danger-readable">
                    {{ error }}
                </p>
                <template v-if="result">
                    <output v-if="result.rotation !== rotation">This draft is from the previous orientation. Read again to update it.</output>
                    <output v-else-if="!result.text">No text found. Try a closer crop or a different layout.</output>
                    <p v-else class="text-14 text-word-2" role="status">
                        {{ resultLanguage }} · {{ result.words.length }} {{ result.words.length === 1 ? 'word' : 'words' }} · OCR confidence {{ result.confidence }}/100
                    </p>
                </template>
            </section>
            <div v-if="translation.warm.value" class="ocr-demo__memory flex flex-wrap items-center justify-between gap-sm text-14 text-word-2" role="status">
                <span>OPUS is ready for another document. It closes after 60 seconds of inactivity.</span>
                <VvButton modifiers="action" label="Release OPUS" @click="translation.close" />
            </div>
            <template v-if="result && !preparing">
                <section class="min-w-0 flex flex-col gap-md" aria-labelledby="ocr-text">
                    <h2 id="ocr-text" class="font-semibold text-18">
                        Recognized text
                    </h2>
                    <PjReviewedText
                        v-model="draft" name="ocr-draft" label="Review and correct the text" approve-label="Approve text"
                        download="recognized.txt" :export-url :clipboard :disabled="busy" @approve="approve" @copy="copy"
                    />
                    <p v-if="source" class="text-14 text-word-2">
                        Editing the source or reading a new image clears the translation.
                    </p>
                </section>
                <PjOcrTranslation :session="translation" :source :reading="busy" />
            </template>
        </div>
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped lang="scss">
.ocr-demo {
    --vv-button-element-label-white-space: normal;

    container-type: inline-size;
    overflow-wrap: anywhere;

    &__workspace, &__controls {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--spacing-lg);
    }

    &__controls { gap: var(--spacing-sm); }
    &__memory, &__capture { grid-column: 1 / -1; }

    &__video {
        width: 100%;
        max-height: 65vh;
        background: var(--color-black);
        object-fit: contain;
        border-radius: var(--rounded-lg);
    }

    &__empty, &__image {
        border: var(--border) solid var(--color-surface-3);
        border-radius: var(--rounded-lg);
        background: var(--color-surface-2);
    }

    &__empty {
        min-height: 15rem;
        border-style: dashed;
    }

    &__image {
        position: relative;
        overflow: hidden;
        align-self: center;
        width: 100%;
        border: 0;
        outline: var(--border) solid var(--color-surface-3);
        background: var(--color-white);

        img {
            position: absolute;
            top: 50%;
            left: 50%;
            width: var(--image-width, 100%);
            max-width: none;
            transform: translate(-50%, -50%) rotate(var(--image-rotation, 0deg));
        }

        svg {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            stroke: var(--color-brand-graphic);
            pointer-events: none;
        }
    }

    @container (width >= 24rem) {
        &__controls { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }

    @container (width >= 48rem) {
        &__workspace { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
}
</style>
