<script setup lang="ts">
import type { useGlossary } from '@/composables/useGlossary'
import { VvButton, VvCheckbox, VvTextarea } from '@volverjs/ui-vue/components'
import { computed } from 'vue'

const props = defineProps<{ settings: ReturnType<typeof useGlossary>, from: string, to: string, disabled: boolean }>()
const { text, calendar, options, error, reset } = props.settings
const count = computed(() => Object.keys(options.value.glossary ?? {}).length)
const pair = computed(() => `${new Intl.Locale(props.from).language}-${new Intl.Locale(props.to).language}`)
const example = computed(() => {
    if (pair.value === 'it-en') {
        return 'Codice articolo = Item code\nMagazzino = Warehouse'
    }
    return pair.value === 'en-it' ? 'Item code = Codice articolo\nWarehouse = Magazzino' : 'Source term = Target term'
})
</script>

<template>
    <details class="min-w-0">
        <summary class="text-14 font-semibold">
            Glossary <span v-if="count">({{ count }})</span>
        </summary>
        <div class="flex flex-col gap-sm mt-sm">
            <p class="text-14 text-word-2">
                One entry per line for {{ from }} to {{ to }}. Custom terms take priority. Changes apply to the next translation, not existing drafts.
            </p>
            <VvTextarea
                v-model="text" name="translation-glossary" label="Source term = Target term" :placeholder="example" class="mb-0"
                :rows="3" :spellcheck="false" :debounce="0" :disabled :invalid="!!error" modifiers="resizable"
            />
            <VvCheckbox
                v-if="pair === 'it-en' || pair === 'en-it'" v-model="calendar" name="calendar-glossary" :value="true" :unchecked-value="false"
                label="Translate isolated weekday and month labels" :disabled
            />
            <VvButton v-if="text || !calendar" label="Reset glossary" modifiers="action" :disabled @click="reset" />
        </div>
    </details>
    <p v-if="error" role="alert" class="text-14 text-danger-readable">
        {{ error }}
    </p>
</template>
