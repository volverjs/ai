import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useExampleClipboard } from '../docs/composables/useExampleClipboard'

afterEach(() => vi.unstubAllGlobals())

it('reports denied clipboard access and lets the user retry', async () => {
    const denied = new DOMException('Denied', 'NotAllowedError')
    const readText = vi.fn().mockRejectedValueOnce(denied).mockResolvedValue('hello')
    const writeText = vi.fn().mockRejectedValueOnce(denied).mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { readText, writeText } })
    const source = ref('unchanged')
    const scope = effectScope()
    const { clipboardError, onClickPaste, onClickCopy } = scope.run(() => useExampleClipboard(source, ref('ciao')))!
    try {
        await onClickPaste()
        expect(clipboardError.value).toContain('Cannot read')
        expect(source.value).toBe('unchanged')
        await onClickPaste()
        expect(source.value).toBe('hello')
        expect(clipboardError.value).toBe('')
        await onClickCopy()
        expect(clipboardError.value).toContain('Cannot write')
        await onClickCopy()
        expect(writeText).toHaveBeenLastCalledWith('ciao')
        expect(clipboardError.value).toBe('')
    }
    finally {
        scope.stop()
    }
})
