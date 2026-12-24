import type { WorkerOutputEvent, WorkerProgressEvent, WorkerReadyEvent, WorkerResultEvent, WorkerUpdateEvent } from './types'
import { WorkerStatus } from './types'

type Callback<T> = {
    handler: (data?: WorkerOutputEvent<T>) => void
    key?: string
    once?: boolean
}

export class WorkerProxy<T = string> {
    private _state: 'idle' | 'loading' | 'ready' | 'closed' = 'idle'
    private readonly _callbacks = new Map<WorkerStatus, Set<Callback<T>>>()
    private readonly _pending = new Set<(event: WorkerOutputEvent<T>) => void>()

    private _worker?: Worker
    private readonly _lifetime = new AbortController()

    protected lifetimeSignal(caller?: AbortSignal) {
        return caller ? AbortSignal.any([caller, this._lifetime.signal]) : this._lifetime.signal
    }

    constructor(worker?: Worker) {
        if (worker) {
            this.attachWorker(worker)
        }
    }

    get worker() {
        if (!this._worker) {
            throw new DOMException('No worker is attached to this provider', 'InvalidStateError')
        }
        return this._worker
    }

    protected attachWorker(worker: Worker) {
        this._worker = worker
        worker.addEventListener('message', this._onMessage)
        worker.addEventListener('error', this._onError)
        worker.addEventListener('messageerror', this._onMessageError)
    }

    get ready() {
        return this._state === 'ready'
    }

    get terminated() {
        return this._state === 'closed'
    }

    protected get initializing() {
        return this._state === 'loading'
    }

    protected get hasWaiters() {
        return this._pending.size > 0
    }

    private readonly _onMessage = (event: MessageEvent<WorkerOutputEvent<T>>) => this.publish(event.data)

    protected publish(data: WorkerOutputEvent<T>) {
        if (this.terminated) {
            return
        }
        // A missing job key must never turn a private payload into a broadcast.
        if ((data.status === WorkerStatus.Result || data.status === WorkerStatus.Update) && (typeof data.key !== 'string' || !data.key)) {
            this._close(new DOMException('Missing worker request key', 'DataError'))
            return
        }
        if (data.status === WorkerStatus.Ready) {
            this._state = 'ready'
        }
        else if (data.status === WorkerStatus.Error) {
            if (data.code) {
                Object.assign(data.error, { code: data.code })
            }
            if (!data.key) {
                this._state = 'idle'
            }
        }
        this._dispatch(data)
    }

    private readonly _onError = (event: ErrorEvent) => {
        this._close(event.error ?? new Error(event.message || 'Worker failed'))
    }

    private readonly _onMessageError = () => {
        this._close(new DOMException('Cannot deserialize worker message', 'DataCloneError'))
    }

    private _dispatch(data: WorkerOutputEvent<T>) {
        const callbacks = this._callbacks.get(data.status)
        // Snapshot both sets: a handler can synchronously start a new request.
        const subscribers = callbacks ? [...callbacks] : []
        const pending = [...this._pending]
        for (const receive of pending) {
            receive(data)
        }
        for (const callback of subscribers) {
            // A nested terminate() clears the map, not the captured subscriber set.
            if (this._callbacks.get(data.status) !== callbacks) {
                break
            }
            if (!callbacks?.has(callback) || ('key' in data && data.key && data.key !== callback.key)) {
                continue
            }
            if (callback.once ?? [WorkerStatus.Ready, WorkerStatus.Error, WorkerStatus.Done, WorkerStatus.Result].includes(data.status)) {
                callbacks.delete(callback)
            }
            try {
                Promise.resolve(callback.handler(data)).catch(error => console.error(error))
            }
            catch (error) {
                console.error(error)
            }
        }
    }

    public on(status: WorkerStatus, callback: Callback<T>) {
        if (!this._callbacks.has(status)) {
            this._callbacks.set(status, new Set())
        }
        this._callbacks.get(status)?.add(callback)
    }

    public off(status: WorkerStatus, callback: Callback<T> | string) {
        const callbacks = this._callbacks.get(status)
        if (typeof callback === 'string') {
            callbacks?.forEach((item) => {
                if (item.key === callback) {
                    callbacks.delete(item)
                }
            })
        }
        else {
            callbacks?.delete(callback)
        }
    }

    private _waitFor<R>(
        signal: AbortSignal | undefined,
        start: () => void,
        handle: (event: WorkerOutputEvent<T>, resolve: (value: R) => void) => unknown,
        key?: string,
    ) {
        return new Promise<R>((resolve, reject) => {
            if (signal?.aborted) {
                return reject(signal.reason)
            }
            if (this.terminated) {
                return reject(new DOMException('Worker terminated', 'InvalidStateError'))
            }
            const pending = this._pending
            const cancel = (reason: unknown) => {
                if (!cleanup()) {
                    return
                }
                reject(reason)
                if (key && !this.terminated) {
                    this._worker?.postMessage({ action: 'cancel', key })
                }
            }
            const abort = () => cancel(signal?.reason)
            const receive = (data: WorkerOutputEvent<T>) => {
                if (!this._pending.has(receive) || ('key' in data && data.key && data.key !== key)) {
                    return
                }
                if (data.status === WorkerStatus.Error) {
                    cleanup()
                    reject(data.error)
                    return
                }
                try {
                    const delivery = handle(data, (value) => {
                        cleanup()
                        resolve(value)
                    })
                    if (delivery) {
                        Promise.resolve(delivery).catch(cancel)
                    }
                }
                catch (error) {
                    cancel(error)
                }
            }
            function cleanup() {
                signal?.removeEventListener('abort', abort)
                return pending.delete(receive)
            }
            pending.add(receive)
            signal?.addEventListener('abort', abort)
            try {
                start()
            }
            catch (error) {
                cleanup()
                reject(error)
            }
        })
    }

    protected initialize(start: () => void, options?: {
        signal?: AbortSignal
        onProgress?: (progress: WorkerProgressEvent) => void
    }) {
        if (this.ready && !options?.signal?.aborted) {
            return Promise.resolve<WorkerReadyEvent>({ status: WorkerStatus.Ready })
        }
        return this._waitFor<WorkerReadyEvent>(options?.signal, () => {
            if (!this.initializing) {
                this._state = 'loading'
                try {
                    start()
                }
                catch (error) {
                    this._state = 'idle'
                    throw error
                }
            }
        }, (event, resolve) => {
            if (event.status === WorkerStatus.Ready) {
                resolve(event)
            }
            else if (event.status === WorkerStatus.Progress) {
                return options?.onProgress?.(event)
            }
        })
    }

    protected request(send: (key: string) => void, options?: {
        signal?: AbortSignal
        onUpdate?: (update: WorkerUpdateEvent<T>) => void
    }) {
        const key = crypto.randomUUID()
        return this._waitFor<WorkerResultEvent<T>>(options?.signal, () => send(key), (event, resolve) => {
            if (event.status === WorkerStatus.Result) {
                resolve(event)
            }
            else if (event.status === WorkerStatus.Update) {
                return options?.onUpdate?.(event)
            }
        }, key)
    }

    protected detachWorker() {
        this._worker?.removeEventListener('message', this._onMessage)
        this._worker?.removeEventListener('error', this._onError)
        this._worker?.removeEventListener('messageerror', this._onMessageError)
        this._worker?.terminate()
        this._worker = undefined
    }

    private _close(error: Error) {
        if (this.terminated) {
            return
        }
        this._state = 'closed'
        // Decoding and source detection can be pending before a worker request has a key.
        this._lifetime.abort(error)
        this.detachWorker()
        this._dispatch({ status: WorkerStatus.Error, error })
        this._callbacks.clear()
    }

    public terminate() {
        this._close(new DOMException('Worker terminated', 'InvalidStateError'))
    }

    /** @deprecated Use terminate() instead. */
    public teminate() {
        this.terminate()
    }
}
