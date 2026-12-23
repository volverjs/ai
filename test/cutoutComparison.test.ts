import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useCutoutComparison } from '../docs/composables/useCutoutComparison'
import { captureWorkers } from './controlledWorker'

const setup = () => {
    const workers = captureWorkers()
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce('blob:object').mockReturnValueOnce('blob:portrait')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const source = ref<string>()
    const scope = effectScope()
    const ui = scope.run(() => useCutoutComparison(source))!
    const [objects, portraits] = ui.choices
    const complete = async (choice: typeof objects) => {
        const task = ui.choose(choice)
        const worker = workers.at(-1)!
        expect(worker.messages[0].options.model).toBe(choice.id)
        worker.emit({ status: 'progress', file: 'onnx/model.onnx', progress: 55.8 })
        expect(ui.percent.value).toBe(56)
        worker.emit({ status: 'ready' })
        await Promise.resolve()
        const { key, url, render } = worker.messages[1]
        expect(url).toBe(source.value)
        expect(render).toBe(false)
        worker.emit({ status: 'result', key, output: new Blob(['cutout']) })
        await task
        expect(worker.terminate).toHaveBeenCalledOnce()
        expect(ui.loading.value).toBeUndefined()
    }
    return { ui, source, scope, objects, portraits, workers, create, revoke, complete }
}

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it('only loads the requested model and reuses both previews without keeping any model alive', async () => {
    const { ui, source, scope, objects, portraits, workers, create, revoke, complete } = setup()
    await ui.choose(objects)
    source.value = 'blob:source'
    expect(workers).toHaveLength(0)
    expect(ui.preview.value).toBe('blob:source')
    await complete(objects)
    expect(ui.preview.value).toBe('blob:object')
    expect(workers).toHaveLength(1)
    await complete(portraits)
    expect(ui.preview.value).toBe('blob:portrait')
    ui.showOriginal.value = true
    expect(ui.preview.value).toBe('blob:source')
    await ui.choose(objects)
    expect(ui.preview.value).toBe('blob:object')
    expect(create).toHaveBeenCalledTimes(2)
    expect(workers).toHaveLength(2)
    scope.stop()
    expect(revoke.mock.calls).toEqual([['blob:object'], ['blob:portrait']])
})

it('keeps refined and default cutouts separate without starting a worker on toggle', async () => {
    const { ui, source, scope, objects, workers, revoke, complete } = setup()
    source.value = 'blob:first'
    await complete(objects)
    expect(workers[0].messages[1].config.refineEdges).toBe(false)
    ui.refineEdges.value = true
    expect(ui.preview.value).toBe(source.value)
    expect(ui.resultUrl.value).toBeUndefined()
    expect(workers).toHaveLength(1)
    await complete(objects)
    expect(workers[1].messages[1].config.refineEdges).toBe(true)
    const refined = ui.resultUrl.value
    expect(refined).not.toBe('blob:object')
    ui.refineEdges.value = false
    expect(ui.preview.value).toBe('blob:object')
    ui.refineEdges.value = true
    expect(ui.preview.value).toBe(refined)
    expect(workers).toHaveLength(2)
    source.value = 'blob:second'
    expect(revoke.mock.calls).toEqual([['blob:object'], [refined]])
    expect(ui.preview.value).toBe(source.value)
    scope.stop()
})

it('retains the first result on failure or cancellation and discards both views on replacement', async () => {
    const { ui, source, scope, objects, portraits, workers, revoke, complete } = setup()
    source.value = 'blob:first'
    await complete(objects)
    const attempt = ui.choose(portraits)
    workers[1].emit({ status: 'error', error: new Error('load failed') })
    await attempt
    expect(ui.error.value).toBe('load failed')
    expect(ui.preview.value).toBe('blob:object')
    const retry = ui.choose(portraits)
    ui.stop()
    await retry
    expect(ui.error.value).toBe('')
    expect(ui.preview.value).toBe('blob:object')
    source.value = 'blob:second'
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:object')
    expect(ui.preview.value).toBe('blob:second')
    expect(ui.resultUrl.value).toBeUndefined()
    scope.stop()
})

it('never commits a late result to the other refinement mode', async () => {
    const { ui, source, scope, objects, workers, create } = setup()
    source.value = 'blob:first'
    const task = ui.choose(objects)
    workers[0].emit({ status: 'ready' })
    await Promise.resolve()
    workers[0].emit({ status: 'result', key: workers[0].messages[1].key, output: new Blob(['old']) })
    ui.refineEdges.value = true
    await task
    expect(workers[0].terminate).toHaveBeenCalledOnce()
    expect(create).not.toHaveBeenCalled()
    expect(ui.preview.value).toBe(source.value)
    scope.stop()
})

it('does not start a new model from a retained callback after disposal', async () => {
    const { ui, source, scope, objects, workers } = setup()
    source.value = 'blob:source'
    scope.stop()
    const task = ui.choose(objects)
    ui.stop()
    await task
    expect(workers).toHaveLength(0)
})

it('does not publish stale cutouts or cancel a newer run after the source changes', async () => {
    const { ui, source, scope, objects, portraits, workers, create } = setup()
    source.value = 'blob:first'
    const first = ui.choose(objects)
    workers[0].emit({ status: 'ready' })
    await Promise.resolve()
    workers[0].emit({ status: 'result', key: workers[0].messages[1].key, output: new Blob(['old']) })
    source.value = 'blob:second'
    const next = ui.choose(portraits)
    await first
    expect(create).not.toHaveBeenCalled()
    expect(ui.preview.value).toBe('blob:second')
    expect(ui.loading.value?.id).toBe(portraits.id)
    expect(workers[1].terminate).not.toHaveBeenCalled()
    scope.stop()
    await next
    expect(workers[1].terminate).toHaveBeenCalledOnce()
})
