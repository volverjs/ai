<script setup lang="ts">
import { VvButton } from '@volverjs/ui-vue/components'
import { onScopeDispose, ref } from 'vue'

const { language } = defineProps<{ language: string }>()
const labels: Record<string, string> = { bash: 'Shell', typescript: 'TypeScript', markup: 'Vue' }
const block = ref<HTMLElement>()
const feedback = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
onScopeDispose(() => clearTimeout(timer))

const copy = async () => {
    const code = block.value?.querySelector('pre > code')
    if (!code) {
        return
    }
    try {
        await navigator.clipboard.writeText(code.textContent ?? '')
        feedback.value = 'Copied'
    }
    catch {
        const range = document.createRange()
        range.selectNodeContents(code)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        feedback.value = 'Copy manually'
    }
    clearTimeout(timer)
    timer = setTimeout(() => {
        feedback.value = ''
    }, 2500)
}
</script>

<template>
    <div ref="block" class="pj-code">
        <div class="pj-code__toolbar flex items-center justify-between gap-sm">
            <span class="font-mono text-12 font-semibold text-word-2">{{ labels[language] ?? language }}</span>
            <VvButton
                modifiers="action-quiet" :icon="feedback === 'Copied' ? 'check' : 'copy'"
                :label="feedback || 'Copy'" aria-live="polite" @click="copy"
            />
        </div>
        <slot />
    </div>
</template>

<style lang="scss">
.pj-code {
    min-width: 0;
    overflow: hidden;
    border: var(--border) solid var(--color-surface-3);
    border-radius: var(--rounded-md);
    background: var(--color-surface);

    &__toolbar {
        padding: var(--spacing-6) var(--spacing-sm) var(--spacing-6) var(--spacing-md);
        background: var(--color-surface-2);
        border-bottom: var(--border) solid var(--color-surface-3);
    }

    pre {
        overflow-x: auto;
        scrollbar-color: var(--color-surface-5) transparent;
        scrollbar-width: thin;
        padding: var(--spacing-md);
        margin: 0;
        border: 0;
        border-radius: 0;
        background: transparent;
        line-height: var(--leading-relaxed);
        font-size: var(--text-14);
        direction: ltr;
        tab-size: 4;
        text-align: left;
    }

    pre > code {
        display: block;
        min-width: max-content;
        padding: 0;
        font-family: var(--font-mono);
        white-space: pre;
        overflow-wrap: normal;
        word-break: normal;
        hyphens: none;
    }
}
</style>
