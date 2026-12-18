<script setup lang="ts">
import type { LocaleInput } from '@/utils/i18nCatalog'
import { VvButton, VvInputText, VvSelect, VvTextarea } from '@volverjs/ui-vue/components'
import { computed, ref } from 'vue'

const props = defineProps<{ side: 'Source' | 'Target', disabled: boolean }>()
const emit = defineEmits<{ open: [file: File] }>()
const locale = defineModel<LocaleInput>({ required: true })
const id = computed(() => `locale-${props.side.toLowerCase()}`)
const input = ref<HTMLInputElement>()
const formats = [{ value: 'yaml', label: 'YAML' }, { value: 'json', label: 'JSON' }]
const update = <K extends keyof LocaleInput>(key: K, value: LocaleInput[K]) => {
    if (locale.value[key] !== value) {
        locale.value = { ...locale.value, [key]: value }
    }
}
const choose = () => {
    const file = input.value?.files?.[0]
    if (file && input.value) {
        input.value.value = ''
        emit('open', file)
    }
}
</script>

<template>
    <section class="min-w-0 flex flex-col gap-sm" :aria-labelledby="`${id}-title`">
        <div class="flex items-center justify-between gap-sm">
            <h2 :id="`${id}-title`" class="font-semibold text-18">
                {{ side }} locale
            </h2>
            <label class="none" :for="`${id}-file`">Open {{ side.toLowerCase() }} file</label>
            <input :id="`${id}-file`" ref="input" type="file" class="none" accept=".yaml,.yml,.json" :disabled @change="choose">
            <VvButton icon="upload" modifiers="action" label="Open file" :aria-label="`Open ${side.toLowerCase()} file`" :disabled @click="input?.click()" />
        </div>
        <div class="flex gap-sm">
            <VvInputText
                class="flex-1 min-w-0 mb-0" :name="`${id}-code`" label="Language tag" :model-value="locale.code" :disabled
                :spellcheck="false" :maxlength="48" @update:model-value="update('code', String($event ?? ''))"
            />
            <VvSelect class="flex-1 min-w-0 mb-0" :name="`${id}-format`" label="Format" :options="formats" :model-value="locale.format" :disabled @update:model-value="update('format', $event)" />
        </div>
        <VvTextarea
            class="mb-0 locale-document" :name="`${id}-text`" :aria-label="`${side} messages`" :rows="7" :spellcheck="false" :disabled
            :placeholder="side === 'Target' ? 'Optional. Leave empty to start a new locale.' : 'Paste a YAML or JSON mapping.'"
            :model-value="locale.text" @update:model-value="update('text', $event ?? '')"
        />
    </section>
</template>

<style scoped>
.locale-document :deep(textarea) {
    font-family: var(--font-mono);
    font-size: var(--text-14);
}
</style>
