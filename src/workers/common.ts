import { WorkerStatus } from '../types'

export const reportError = (cause: unknown, fallback: string, key?: string) => {
    // Runtime exceptions may carry a non-cloneable cause. A failed postMessage would strand the queue.
    let error: Error
    if (cause instanceof DOMException) {
        error = new DOMException(cause.message, cause.name)
    }
    else if (cause instanceof Error) {
        error = new Error(cause.message)
        error.name = cause.name
    }
    else {
        error = new Error(fallback)
    }
    postMessage({ status: WorkerStatus.Error, key, error })
}
