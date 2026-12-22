import { computed, ref } from 'vue'
import { createGlossary } from '../../src'

const parse = (input: string) => {
    if (input.length > 32768) {
        throw new RangeError('The glossary is too long. Use at most 32,768 characters.')
    }
    const terms = new Map<string, string>()
    for (const [index, raw] of input.split(/\r?\n/u).entries()) {
        const line = raw.trim()
        if (!line) {
            continue
        }
        const separator = line.indexOf('=')
        const source = line.slice(0, separator).trim()
        const target = line.slice(separator + 1).trim()
        if (separator < 1 || !source || !target) {
            throw new TypeError(`Line ${index + 1}: enter a term and its translation separated by =.`)
        }
        if (terms.has(source)) {
            throw new RangeError(`Line ${index + 1}: duplicate glossary term.`)
        }
        terms.set(source, target)
    }
    return terms.size ? createGlossary(Object.fromEntries(terms)) : undefined
}

export const useGlossary = () => {
    const text = ref('')
    const calendar = ref(true)
    const parsed = computed(() => {
        try {
            return { glossary: parse(text.value ?? ''), error: '' }
        }
        catch (cause) {
            return { glossary: undefined, error: cause instanceof Error ? cause.message : 'Invalid glossary.' }
        }
    })
    const options = computed(() => ({ glossary: parsed.value.glossary, calendarGlossary: calendar.value }))
    const error = computed(() => parsed.value.error)
    const reset = () => {
        text.value = ''
        calendar.value = true
    }
    return { text, calendar, options, error, reset }
}
