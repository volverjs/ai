<script setup lang="ts">
import { VvAccordion, VvButton } from '@volverjs/ui-vue/components'
import { onScopeDispose, ref } from 'vue'
import CaptionWorker from './imageCaption?worker'

const props = defineProps<{ url: string, disabled: boolean }>()
const hasGpu = !!globalThis.navigator?.gpu
const caption = ref('')
const failed = ref(false)
const loading = ref(false)
defineExpose({ loading })
let worker: Worker | undefined
const stop = () => {
    worker?.terminate()
    worker = undefined
    loading.value = false
}
onScopeDispose(stop)

const describe = () => {
    if (props.disabled || worker || !hasGpu) {
        return
    }
    failed.value = false
    try {
        const task = new CaptionWorker()
        worker = task
        loading.value = true
        const finish = (text: string | null) => {
            if (task === worker) {
                caption.value = text?.trim() ?? ''
                failed.value = !caption.value
                stop()
            }
        }
        task.onmessage = event => finish(event.data)
        task.onerror = task.onmessageerror = () => finish(null)
        task.postMessage(props.url)
    }
    catch {
        stop()
        failed.value = true
    }
}
</script>

<template>
    <VvAccordion name="image-caption" modifiers="bordered marker-right" class="mt-lg" title="Image caption (optional)">
        <div class="flex flex-col gap-md">
            <div class="flex items-center justify-between flex-wrap gap-md">
                <p class="text-14 text-word-2 max-w-prose leading-relaxed">
                    Describe the original image with Florence-2. This experiment requires WebGPU and a separate 1.1 GB download.
                </p>
                <VvButton v-if="loading" label="Cancel caption" modifiers="secondary" @click="stop" />
                <VvButton v-else-if="!caption && hasGpu" label="Generate caption" modifiers="secondary" :disabled="disabled" @click="describe" />
            </div>
            <output v-if="loading">Preparing Florence-2 and generating the caption…</output>
            <output v-else-if="!hasGpu">WebGPU is not available in this browser.</output>
            <p v-else-if="failed" role="alert" class="text-danger-readable">
                Could not generate a caption. Check WebGPU support and the model download.
            </p>
            <template v-else-if="caption">
                <p class="text-14 text-word-2">
                    Draft only. Check the original photo before using this description as alternative text.
                </p>
                <output>{{ caption }}</output>
            </template>
        </div>
    </VvAccordion>
</template>
