<script setup lang="ts">
import { VvButton, VvTextarea } from '@volverjs/ui-vue/components'

defineProps<{
    name: string
    label: string
    approveLabel: string
    download: string
    exportUrl: string
    clipboard: string
    disabled: boolean
}>()
const emit = defineEmits<{ approve: [], copy: [] }>()
const text = defineModel<string>({ required: true })
</script>

<template>
    <VvTextarea
        v-model="text" :name :label class="mb-0" :rows="7" :debounce="0"
        :disabled :spellcheck="false" modifiers="resizable"
    />
    <div class="flex flex-wrap gap-sm items-center">
        <VvButton v-if="!exportUrl" :label="approveLabel" icon="check" :disabled="disabled || !text?.trim()" @click="emit('approve')" />
        <template v-else-if="!disabled">
            <VvButton label="Copy" :aria-label="`Copy ${download}`" icon="copy" modifiers="secondary" @click="emit('copy')" />
            <VvButton :href="exportUrl" label="Download TXT" :aria-label="`Download TXT: ${download}`" icon="download" :download />
        </template>
    </div>
    <output v-if="clipboard" class="text-14">{{ clipboard }}</output>
</template>
