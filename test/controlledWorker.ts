import { afterEach, beforeEach, vi } from 'vitest'

export class ControlledWorker extends EventTarget {
    postMessage = vi.fn()
    terminate = vi.fn()

    emit(data: unknown) {
        this.dispatchEvent(new MessageEvent('message', { data }))
    }

    get messages() {
        return this.postMessage.mock.calls.map(([message]) => message)
    }
}

export const captureWorkers = () => {
    const workers: ControlledWorker[] = []
    vi.stubGlobal('Worker', class extends ControlledWorker {
        constructor() {
            super()
            workers.push(this)
        }
    })
    return workers
}

export const controlWorkers = () => {
    beforeEach(() => {
        vi.stubGlobal('Worker', ControlledWorker)
    })
    afterEach(() => {
        vi.unstubAllGlobals()
    })
    return (instance: { worker: Worker }) => {
        if (!(instance.worker instanceof ControlledWorker)) {
            throw new TypeError('Expected a controlled worker')
        }
        return instance.worker
    }
}
