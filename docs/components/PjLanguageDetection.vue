<script setup lang="ts">
import type { LanguageDetectionCapabilities } from '~/index'
import { VvButton } from '@volverjs/ui-vue/components'
import { onMounted, onScopeDispose, ref, watch } from 'vue'
import PjProgress from '@/components/PjProgress.vue'
import { getLanguageDetectionCapabilities, resolveSourceLanguage, resolveTranslationPair } from '~/index'
import { useLanguageDetector } from '~/vue'

const props = defineProps<{ text: string, from: string, to?: string, model?: string, languages?: readonly string[] }>()
const emit = defineEmits<{ apply: [source: string] }>()
const browser = useLanguageDetector()
const local = useLanguageDetector({ provider: 'local' })
const choice = ref<LanguageDetectionCapabilities>()
const canUseLocal = ref(false)
const busy = ref(false)
const message = ref('')
const suggestion = ref<{ name: string, code: string }>()
let revision = 0

onMounted(async () => {
    const [nativeSupport, localSupport] = await Promise.allSettled([
        getLanguageDetectionCapabilities({ provider: 'native' }),
        getLanguageDetectionCapabilities({ provider: 'local' }),
    ])
    canUseLocal.value = localSupport.status === 'fulfilled' && localSupport.value.provider === 'local'
    if (nativeSupport.status === 'fulfilled') {
        choice.value = nativeSupport.value
    }
    else if (!canUseLocal.value) {
        message.value = 'Cannot check language detection support. Choose the source language manually.'
    }
})

const reset = () => {
    revision++
    void browser.reset()
    void local.reset()
    busy.value = false
    suggestion.value = undefined
    message.value = ''
}
watch(() => [props.text, props.from, props.to], reset, { flush: 'sync' })
onScopeDispose(() => revision++)

const detect = async (engine: 'native' | 'local') => {
    reset()
    const current = revision
    const api = engine === 'native' ? browser : local
    busy.value = true
    try {
        await api.init().promise
        if (current !== revision) {
            return
        }
        const predictions = await api.detect(props.text)
        if (current !== revision) {
            return
        }
        if (!predictions) {
            message.value = 'Detection failed. Choose the source language manually.'
            return
        }
        const code = props.to === undefined
            ? new Intl.Locale(resolveSourceLanguage(predictions)).language
            : resolveTranslationPair(predictions, { to: props.to, model: props.model }).from
        const language = predictions[0].detectedLanguage
        const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(language) ?? language
        if (props.languages && !props.languages.includes(code)) {
            message.value = `Detected ${name}. Choose a supported source language manually.`
            return
        }
        suggestion.value = { name, code }
    }
    catch (error) {
        if (current === revision) {
            message.value = error instanceof RangeError ? error.message : 'Detection failed. Choose the source language manually.'
        }
    }
    finally {
        if (current === revision) {
            busy.value = false
        }
    }
}
</script>

<template>
    <div class="flex flex-col gap-sm mb-md">
        <p v-if="choice?.provider === 'native' && choice.download === 'browser'" class="text-14 text-word-2">
            The browser detector may download a language pack.
        </p>
        <p v-if="canUseLocal" class="text-14 text-word-2">
            ELD checks a short sample on this device using a bundled worker (about 1 MB). Detection does not start translation.
        </p>
        <div v-if="choice?.provider === 'native' || canUseLocal" class="flex flex-wrap items-center gap-sm">
            <VvButton v-if="choice?.provider === 'native'" label="Detect in browser" modifiers="secondary" :disabled="busy || !text.trim()" @click="detect('native')" />
            <VvButton v-if="canUseLocal" label="Detect with ELD" modifiers="secondary" :disabled="busy || !text.trim()" @click="detect('local')" />
            <VvButton v-if="busy" label="Cancel detection" modifiers="action-quiet" @click="reset" />
        </div>
        <PjProgress v-if="busy" :progress="browser.progress.value" />
        <output v-if="busy">Detecting language...</output>
        <output v-else-if="message">{{ message }}</output>
        <output v-else-if="choice && !choice.provider && !canUseLocal">Detection unavailable. Choose the source language manually.</output>
        <div v-else-if="suggestion" class="flex flex-wrap items-center gap-sm">
            <output>Detected: {{ suggestion.name }}. {{ suggestion.code === from ? 'Already selected.' : '' }}</output>
            <VvButton v-if="suggestion.code !== from" :label="`Use ${suggestion.name}`" @click="emit('apply', suggestion.code)" />
        </div>
    </div>
</template>
