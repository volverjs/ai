<script setup lang="ts">
import type { TranslationCapabilities } from '~/types'
import { VvButton, VvTextarea } from '@volverjs/ui-vue/components'
import { ref, watch } from 'vue'
import PjGlossary from '@/components/PjGlossary.vue'
import PjProgress from '@/components/PjProgress.vue'
import { useGlossary } from '@/composables/useGlossary'
import { useTranslator } from '~/vue'

const { choice } = defineProps<{ choice: TranslationCapabilities }>()
const text = ref('Good morning, how are you?')
const pair = { from: choice.from, to: choice.to }
const { translate, provider } = useTranslator(choice.provider === 'native'
    ? { ...pair, provider: 'native' }
    : { ...pair, provider: 'transformers', model: choice.model })
const { result, execute, cancel, progress, isLoading, error } = translate(undefined, { immediate: false })
const glossary = useGlossary()
watch([text, glossary.text, glossary.calendar], () => execute(''))
</script>

<template>
    <div class="flex flex-col gap-md mb-md">
        <p v-if="choice.provider === 'native'">
            Browser translator: {{ choice.native }}. {{ choice.download === 'browser' ? 'The browser may need to download a language pack.' : 'The language pack is ready.' }}
        </p>
        <p v-else>
            Native translation is {{ choice.native }}. Transformers.js can use {{ choice.model }} (about 129 MB on first use).
        </p>
        <VvTextarea v-model="text" name="provider-source" label="English" rows="3" />
        <PjGlossary :settings="glossary" :from="choice.from" :to="choice.to" :disabled="isLoading" />
        <div class="flex flex-wrap gap-md items-center">
            <VvButton v-if="isLoading" label="Cancel translation" @click="cancel" />
            <VvButton v-else :label="choice.provider === 'native' ? 'Translate in browser' : 'Use Transformers.js and translate'" :disabled="!text?.trim() || !!glossary.error.value" @click="execute(text, glossary.options.value)" />
            <span v-if="provider">Active provider: {{ provider }}</span>
        </div>
        <PjProgress :progress />
        <p v-if="error" role="alert">
            {{ error.message }}
        </p>
        <VvTextarea :model-value="result" name="provider-result" label="Italian" readonly rows="3" />
    </div>
</template>
