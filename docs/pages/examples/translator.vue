<script setup lang="ts">
import type { TranslationCapabilities } from '~/types'
import { VvButton } from '@volverjs/ui-vue/components'
import { onMounted, ref } from 'vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjTranslatorInlineExample from '@/components/PjTranslatorInlineExample.vue'
import PjTranslatorProviderExample from '@/components/PjTranslatorProviderExample.vue'
import PjTranslatorTextExample from '@/components/PjTranslatorTextExample.vue'
import { getTranslationCapabilities } from '~/index'

const choice = ref<TranslationCapabilities>()
const probeError = ref('')
onMounted(async () => {
    try {
        choice.value = await getTranslationCapabilities({ provider: 'auto', from: 'en', to: 'it', model: 'Xenova/opus-mt-en-it' })
    }
    catch (error) {
        probeError.value = error instanceof Error ? error.message : 'Cannot check browser support.'
    }
})

const loadText = ref(false)
const loadInline = ref(false)
</script>

<template>
    <div class="flex flex-1 justify-center">
        <div class="translator-demo w-full lg:w-10/12 xl:w-9/12 xxl:w-7/12 pr-3/12 p-16">
            <PjHeader
                section="Examples"
                title="Translator"
                description="Here are some examples of how to use the translator."
            />
            <div class="preflight">
                <h3>Local translation: English to Italian</h3>
                <p>Check which engine this browser can use before loading a model. The selected engine only receives your text when you choose to translate.</p>
            </div>
            <p v-if="probeError" role="alert">
                {{ probeError }}
            </p>
            <output v-else-if="!choice" class="block">
                Checking browser support...
            </output>
            <PjTranslatorProviderExample v-else-if="choice.provider" :choice />
            <output v-else class="block">
                Browser translation is {{ choice.native }}. No automatic fallback is available.
            </output>
            <div class="preflight">
                <h3>Multilingual translator</h3>
                <p>
                    Type or paste text, then choose the source language or detect it locally. Review the suggestion before applying it. Enable live translation separately to use <a href="https://huggingface.co/Xenova/nllb-200-distilled-600M" target="_blank"><code>Xenova/nllb-200-distilled-600M</code></a>.
                </p>
            </div>
            <div class="vv-alert vv-alert--callout vv-alert--warning mb-md">
                <div class="vv-alert__header">
                    <div class="vv-alert__title">
                        Warning
                    </div>
                </div>
                <div class="vv-alert__content">
                    <strong class="font-bold block">Mobile devices may experience performance issues.</strong>
                    The text and context menu examples share NLLB, a non-commercial model. The first download includes about 895 MB of model weights. Text is processed in your browser.
                </div>
            </div>
            <PjTranslatorTextExample v-if="loadText" />
            <VvButton v-else label="Open text translator" @click="loadText = true" />
            <div class="preflight">
                <h3>Vue I18n locale files</h3>
                <p>
                    Compare nested YAML and JSON files, check placeholders and plural forms, and export only the changes you approve. Manual review works without loading a model.
                </p>
            </div>
            <VvButton to="/examples/i18n" label="Open i18n playground" />
            <div class="preflight">
                <h3>Context Menu Translator</h3>
                <p>
                    Select a text from the paragraph below and right-click to translate it. The translation will be displayed in a dropdown menu.
                </p>
            </div>
            <PjTranslatorInlineExample v-if="loadInline" />
            <VvButton v-else label="Load shared NLLB translator (about 895 MB)" @click="loadInline = true" />
            <PjFooter class="mt-lg" />
        </div>
    </div>
</template>

<style lang="scss">
.translator-demo {
    --vv-button-element-label-white-space: normal;
}

.initial-letter {
    &::first-letter {
        initial-letter: 3;
        margin-right: .75em;
    }
}
</style>
