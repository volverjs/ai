import type { CameraOptions, CameraSession } from '../camera'
import { computed, getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue'
import { startCamera } from '../camera'

export const useCamera = () => {
    const scope = getCurrentScope()
    const session = shallowRef<CameraSession>()
    const error = shallowRef<Error>()
    const isLoading = ref(false)
    const isReady = computed(() => !!session.value && !isLoading.value)
    let current: AbortController | undefined
    const stop = () => {
        const old = current
        current = undefined
        old?.abort()
        session.value = undefined
        if (!current) {
            isLoading.value = false
        }
    }
    onScopeDispose(stop)

    const start = async (video: HTMLVideoElement, options?: Pick<CameraOptions, 'facingMode'>) => {
        if (current || (scope && !scope.active)) {
            return
        }
        const request = new AbortController()
        current = request
        error.value = undefined
        if (current !== request) {
            return
        }
        isLoading.value = true
        try {
            const camera = await startCamera(video, { ...options, signal: request.signal })
            if (camera.signal.aborted || request.signal.aborted) {
                return
            }
            camera.signal.addEventListener('abort', () => {
                if (current === request && !isLoading.value) {
                    stop()
                }
            }, { once: true })
            session.value = camera
        }
        catch (cause) {
            if (!request.signal.aborted) {
                error.value = cause instanceof Error ? cause : new Error('Camera unavailable')
            }
        }
        finally {
            if (current === request) {
                if (!session.value) {
                    current = undefined
                }
                isLoading.value = false
            }
        }
    }
    const capture = async () => {
        const request = current
        const camera = session.value
        if (!request || !camera || !isReady.value) {
            return
        }
        isLoading.value = true
        try {
            const image = await camera.capture()
            return request.signal.aborted ? undefined : image
        }
        catch (cause) {
            if (!request.signal.aborted) {
                error.value = cause instanceof Error ? cause : new Error('Capture failed')
            }
            return undefined
        }
        finally {
            if (current === request) {
                stop()
            }
        }
    }
    return { start, capture, stop, isReady, isLoading, error }
}
