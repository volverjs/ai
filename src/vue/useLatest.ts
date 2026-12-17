import type { ShallowRef } from 'vue'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'

export const useLatest = <T>(empty: T) => {
    const result: ShallowRef<T> = shallowRef(empty)
    const promise = shallowRef<Promise<T | void>>()
    const isLoading = ref(false)
    const error = shallowRef<Error>()
    const isError = computed(() => !!error.value)
    let controller: AbortController | undefined

    const cancel = () => {
        const previous = controller
        controller = undefined
        previous?.abort()
        if (!controller) {
            isLoading.value = false
        }
    }
    onScopeDispose(cancel)

    const reset = () => {
        cancel()
        if (!controller) {
            error.value = undefined
        }
        if (!controller) {
            result.value = empty
        }
        const cleared = Promise.resolve(empty)
        if (!controller) {
            promise.value = cleared
        }
        return cleared
    }
    const run = (task: (signal: AbortSignal, update: (value: T) => void) => Promise<T>) => {
        const previous = controller
        const current = new AbortController()
        controller = current
        previous?.abort()
        // Synchronous Vue watchers can start or cancel another operation on any ref write.
        const update = (value: T) => {
            if (controller === current) {
                result.value = value
            }
        }
        const execute = async () => {
            try {
                if (controller === current) {
                    isLoading.value = true
                }
                if (controller === current) {
                    error.value = undefined
                }
                update(empty)
                if (controller !== current) {
                    return
                }
                const value = await task(current.signal, update)
                update(value)
                return controller === current ? value : undefined
            }
            catch (cause) {
                if (controller === current) {
                    error.value = cause instanceof Error ? cause : new Error(String(cause))
                }
                return undefined
            }
            finally {
                if (controller === current) {
                    controller = undefined
                    isLoading.value = false
                }
            }
        }
        const pending = execute()
        if (controller === current) {
            promise.value = pending
        }
        return pending
    }
    return { run, reset, result, promise, error, isError, isLoading, cancel }
}
