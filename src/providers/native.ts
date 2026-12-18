import type { WorkerProgressEvent } from '../types'
import { WorkerStatus } from '../types'

type Policy = { allowsFeature: (feature: string) => boolean, features?: () => string[] }

export const nativeBlocked = (feature: 'translator' | 'language-detector') => {
    if (typeof document === 'undefined') {
        return false
    }
    const doc = document as Document & { permissionsPolicy?: Policy, featurePolicy?: Policy }
    const policy = doc.permissionsPolicy ?? doc.featurePolicy
    return policy && (!policy.features || policy.features().includes(feature)) && !policy.allowsFeature(feature)
}

export const nativeAvailability = async (probe: Promise<unknown>) => {
    // Some embedded browsers expose the API but never settle availability().
    // A timeout is indeterminate, not permission to download a fallback model.
    let timer: ReturnType<typeof setTimeout> | undefined
    const status = await Promise.race([
        probe,
        new Promise<null>((resolve) => {
            timer = setTimeout(resolve, 5000, null)
        }),
    ]).finally(() => clearTimeout(timer))
    switch (status) {
        case 'available':
        case 'downloadable':
        case 'downloading':
        case 'unavailable':
            return status
        default:
            return 'unknown'
    }
}

export const nativeProgress = (event: Event, task: string, file: string): WorkerProgressEvent => {
    const { loaded, total } = event as ProgressEvent
    return {
        status: WorkerStatus.Progress,
        task,
        name: 'native',
        file,
        loaded,
        total: total || 1,
        progress: 100 * loaded / (total || 1),
    }
}
