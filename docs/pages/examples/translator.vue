<script setup lang="ts">
import type { TranslationCapabilities } from '~/types'
import { VvButton } from '@volverjs/ui-vue/components'
import { onMounted, ref } from 'vue'
import PjFooter from '@/components/PjFooter.vue'
import PjHeader from '@/components/PjHeader.vue'
import PjTranslatorInlineExample from '@/components/PjTranslatorInlineExample.vue'
import PjTranslatorProviderExample from '@/components/PjTranslatorProviderExample.vue'
import PjTranslatorTextExample from '@/components/PjTranslatorTextExample.vue'
import PjTranslatorYamlExample from '@/components/PjTranslatorYamlExample.vue'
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
const loadYaml = ref(false)
</script>

<template>
    <div class="flex flex-1 justify-center">
        <div class="w-full lg:w-10/12 xl:w-9/12 xxl:w-7/12 pr-3/12 p-16">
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
                    This example shows how to use <code>@volverjs/ai</code> to translate text with <a href="https://huggingface.co/Xenova/nllb-200-distilled-600M" target="_blank"><code>Xenova/nllb-200-distilled-600M</code></a>. Choose the languages you want to translate from and to, then paste the text you want to translate. The result will be displayed in the right textarea.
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
            <VvButton v-else label="Load text translator (NLLB)" @click="loadText = true" />
            <div class="preflight">
                <h3>YAML Translator</h3>
                <p>
                    Test of the smaller model <a href="https://huggingface.co/Xenova/opus-mt-en-it" target="_blank"><code>Xenova/opus-mt-en-it</code></a> to translate a YAML file from English to Italian. The result will be displayed in the right code editor.
                </p>
            </div>
            <PjTranslatorYamlExample v-if="loadYaml" />
            <VvButton v-else label="Load YAML translator (about 129 MB)" @click="loadYaml = true" />
            <div class="preflight">
                <h3>Context Menu Translator</h3>
                <p>
                    Select a text from the paragraph below and right-click to translate it. The translation will be displayed in a dropdown menu.
                </p>
            </div>
            <PjTranslatorInlineExample v-if="loadText" />
            <VvButton v-else label="Load shared NLLB translator (about 895 MB)" @click="loadText = true" />
            <PjFooter class="mt-lg" />
        </div>
    </div>
</template>

<style lang="scss">
.initial-letter {
    &::first-letter {
        initial-letter: 3;
        margin-right: .75em;
    }
}
</style>
