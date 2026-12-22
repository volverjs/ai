<script setup lang="ts">
import type { useOcrTranslation } from '@/composables/useOcrTranslation'
import type { OcrResult } from '~/index'
import { VvButton, VvSelect } from '@volverjs/ui-vue/components'
import PjGlossary from './PjGlossary.vue'
import PjLanguageDetection from './PjLanguageDetection.vue'
import PjProgress from './PjProgress.vue'
import PjReviewedText from './PjReviewedText.vue'

const props = defineProps<{ session: ReturnType<typeof useOcrTranslation>, source?: Pick<OcrResult, 'text' | 'language'>, reading: boolean }>()
const directions = [{ value: 'it', label: 'Italian to English' }, { value: 'en', label: 'English to Italian' }]
const { from, to, engine, native, canUseNative, opus, warm, modelSize, busy, progress, status, error, translate, cancel, draft, clipboard, exportUrl, approve, copy } = props.session
const apply = (code: string) => {
    if (code === 'it' || code === 'en') {
        from.value = code
    }
}
</script>

<template>
    <section class="min-w-0 flex flex-col gap-md" aria-labelledby="ocr-translation">
        <h2 id="ocr-translation" class="font-semibold text-18">
            Translation
        </h2>
        <p v-if="!source" class="text-14 text-word-2 leading-relaxed">
            Approve the recognized text to translate it on this device. Translation is optional and uses a separate language model.
        </p>
        <template v-else>
            <PjReviewedText
                v-if="engine" v-model="draft" name="ocr-translation-draft" :label="to === 'en' ? 'English translation' : 'Italian translation'"
                approve-label="Approve translation" download="translation.txt" :export-url :clipboard :disabled="busy || reading"
                @approve="approve" @copy="copy"
            />
            <p v-if="engine" class="text-14 text-word-2" role="status">
                Check the translation, including names, amounts and line breaks, before exporting.
            </p>
            <VvSelect
                v-model="from" name="ocr-direction" label="Translation direction" class="mb-0 min-w-0"
                :options="directions" :disabled="busy || reading"
            />
            <PjGlossary :settings="session.glossary" :from :to :disabled="busy || reading" />
            <details v-if="!busy && !reading">
                <summary class="text-14 font-semibold">
                    Check the source language
                </summary>
                <PjLanguageDetection class="mt-sm" :text="source.text" :from :languages="['it', 'en']" @apply="apply" />
            </details>
            <div v-if="busy" class="flex flex-col gap-sm">
                <div class="flex flex-wrap gap-sm items-center">
                    <VvButton modifiers="secondary" label="Cancel translation" @click="cancel" />
                    <output>{{ status }}</output>
                </div>
                <PjProgress :progress />
            </div>
            <template v-else-if="!reading">
                <p v-if="opus && !warm" class="text-14 text-word-2 leading-relaxed">
                    OPUS downloads about {{ modelSize }} MB of weights plus the tokenizer and WebAssembly on first use.
                </p>
                <p v-if="native === 'download'" class="text-14 text-word-2">
                    Browser translation requires a separate language pack.
                </p>
                <div class="flex flex-wrap gap-sm items-center">
                    <VvButton v-if="canUseNative" label="Translate in browser" :disabled="!!session.glossary.error.value" @click="translate('native')" />
                    <VvButton v-if="opus" :modifiers="canUseNative ? 'secondary' : 'primary'" label="Translate with OPUS" :disabled="!!session.glossary.error.value" @click="translate('opus')" />
                    <output v-if="!opus && !canUseNative">
                        {{ native === 'checking' ? 'Checking browser support…' : 'No translation engine available.' }}
                    </output>
                </div>
            </template>
            <p v-if="error" role="alert" class="text-danger-readable">
                {{ error }}
            </p>
        </template>
    </section>
</template>
