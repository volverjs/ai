<script setup lang="ts">
import { VvButton, VvButtonGroup, VvCard } from '@volverjs/ui-vue/components'
import { highlight, languages } from 'prismjs'
import { computed, ref, watch } from 'vue'
import { PrismEditor } from 'vue-prism-editor'
import { parse, stringify } from 'yaml'
import yamlExample from '@/assets/yaml/example.yaml?raw'
import PjProgress from '@/components/PjProgress.vue'
import { useExampleClipboard } from '@/composables/useExampleClipboard'
import { useTranslator } from '~/vue'
import 'prismjs/components/prism-yaml'
import 'vue-prism-editor/dist/prismeditor.min.css'

const { translator, progress } = useTranslator({
    model: 'Xenova/opus-mt-en-it',
})

const yamlSource = ref(yamlExample)
const errorMessage = ref('')
const translated = new Map<string, { source: string, value: string }>()
const resultData = ref<Map<string, string>>(new Map())
const yamlResult = computed(() => {
    if (!resultData.value.size) {
        return ''
    }
    try {
        return stringify(resultData.value)
    }
    catch (error) {
        console.error(error)
        return ''
    }
})
const parseMessages = (source: string): Map<string, string> => {
    const data = parse(source, { mapAsMap: true })
    if (!(data instanceof Map) || [...data].some(([key, value]) => typeof key !== 'string' || typeof value !== 'string')) {
        throw new TypeError('This example requires a flat YAML mapping of strings.')
    }
    return data
}

const isLoading = ref(false)
watch(yamlSource, (source, _, onCleanup) => {
    errorMessage.value = ''
    resultData.value = new Map()
    isLoading.value = !!source.trim()
    if (!isLoading.value) {
        translated.clear()
        return
    }
    const controller = new AbortController()
    const { signal } = controller
    const timeout = setTimeout(async () => {
        try {
            const data = parseMessages(source)
            for (const key of translated.keys()) {
                if (!data.has(key)) {
                    translated.delete(key)
                }
            }
            for (const [key, value] of data) {
                const cached = translated.get(key)
                const output = cached && cached.source === value
                    ? cached.value
                    : (await translator.translate(value, { from: 'en', to: 'it', signal })).output
                if (signal.aborted) {
                    return
                }
                translated.set(key, { source: value, value: output })
                resultData.value.set(key, output)
            }
        }
        catch (error) {
            if (!signal.aborted) {
                errorMessage.value = error instanceof Error ? error.message : 'Translation failed'
            }
        }
        finally {
            if (!signal.aborted) {
                isLoading.value = false
            }
        }
    }, 500)
    onCleanup(() => {
        clearTimeout(timeout)
        controller.abort()
    })
}, { immediate: true })
const highlighter = (code: string) => highlight(code, languages.yaml, 'yaml')

const { clipboardError, onClickPaste, onClickCopy } = useExampleClipboard(yamlSource, yamlResult)
const onClickClear = () => {
    yamlSource.value = ''
}
</script>

<template>
    <div class="flex flex-col md:grid grid-cols-2 gap-md mb-md">
        <div class="flex flex-col items-start">
            <VvCard class="flex-1 w-full mb-md">
                <template #header>
                    YAML Source (English)
                </template>
                <template #content>
                    <PrismEditor v-model="yamlSource" :highlight="highlighter" />
                </template>
            </VvCard>
            <VvButtonGroup>
                <VvButton modifiers="action" icon="akar-icons:clipboard" label="Paste" @click="onClickPaste" />
                <VvButton modifiers="action-quiet" icon="akar-icons:x-small" label="Clear" @click="onClickClear" />
            </VvButtonGroup>
        </div>
        <div class="flex flex-col items-start">
            <VvCard :modifiers="isLoading ? 'loading' : undefined" class="flex-1 w-full mb-md">
                <template #header>
                    YAML Result (Italian)
                </template>
                <template #content>
                    <PrismEditor :model-value="yamlResult" :highlight="highlighter" readonly />
                </template>
            </VvCard>
            <VvButton modifiers="action" icon="akar-icons:copy" label="Copy" :disabled="isLoading || !!errorMessage || !yamlResult" @click="onClickCopy" />
        </div>
    </div>
    <p v-if="clipboardError" role="alert">
        {{ clipboardError }}
    </p>
    <p v-if="errorMessage" role="alert">
        {{ errorMessage }}
    </p>
    <PjProgress :progress />
</template>
