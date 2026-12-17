import type { WorkerOutputEvent } from '../types'
import type { WorkerProxy } from '../WorkerProxy'
import { onScopeDispose, ref, shallowRef } from 'vue'
import { WorkerStatus } from '../types'

export const createWorkerPool = <W extends { terminated: boolean, terminate: () => void }>() => {
    const shared = new Map<string, { instance: W, users: number }>()
    return (create: () => W, global = false, key = '') => {
        let entry = global ? shared.get(key) : undefined
        if (!entry || entry.instance.terminated) {
            entry = { instance: create(), users: 0 }
            if (global) {
                shared.set(key, entry)
            }
        }
        const current = entry
        current.users++
        onScopeDispose(() => {
            if (--current.users === 0) {
                if (shared.get(key) === current) {
                    shared.delete(key)
                }
                current.instance.terminate()
            }
        })
        return current.instance
    }
}

export const useWorkerState = <T>(worker: WorkerProxy<T>) => {
    const progress = ref<Record<string, number>>({})
    const isReady = ref(worker.ready)
    const initError = shallowRef<Error>()
    const scope = new AbortController()
    let attempt = 0
    const handler = (event?: WorkerOutputEvent<T>) => {
        if (event?.status === WorkerStatus.Progress) {
            if (event.progress === 100) {
                delete progress.value[event.file]
            }
            else {
                progress.value[event.file] = event.progress
            }
        }
        else if (event?.status === WorkerStatus.Ready || event?.status === WorkerStatus.Error) {
            const current = attempt
            progress.value = {}
            isReady.value = worker.ready
            // Either ref write can synchronously start a retry.
            if (current === attempt && !scope.signal.aborted) {
                initError.value = event.status === WorkerStatus.Error ? event.error : undefined
            }
        }
    }
    const listener = { handler, once: false }
    const statuses = [WorkerStatus.Progress, WorkerStatus.Ready, WorkerStatus.Error]
    for (const status of statuses) {
        worker.on(status, listener)
    }
    onScopeDispose(() => {
        scope.abort()
        for (const status of statuses) {
            worker.off(status, listener)
        }
    })

    const init = <R>(start: (signal: AbortSignal) => Promise<R>) => {
        const current = ++attempt
        initError.value = undefined
        const promise = start(scope.signal)
        // Auto-init and template event handlers may not await the returned promise.
        promise.catch((cause) => {
            if (current === attempt && !scope.signal.aborted) {
                initError.value = cause instanceof Error ? cause : new Error(String(cause))
            }
        })
        return { isReady, progress, initError, promise }
    }
    return { init, isReady, progress, initError }
}
