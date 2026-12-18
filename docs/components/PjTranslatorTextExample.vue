<script setup lang="ts">
import { VvButton, VvButtonGroup, VvTextarea } from '@volverjs/ui-vue/components'
import { computed, ref } from 'vue'
import PjLanguageDetection from '@/components/PjLanguageDetection.vue'
import PjLanguageSelector from '@/components/PjLanguageSelector.vue'
import PjProgress from '@/components/PjProgress.vue'
import { useExampleClipboard } from '@/composables/useExampleClipboard'
import { useTranslator } from '~/vue'

const text = ref(`Imagine there's no heaven, it's easy if you try, no hell below us, above us, only sky.`)
const from = ref('eng_Latn')
const to = ref('ita_Latn')
const model = 'Xenova/nllb-200-distilled-600M'
const live = ref(false)
const { translate } = useTranslator({ model, global: true })
const { result, isLoading, progress, error } = translate(computed(() => live.value ? text.value : ''), {
    from,
    to,
})
const onClickClear = () => {
    text.value = ''
}
const { clipboardError, onClickPaste, onClickCopy } = useExampleClipboard(text, result)
const onClickLanguageSwitch = () => {
    const temp = from.value
    from.value = to.value
    to.value = temp
}
</script>

<template>
    <div class="flex gap-xs items-center mb-md">
        <PjLanguageSelector v-model="from" name="from" aria-label="Source language" :exclude="to" searchable class="flex-1 mb-0" />
        <VvButton aria-label="Switch languages" title="Switch languages" class="shrink-0" modifiers="action-quiet" @click="onClickLanguageSwitch">
            <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 6h14l-4-4M17 14H3l4 4" />
            </svg>
        </VvButton>
        <PjLanguageSelector v-model="to" name="to" aria-label="Target language" :exclude="from" searchable class="flex-1 mb-0" />
    </div>
    <div class="flex flex-col md:grid grid-cols-2 gap-md mb-md">
        <div>
            <VvTextarea v-model="text" name="text" aria-label="Source text" rows="5" count />
            <VvButtonGroup>
                <VvButton modifiers="action" label="Paste" @click="onClickPaste" />
                <VvButton modifiers="action-quiet" icon="close" label="Clear" @click="onClickClear" />
            </VvButtonGroup>
        </div>
        <div>
            <VvTextarea :model-value="result" name="result" aria-label="Translation" rows="5" readonly :loading="isLoading" loading-label="" />
            <VvButton modifiers="action" icon="copy" label="Copy" :disabled="isLoading || !!error || !result" @click="onClickCopy" />
        </div>
    </div>
    <PjLanguageDetection :text="text ?? ''" :from :to :model @apply="from = $event" />
    <VvButton v-if="live" label="Stop live translation" modifiers="secondary" @click="live = false" />
    <VvButton v-else label="Enable live translation" :disabled="!text?.trim()" @click="live = true" />
    <p v-if="clipboardError" role="alert">
        {{ clipboardError }}
    </p>
    <p v-if="error" role="alert">
        {{ error.message }}
    </p>
    <PjProgress :progress />
</template>
