<script setup lang="ts">
import { VvButton, VvButtonGroup, VvTextarea } from '@volverjs/ui-vue/components'
import { ref } from 'vue'
import PjLanguageSelector from '@/components/PjLanguageSelector.vue'
import PjProgress from '@/components/PjProgress.vue'
import { useExampleClipboard } from '@/composables/useExampleClipboard'
import { useTranslator } from '~/vue'

const text = ref(`Imagine there's no heaven, it's easy if you try, no hell below us, above us, only sky.`)
const from = ref('eng_Latn')
const to = ref('ita_Latn')
const { translate } = useTranslator({
    model: 'Xenova/nllb-200-distilled-600M',
    global: true,
})
const { result, isLoading, progress, error } = translate(text, {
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
        <VvButton icon="akar-icons:arrow-right-left" title="Switch languages" class="shrink-0" modifiers="action-quiet" @click="onClickLanguageSwitch" />
        <PjLanguageSelector v-model="to" name="to" aria-label="Target language" :exclude="from" searchable class="flex-1 mb-0" />
    </div>
    <div class="flex flex-col md:grid grid-cols-2 gap-md mb-md">
        <div>
            <VvTextarea v-model="text" name="text" aria-label="Source text" rows="5" count />
            <VvButtonGroup>
                <VvButton modifiers="action" icon="akar-icons:clipboard" label="Paste" @click="onClickPaste" />
                <VvButton modifiers="action-quiet" icon="akar-icons:x-small" label="Clear" @click="onClickClear" />
            </VvButtonGroup>
        </div>
        <div>
            <VvTextarea :model-value="result" name="result" aria-label="Translation" rows="5" readonly :loading="isLoading" loading-label="" />
            <VvButton modifiers="action" icon="akar-icons:copy" label="Copy" :disabled="isLoading || !!error || !result" @click="onClickCopy" />
        </div>
    </div>
    <p v-if="clipboardError" role="alert">
        {{ clipboardError }}
    </p>
    <p v-if="error" role="alert">
        {{ error.message }}
    </p>
    <PjProgress :progress />
</template>
