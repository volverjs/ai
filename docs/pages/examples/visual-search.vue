<script setup lang="ts">
import type { Photo } from '@/components/visualPhotos'
import type { ImageEmbeddingOptions, ImageFit, SearchResult, WorkerProgressEvent } from '~/index'
import { VvAccordion, VvAlert, VvButton, VvInputText, VvProgress, VvRadio } from '@volverjs/ui-vue/components'
import { computed, nextTick, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import { preparePhotos, preview, PreviewError, revokePhotos } from '@/components/visualPhotos'
import { ImageEmbedding, ImageSearch } from '~/index'

type Ranking = { hits: SearchResult<Photo>[], label: string, url?: string }
type Job = 'select' | 'build' | 'search'
const catalog = shallowRef<Photo[]>([])
const fit = ref<ImageFit>('cover')
const defaultPadding = '#ffffff'
const presets = [
    { label: 'White', color: defaultPadding },
    { label: 'Neutral gray', color: '#808080' },
    { label: 'Black', color: '#000000' },
]
const background = ref(defaultPadding)
const hexDraft = ref<string>()
const previewProps = (mode: ImageFit) => ({
    class: mode === 'contain' ? 'object-contain' : 'object-cover',
    style: { backgroundColor: mode === 'contain' ? background.value : undefined },
})
const frames = [
    { value: 'cover', title: 'Cover', detail: 'Center crop' },
    { value: 'contain', title: 'Contain', detail: 'Full image' },
] as const
const ranking = shallowRef<Ranking>()
const visible = computed(() => ranking.value?.hits ?? catalog.value.map(item => ({ item, score: undefined })))
const input = ref<HTMLInputElement>()
const reference = ref<HTMLInputElement>()
const openButton = ref<InstanceType<typeof VvButton>>()
const buildButton = ref<InstanceType<typeof VvButton>>()
const description = ref<InstanceType<typeof VvInputText>>()
const summary = ref<HTMLElement>()
const warning = ref<HTMLElement>()
const query = ref('')
const status = ref('')
const error = ref('')
const ready = ref(false)
const sample = ref(true)
const job = ref<Job>()
const busy = computed(() => !!job.value)
const picker = ref<HTMLInputElement>()
const activity = ref<HTMLElement>()
const fraction = ref<number>()
const seconds = ref(0)

// The playground runs one job at a time. Never keep two WASM workers resident.
const createGallery = (options: ImageEmbeddingOptions) => {
    let encoder: ImageEmbedding | undefined = new ImageEmbedding(options)
    let mode: 'image' | 'text' = 'image'
    const unload = () => {
        encoder?.terminate()
        encoder = undefined
    }
    const model = (next: typeof mode) => {
        if (next !== mode) {
            unload()
            mode = next
        }
        encoder ??= new ImageEmbedding(options)
        return encoder
    }
    // One projection per catalog Blob, scoped to this framing and build (at most 48 KiB).
    const vectors = new WeakMap<Blob, Float32Array>()
    const index: ImageSearch<Photo> = new ImageSearch<Photo>({
        indexIdentity: encoder.indexIdentity,
        async embedImage(blob, request) {
            const cached = vectors.get(blob)
            if (cached) {
                return { output: cached }
            }
            const result = await model('image').embedImage(blob, request)
            if (!index.size) {
                vectors.set(blob, result.output)
            }
            return result
        },
        embedText: (text, request) => model('text').embedText(text, request),
    })
    return { engine: index, unload }
}
let gallery: ReturnType<typeof createGallery> | undefined
let active: AbortController | undefined
let uploadedUrl: string | undefined

const setPadding = (value: string) => {
    if (busy.value || fit.value !== 'contain') {
        return
    }
    const match = /^#?([\da-f]{6})$/iu.exec(value)
    if (!match) {
        hexDraft.value = value ?? ''
        return
    }
    hexDraft.value = undefined
    background.value = `#${match[1].toLowerCase()}`
}
const reveal = (el?: HTMLElement, block: ScrollLogicalPosition = 'nearest') => {
    el?.focus({ preventScroll: true })
    el?.scrollIntoView({ block, inline: 'nearest' })
}
const resetRanking = () => {
    if (uploadedUrl) {
        URL.revokeObjectURL(uploadedUrl)
        uploadedUrl = undefined
    }
    ranking.value = undefined
}
watch(query, () => {
    if (ranking.value && !ranking.value.url) {
        resetRanking()
        status.value = ''
    }
}, { flush: 'sync' })
const keepPadding = () => {
    hexDraft.value = undefined
    picker.value?.focus({ preventScroll: true })
}
const release = () => {
    hexDraft.value = undefined
    gallery?.engine.clear()
    gallery?.unload()
    gallery = undefined
    ready.value = false
    status.value = error.value = ''
    resetRanking()
}
watch([fit, background], () => {
    if (busy.value) {
        active?.abort()
        active = undefined
        job.value = undefined
    }
    release()
    status.value = 'Framing changed. Build the index to search this collection.'
}, { flush: 'sync' })
const clear = () => {
    release()
    revokePhotos(catalog.value)
    catalog.value = []
    query.value = ''
}
onScopeDispose(() => {
    active?.abort()
    clear()
})

const cancel = async () => {
    active?.abort()
    active = undefined
    const selecting = job.value === 'select'
    job.value = undefined
    if (!selecting) {
        release()
    }
    status.value = selecting ? 'Selection canceled.' : 'Index cleared.'
    await nextTick()
    reveal(selecting ? openButton.value?.$el : buildButton.value?.$el)
}
watch(job, (action, _, onCleanup) => {
    if (action !== 'build' && action !== 'search') {
        return
    }
    const start = performance.now()
    if (action === 'build') {
        activity.value?.scrollIntoView({ block: 'center' })
    }
    const timer = setInterval(() => {
        if (!seconds.value && action === 'search') {
            activity.value?.scrollIntoView({ block: 'nearest' })
        }
        seconds.value = Math.floor((performance.now() - start) / 1000)
    }, 1000)
    onCleanup(() => clearInterval(timer))
}, { flush: 'post' })

const errorMessage = (cause: unknown) => {
    if (cause instanceof PreviewError) {
        return cause.message
    }
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'ERR_AI_TOKEN_LIMIT') {
        return 'Use a shorter description. CLIP accepts up to 77 tokens.'
    }
    return 'Could not finish. Check the images, model downloads and available memory, then try again.'
}

const run = async (action: Job, label: string, task: (signal: AbortSignal) => Promise<void>, initial = false) => {
    if (busy.value) {
        return
    }
    active = new AbortController()
    const { signal } = active
    error.value = ''
    seconds.value = 0
    fraction.value = undefined
    status.value = label
    job.value = action
    try {
        await task(signal)
    }
    catch (cause) {
        if (signal.aborted) {
            return
        }
        status.value = ''
        if (action === 'build') {
            release()
        }
        else if (action === 'search') {
            gallery?.unload()
        }
        error.value = errorMessage(cause)
    }
    if (signal.aborted) {
        return
    }
    job.value = undefined
    active = undefined
    await nextTick()
    if (error.value) {
        reveal(warning.value)
    }
    else if (action === 'search') {
        reveal(summary.value, 'start')
    }
    else if (action === 'build') {
        reveal(description.value?.$input, 'center')
    }
    else if (!initial) {
        reveal(buildButton.value?.$el)
    }
}

const select = (files?: File[], initial = false) => run('select', 'Preparing images', async (signal) => {
    if (files && (files.length > 24 || files.reduce((total, file) => total + file.size, 0) > 100 * 1024 * 1024)) {
        throw new PreviewError('Choose up to 24 images, at most 100 MiB in total.')
    }
    const photos = await preparePhotos(files, signal)
    if (signal.aborted) {
        revokePhotos(photos)
        return
    }
    clear()
    sample.value = !files
    query.value = files ? '' : 'a blue triangle on a white background'
    catalog.value = photos
    status.value = `${photos.length} images ready to index.`
}, initial)
onMounted(() => select(undefined, true))

const progress = (signal: AbortSignal, model: 'image' | 'text') => ({ file, progress }: WorkerProgressEvent) => {
    if (signal.aborted || !file.endsWith('.onnx') || !Number.isFinite(progress) || progress < 0) {
        return
    }
    fraction.value = progress < 100 ? progress / 100 : undefined
    status.value = progress < 100 ? `Loading ${model} model file: ${Math.floor(progress)}%` : `Starting the ${model} model`
}
const build = () => run('build', 'Preparing the image model and first image', async (signal) => {
    gallery = createGallery(fit.value === 'contain' ? { fit: 'contain', background: background.value } : { fit: 'cover' })
    const size = await gallery.engine.index(catalog.value, {
        id: 'id',
        image: 'image',
        signal,
        onProgress: progress(signal, 'image'),
        onIndexProgress: ({ processed, total }) => {
            fraction.value = processed / total
            status.value = `Indexed ${processed} of ${total} images`
        },
    })
    signal.throwIfAborted()
    gallery.unload()
    ready.value = true
    status.value = `${size} images indexed. Search by description or image.`
})
const find = (source: string | File | Photo) => {
    if (!ready.value || !source || (typeof source === 'string' && !source.trim())) {
        return
    }
    return run('search', 'Searching images', async (signal) => {
        const photo = typeof source !== 'string' && 'image' in source ? source : undefined
        const thumb = source instanceof File ? await preview(source, signal) : undefined
        signal.throwIfAborted()
        const data = typeof source === 'string' || source instanceof File ? source : source.image
        const hits = await gallery!.engine.search(data, {
            topK: catalog.value.length,
            signal,
            onProgress: progress(signal, typeof data === 'string' ? 'text' : 'image'),
        })
        signal.throwIfAborted()
        resetRanking()
        status.value = ''
        if (typeof source === 'string') {
            ranking.value = { hits, label: `Results for “${source}”` }
        }
        else {
            query.value = ''
            // Catalog thumbnails belong to the collection, not the current ranking.
            uploadedUrl = thumb ? URL.createObjectURL(thumb) : undefined
            const name = source instanceof File ? source.name : source.label
            ranking.value = { hits: hits.filter(hit => hit.id !== photo?.id), label: `Similar to ${name}`, url: photo?.url ?? uploadedUrl }
        }
    })
}
const open = (event: Event, asQuery = false) => {
    const field = event.target as HTMLInputElement
    const files = Array.from(field.files ?? [])
    field.value = ''
    if (!files.length) {
        return
    }
    return asQuery ? find(files[0]) : select(files)
}
const showCollection = async () => {
    resetRanking()
    error.value = ''
    status.value = `${catalog.value.length} images in the collection.`
    await nextTick()
    reveal(description.value?.$input)
}
const clearAll = async () => {
    clear()
    await nextTick()
    reveal(openButton.value?.$el)
}
</script>

<template>
    <div class="w-full max-w-screen-lg mx-auto p-md visual-search">
        <PjHeader section="Examples" title="Visual search" description="Search on this device by image or English text." />
        <div class="flex flex-col gap-md">
            <VvAccordion name="visual-downloads" modifiers="bordered marker-right" class="text-14">
                <template #summary>
                    <span class="flex items-center flex-wrap gap-x-md gap-y-xs">
                        <strong class="text-word">Experimental · Model downloads</strong>
                        <span>Images: 89 MB · Text: 65 MB</span>
                    </span>
                </template>
                <p>
                    Files and queries stay on this device. Build index loads the CLIP ViT-B/32 image model and WebAssembly runtime.
                    The first text search loads the text model and a 2.2 MB tokenizer. Your browser may cache these downloads.
                    To save memory, the playground releases the image model after indexing. Find similar uses saved vectors.
                    Switching between text and external images can reload a model.
                </p>
            </VvAccordion>
            <fieldset v-if="catalog.length" class="visual-framing min-w-0" :disabled="busy">
                <legend class="text-16 font-semibold mb-sm">
                    Image framing
                </legend>
                <div class="grid grid-cols-2 gap-sm">
                    <VvRadio
                        v-for="frame in frames" :key="frame.value" v-model="fit" name="image-fit" :value="frame.value"
                        :disabled="busy" modifiers="card" class="framing-option min-w-0 p-sm gap-sm"
                    >
                        <span class="framing-preview flex items-center flex-wrap gap-sm">
                            <img v-bind="previewProps(frame.value)" :src="catalog[0].url" alt="" width="72" height="72" class="rounded-sm">
                            <span class="flex flex-col gap-xs">
                                <strong>{{ frame.title }}</strong>
                                <span class="text-14 text-word-2">{{ frame.detail }}</span>
                            </span>
                        </span>
                    </VvRadio>
                </div>
                <fieldset v-if="fit === 'contain'" class="min-w-0 mt-sm" aria-labelledby="padding-label">
                    <div class="flex items-center flex-wrap gap-sm">
                        <label id="padding-label" class="text-14 font-semibold" for="padding-color">Padding color</label>
                        <div class="flex items-center gap-sm">
                            <input
                                id="padding-color" ref="picker" name="padding-color" type="color" class="padding-picker rounded-md"
                                :value="background" :disabled="busy" @input="setPadding(($event.target as HTMLInputElement).value)"
                            >
                            <VvInputText
                                name="padding-hex" aria-label="Hexadecimal padding color" placeholder="#RRGGBB" class="padding-hex min-w-0 mb-0"
                                :model-value="hexDraft ?? background" :disabled="busy" :invalid="hexDraft !== undefined"
                                :aria-describedby="hexDraft !== undefined ? 'padding-error' : undefined"
                                @update:model-value="setPadding" @keydown.esc.prevent="hexDraft = undefined"
                            />
                        </div>
                        <div class="flex items-center gap-xs">
                            <button
                                v-for="preset in presets" :key="preset.color" type="button" class="padding-preset rounded-md"
                                :aria-label="preset.label" :title="preset.label" :aria-pressed="preset.color === background"
                                :disabled="busy" @click="setPadding(preset.color)"
                            >
                                <span class="rounded-full" :style="{ backgroundColor: preset.color }" />
                            </button>
                            <VvButton type="button" label="Reset" aria-label="Reset padding to white" modifiers="action-quiet" :disabled="busy" @click="setPadding(defaultPadding)" />
                        </div>
                        <VvButton v-if="hexDraft !== undefined" type="button" :label="`Keep ${background}`" modifiers="secondary" :disabled="busy" @click="keepPadding" />
                    </div>
                    <output v-if="hexDraft !== undefined" id="padding-error" class="block text-14 text-danger-readable mt-xs">
                        Enter six hex digits or keep {{ background }}.
                    </output>
                </fieldset>
                <p class="text-word-2 text-14 mt-sm">
                    Changing framing or color clears the index, not your images.
                </p>
            </fieldset>
            <div class="flex flex-wrap gap-sm items-center">
                <input ref="input" class="none" type="file" name="catalog" aria-label="Local image collection" accept="image/png,image/jpeg,image/webp" multiple @change="open($event)">
                <VvButton v-if="!sample || !catalog.length" label="Use sample" modifiers="secondary" :disabled="busy" @click="select()" />
                <VvButton ref="openButton" label="Open images" modifiers="secondary" icon="upload" :disabled="busy" @click="input?.click()" />
                <VvButton v-if="!ready" ref="buildButton" label="Build index" modifiers="primary" :disabled="busy || !catalog.length || hexDraft !== undefined" @click="build" />
                <VvButton v-if="busy" :label="job === 'select' ? 'Cancel selection' : 'Stop and clear index'" modifiers="secondary" @click="cancel" />
                <VvButton v-else-if="catalog.length" label="Clear all" modifiers="action-quiet" @click="clearAll" />
            </div>
            <div v-if="job === 'build' || job === 'search'" ref="activity" class="flex flex-col gap-xs text-14">
                <div class="flex items-center justify-between gap-sm">
                    <output>{{ status }}</output>
                    <span aria-hidden="true">{{ seconds }} s</span>
                </div>
                <VvProgress :label="status" :value="fraction" :max="1" />
            </div>
            <p class="text-word-2 text-14">
                Up to 24 PNG, JPEG or WebP files, 25 MiB each, 100 MiB total. Transparency uses neutral gray. <RouterLink to="/visual-search">How it works</RouterLink>
            </p>
            <form v-if="ready" class="flex flex-col gap-sm" @submit.prevent="find(query)">
                <VvInputText ref="description" v-model="query" label="Describe an image in English" name="description" type="search" :disabled="busy" :maxlength="1024" />
                <div class="flex flex-wrap gap-sm">
                    <VvButton type="submit" label="Search by text" icon="search" :disabled="busy || !query?.trim()" />
                    <input ref="reference" class="none" type="file" name="reference" aria-label="Reference image" accept="image/png,image/jpeg,image/webp" @change="open($event, true)">
                    <VvButton type="button" label="Search by image" modifiers="secondary" :disabled="busy" @click="reference?.click()" />
                    <VvButton v-if="ranking" type="button" label="Show collection" modifiers="action-quiet" :disabled="busy" @click="showCollection" />
                </div>
            </form>
            <div v-if="error" ref="warning" tabindex="-1">
                <VvAlert modifiers="danger" :title="error" />
            </div>
            <output ref="summary" class="flex flex-col gap-sm text-14" aria-live="polite" tabindex="-1">
                <span v-if="status && (!busy || job === 'select')">{{ status }}</span>
                <span v-if="ranking" class="flex items-center gap-md">
                    <img v-if="ranking.url" v-bind="previewProps(fit)" :src="ranking.url" alt="" width="64" height="64" class="rounded-md">
                    <span class="min-w-0 flex flex-col gap-xs">
                        <strong class="text-16">{{ ranking.label }}</strong>
                        <span class="text-word-2">{{ ranking.hits.length }} results ranked by {{ ranking.url ? 'image' : 'description' }}. Higher cosine scores mean a closer match.</span>
                    </span>
                </span>
            </output>
            <ol class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-md" :aria-label="ranking ? 'Ranked images' : 'Collection'">
                <li v-for="({ item, score }, position) in visible" :key="item.id" class="min-w-0 flex flex-col gap-xs">
                    <img v-bind="previewProps(fit)" :src="item.url" alt="" class="w-full aspect-square rounded-md">
                    <span class="truncate font-semibold" :title="item.label">{{ item.label }}</span>
                    <span v-if="score !== undefined" class="text-14 text-word-2">#{{ position + 1 }} · {{ score.toFixed(3) }}</span>
                    <VvButton v-if="ready && catalog.length > 1" label="Find similar" :aria-label="`Find similar to ${item.label}`" modifiers="secondary" :disabled="busy" @click="find(item)" />
                </li>
            </ol>
        </div>
        <PjFooter class="mt-xl" />
    </div>
</template>

<style scoped>
.visual-search :deep(button),
.visual-search :deep(summary) {
    min-height: 44px;
}

.padding-picker,
.padding-preset {
    box-sizing: border-box;
    width: 44px;
    height: 44px;
    flex: none;
    cursor: pointer;
}

.padding-picker {
    appearance: auto;
    padding: var(--spacing-4);
    border: var(--border) solid var(--color-word-3);
    background: var(--color-surface-1);
}

.padding-hex {
    width: 7rem;
}

.padding-preset {
    display: grid;
    place-items: center;
}

.padding-preset > span {
    width: var(--spacing-24);
    height: var(--spacing-24);
    border: var(--border) solid var(--color-word-3);
}

.padding-preset[aria-pressed="true"] > span {
    outline: var(--border-2) solid var(--color-brand-graphic);
    outline-offset: var(--spacing-2);
}

.padding-picker:disabled,
.padding-preset:disabled {
    cursor: not-allowed;
    opacity: var(--opacity-50);
}

.padding-picker:focus-visible,
.padding-preset:focus-visible,
.visual-search :deep(summary:focus-visible) {
    outline: var(--border-2) solid var(--color-brand-graphic);
    outline-offset: -2px;
}

.framing-option {
    overflow-wrap: anywhere;
}

.framing-option:focus-within {
    outline: 2px solid var(--color-brand-graphic);
    outline-offset: 2px;
}

.framing-preview img {
    width: 72px;
    height: 72px;
}

.visual-search output {
    overflow-wrap: anywhere;
    scroll-margin-block-start: var(--spacing-md);
}

.visual-search output img {
    flex: none;
    width: 64px;
    height: 64px;
}

.visual-search [tabindex="-1"]:focus-visible {
    outline: 2px solid var(--color-brand-graphic);
    outline-offset: 3px;
}
</style>
