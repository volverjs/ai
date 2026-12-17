<script setup lang="ts">
import { VvButton, VvButtonGroup } from '@volverjs/ui-vue/components'
import { onScopeDispose, ref, watch } from 'vue'
import PjProgress from '@/components/PjProgress.vue'
import { useRemoveBackground } from '~/vue'
import CaptionWorker from './imageCaption?worker'

const DEFAULT_IMAGES = ['https://images.unsplash.com/photo-1494697536454-6f39e2cc972d?q=80&w=1024', 'https://images.unsplash.com/photo-1600352774373-7b992e5189de?q=80&w=1024', 'https://images.unsplash.com/photo-1492633423870-43d1cd2775eb?q=80&w=1024', 'https://images.unsplash.com/photo-1558981001-792f6c0d5068?q=80&w=1024']

const canvasEl = ref<HTMLCanvasElement>()
const inputEl = ref<HTMLInputElement>()
const { predict, progress } = useRemoveBackground()

const selectedUrl = ref<string>()
const { isLoading, resultUrl, error } = predict(selectedUrl, {
    canvas: canvasEl,
})

const caption = ref('')
const captionLoading = ref(false)
let captionWorker: Worker | undefined
const stopCaption = () => {
    captionWorker?.terminate()
    captionWorker = undefined
    captionLoading.value = false
}
onScopeDispose(stopCaption)
watch(selectedUrl, () => {
    stopCaption()
    caption.value = ''
}, { flush: 'sync' })
const describeImage = () => {
    const url = selectedUrl.value
    if (!url || captionLoading.value) {
        return
    }
    const failure = 'Could not generate a caption. Check GPU support and the model download.'
    try {
        const worker = new CaptionWorker()
        captionWorker = worker
        captionLoading.value = true
        const finish = (text: string | null) => {
            if (worker === captionWorker) {
                caption.value = text ?? failure
                stopCaption()
            }
        }
        worker.onmessage = event => finish(event.data)
        worker.onerror = worker.onmessageerror = () => finish(null)
        worker.postMessage(url)
    }
    catch {
        stopCaption()
        caption.value = failure
    }
}

const onClickDownload = () => {
    const a = document.createElement('a')
    a.href = resultUrl.value as string
    a.download = 'result.png'
    a.click()
}
const onClickClear = () => {
    selectedUrl.value = undefined
    if (inputEl.value) {
        inputEl.value.value = ''
    }
}
const onClickUpload = () => {
    const input = document.getElementById('droparea') as HTMLInputElement
    input.click()
}
const releaseFile = (url?: string) => {
    if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url)
    }
}
watch(selectedUrl, (_, previous) => releaseFile(previous), { flush: 'sync' })
onScopeDispose(() => releaseFile(selectedUrl.value))
const readFile = (file?: File) => {
    if (file) {
        selectedUrl.value = URL.createObjectURL(file)
    }
}
const onChange = (event: Event) => {
    const target = event.target as HTMLInputElement
    readFile(target.files?.[0])
}
const isDragging = ref(false)
const onDragenter = () => {
    isDragging.value = true
}

const onDragleave = () => {
    isDragging.value = false
}

const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer?.files) {
        return
    }
    isDragging.value = false
    readFile(event.dataTransfer?.files?.[0])
}
</script>

<template>
    <div
        class="vv-input-file vv-input-file--hidden"
        :class="{ 'vv-input-file--loading': isLoading, 'vv-input-file--dragging': isDragging }"
    >
        <label for="droparea" class="mb-sm">Select an image (from <a href="https://unsplash.com" target="_blank" class="text-brand">Unsplash</a>):</label>
        <ul class="grid grid-cols-4 gap-md mb-md">
            <li v-for="src in DEFAULT_IMAGES" :key="src">
                <button type="button" title="Select" class="cursor-pointer" @click="selectedUrl = src">
                    <img :src="src" alt="Image" class="aspect-square object-cover">
                </button>
            </li>
        </ul>
        <div
            class="vv-input-file__drop-area aspect-photo overflow-visible" @dragenter.prevent.stop="onDragenter"
            @dragleave.prevent.stop="onDragleave"
            @drop.prevent.stop="onDrop"
            @dragover.prevent.stop
        >
            <VvButton v-if="!selectedUrl" label="Click to upload a picture" class="relative z-1" icon="upload" @click="onClickUpload" />
            <picture class="vv-input-file__preview">
                <div class="relative h-full">
                    <canvas
                        ref="canvasEl" class="absolute inset-0 w-full" :class="{
                            'opacity-0': isLoading || !selectedUrl || !resultUrl || !!error,
                        }"
                    />
                    <img
                        class="h-full"
                        :src="selectedUrl" :class="{
                            'opacity-0': !isLoading && !error,
                        }"
                    >
                </div>
            </picture>
        </div>
        <div class="vv-input-file__wrapper">
            <input
                id="droparea"
                ref="inputEl"
                type="file"
                accept="image/*"
                name="droparea"
                placeholder="Placeholder text"
                aria-describedby="droparea-hint"
                @change="onChange"
            >
        </div>
        <small v-if="isLoading" id="droparea-hint" class="vv-input-file__hint">
            Loading...
        </small>
    </div>
    <p v-if="error" role="alert">
        {{ error.message }}
    </p>
    <VvButtonGroup v-if="selectedUrl">
        <VvButton v-if="resultUrl && !error" label="Download" icon="akar-icons:download" modifiers="action" :disabled="isLoading" @click="onClickDownload" />
        <VvButton modifiers="action-quiet" icon="akar-icons:x-small" label="Clear" @click="onClickClear" />
    </VvButtonGroup>
    <PjProgress :progress />
    <div v-if="selectedUrl">
        <p>Experimental captions use Florence-2 and require WebGPU and a separate download of about 1.1 GB.</p>
        <VvButton label="Generate caption" :loading="captionLoading" :disabled="isLoading || captionLoading" @click="describeImage" />
        <output v-if="caption" class="block">
            {{ caption }}
        </output>
    </div>
</template>
